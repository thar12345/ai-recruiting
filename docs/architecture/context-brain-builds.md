# Context Brain builds

A Company Brain build composes a new version of a Company's Context Brain from the checked facts of the client's own items, the web research the current app holds and the version that is live. It publishes the version through the store described in [context-brains.md](context-brains.md). The facts come from [context-extraction.md](context-extraction.md).

## Flow

1. A trigger starts `build-context-brain-v1` in `apps/workflows/src/inngest/build-context-brain.ts`. With MCP Connect off it returns `disabled` before any step.
2. Step `queue-context-brain-build` calls `private.queue_context_brain_build_for_trigger`. It queues a build for the Company Brain or joins the one already queued and counts the trigger in `request_count`. A run that joined returns at once.
3. The run that queued the build sleeps `contextBrainBuildDebounceSeconds`, so triggers close together share one build.
4. Steps `claim-context-brain-build-<n>` call `private.claim_context_brain_build`. While a Company-wide item of the Company is still extracting, or another run holds the Brain, the answer is `waiting` or `busy` with a retry time and the run sleeps until then. After `contextBrainBuildClaimAttemptsMaximum` checks the run throws and Inngest retries it.
5. Step `compose-context-brain` runs `composeContextBrain` in `packages/application/src/context-brain-build.ts`. It opens the build with `private.begin_context_brain_composition`, calls the model, builds the draft in code and settles with `private.settle_context_brain_build`.
6. The settle door publishes through `private.publish_context_brain_version` in the same transaction and ends the build `published`, `unchanged`, `superseded` or `failed`.
7. After the retries are used, the failure handler calls `private.dead_letter_context_brain_build` under the failed run's id.

## Components

| Layer                | File                                                                                                        |
| -------------------- | ----------------------------------------------------------------------------------------------------------- |
| Domain rules         | `packages/domain/src/context-brain-composition.ts`                                                          |
| Output contract      | `packages/contracts/src/context-brain-composition.ts`                                                       |
| Events               | `packages/contracts/src/outbox-events.ts`                                                                   |
| Application commands | `packages/application/src/context-brain-build.ts`, `packages/application/src/context-brain.ts`              |
| Store adapter        | `packages/database/src/context-brain-build-repository.ts`                                                   |
| Model adapter        | `packages/integrations/src/context-brain/openai-context-composition.ts`                                     |
| Function and sweep   | `apps/workflows/src/inngest/build-context-brain.ts`, `apps/workflows/src/inngest/sweep-context-requests.ts` |
| Migration            | `supabase/migrations/20261129212703_context_brain_builds.sql`                                               |
| Database tests       | `supabase/tests/372_context_brain_builds.test.sql`                                                          |
| SQL and TS parity    | `scripts/database/context-brain-build-catalogue.test.ts`                                                    |
| Concurrency lane     | `scripts/local/verify-context-brain-build-concurrency.ts`                                                   |
| Integration check    | `apps/workflows/testkit/verify-context-brain-build-integration.ts`                                          |
| Fakes and fixtures   | `packages/testkit/src/context-brain-fakes.ts`, `packages/testkit/src/client-context-fixtures.ts`            |

## Triggers

| Event                                        | Written by                                       | Build reason                                    |
| -------------------------------------------- | ------------------------------------------------ | ----------------------------------------------- |
| `provena/context-brain.build.requested.v1`   | `private.complete_context_item_extraction`       | `extraction_finished`                           |
| `provena/context-item.removed.v1`            | `private.remove_member_context_item`             | `item_removed`                                  |
| `provena/context-brain.compose.requested.v1` | `private.request_context_brain_build`, the sweep | `member_request`, or the reason the sweep found |

`private.request_context_brain_build` is the web door for a Member rebuild request. It writes one audit row. A Role event returns `role_scope_unsupported`, because only the Company Brain is built. The reasons `member_edit` and `research_published` are values of the table check. Research publication writes no event, so the sweep finds it.

## Data

| Table                                          | Holds                                                                                                                            | Status                                                                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `app.context_brain_builds`                     | One build per row: Brain, reason, request count, lease, pinned prompt version, AI run, path, the versions read and made, counts. | **status** `queued`, `composing`, `published`, `unchanged`, `nothing_to_build`, `superseded`, `failed` |
| `app.context_brain_build_inputs`               | The client items whose facts a build read, with the fact count of each.                                                          | none                                                                                                   |
| `app.context_brain_composition_daily_counters` | One row per Company with its UTC day and its composition model calls.                                                            | none                                                                                                   |

`context_brain_builds_fence_check` requires a run id and a lease exactly while a build is `composing`. `context_brain_builds_error_pairing_check` requires an error code exactly when it is `failed`. `context_brain_builds_version_pairing_check` requires a version exactly when it is `published` or `unchanged`. No row has a foreign key to a `company_brain_*` table.

## Queue, claim and lease

- Partial unique indexes `context_brain_builds_queued_key` and `context_brain_builds_composing_key` allow one queued and one composing build per Brain.
- Locks are taken in the order Company, items, Brain, build. The claim locks the Brain first and then its build with `skip locked`.
- A claim waits while a Company-wide item has an extraction under `contextBrainBuildExtractionWaitMinutes`. After that the build goes on without it.
- The Inngest run id is stored on the build with a lease of `contextBrainBuildLeaseSeconds`. A redelivery by the same run resumes. Another run gets `busy` while the lease lives and takes the build over after it lapses. The old build ends `lease_expired`.
- A build begins composing at most `contextBrainBuildComposeAttemptsMaximum` times.
- Every door after the claim is fenced by the run id and answers `stale` under another.

## What a build reads

`private.begin_context_brain_composition` assembles the input.

| Input        | Source                                                                                                                                                                       |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client facts | Company facts of `extracted` attempts of complete Company-wide items, with their quotes. Facts of a live attempt and of a removed item are left out.                         |
| Web research | `private.context_brain_research_document`. It reads the current version, items and sources of `app.company_brains` and renames sections by `contextBrainResearchSectionMap`. |
| Live version | The Brain's current version, as items with a stable reference. Member and pinned items are carried and not sent to the model.                                                |

`app.company_brains`, `app.company_brain_versions`, `app.company_brain_items` and `app.company_brain_sources` are read and never locked or written. `talent_source`, items with no source and `legacy_unverified` items are skipped.

The door records the inputs in `app.context_brain_build_inputs`, a checksum of what it read and the Brain's lock version. A build whose checksum matches the last one that read the live version ends `unchanged`, unless a Member asked. With no facts and no research it ends `nothing_to_build`. With research only, the composition is web only.

## The model call

The prompt row `company_context_brain_composition` version 1 holds the template, the output schema, the model and the reasoning effort. `packages/integrations/src/context-brain/openai-context-composition.ts` reads them from the row and sends one foreground Responses call with `store` off and no SDK retry. Facts, web text and earlier items reach the model only as input under untrusted keys, and the template says what they are. The answer must match `contextBrainCompositionOutputSchema` in `packages/contracts/src/context-brain-composition.ts`, which is also the schema in the prompt row. Without `OPENAI_API_KEY` the build fails as `configuration_unavailable`. See [ai-platform.md](ai-platform.md).

- One call covers the input up to `contextBrainCompositionInputMaximumCharacters`, where each entry counts its text plus `contextBrainCompositionEntryOverheadCharacters`. A larger input is composed section by section. A section that alone exceeds the budget ends the build `input_too_large`.
- Each call is an `ai_runs` row written by the begin door and priced by the settle door with `priceOpenAiRun`, even when the build has moved on. `output_json` holds counts only.
- A Company is held to `contextBrainCompositionDailyCallCeilingPerCompany` calls in a UTC day, counted in the daily counter under lock. The build then ends `spend_ceiling_reached`.

## References, evidence and rules

`buildContextBrainCompositionDraft` in `packages/domain/src/context-brain-composition.ts` turns the proposal into items. The model cites facts as `f<n>`, web items as `w<n>` and earlier items as `p<n>`. Code builds every evidence row from the reference. A reference that does not resolve drops the item, and the drop is counted. Section by section, each call is held to what it was sent: a reference that only another call was given, and an item in a section the call was not asked for, drop the item the same way. A conflict a call reports settles only between references it was sent, and an earlier item it was not sent gives no key.

| Rule         | Behaviour                                                                                                                                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Preference   | `settleContextBrainConflict` keeps the client over the web and the newer over the older. A clash it cannot settle keeps the client item and counts one conflict, up to `contextBrainCompositionConflictsMaximum`. |
| Stability    | An item that names a previous reference keeps its key and wording unless the model says it contradicts the previous item.                                                                                         |
| Carried      | Member and pinned items of the live version are copied first and unchanged. `carriedContextBrainItems` selects them.                                                                                              |
| Refused text | An item that `contextBrainItemTextRefusal` refuses is dropped and counted as refused.                                                                                                                             |
| Limits       | Each section keeps at most `contextBrainCompositionItemsPerSectionMaximum` items and each item at most `contextBrainCompositionRefsPerItemMaximum` references.                                                    |

The Brain store checks every item again, so a payload the code allowed and the store refuses ends the build `failed` as `version_refused` with the live version unchanged.

## Settle, supersession and failure

`private.settle_context_brain_build` runs these steps in one transaction.

1. It prices every open AI run of the build.
2. It checks the run fence and the lock version of the Brain. A Brain that changed since the build read it ends the build `superseded` and queues another.
3. A queued build supersedes the composing one, unless `contextBrainBuildSupersessionLimit` builds before it were superseded in a row.
4. It calls `private.publish_context_brain_version`. The version is `published`, or `unchanged` when its checksum matches the live one.
5. A publication that answers `stale` or `evidence_unresolved` ends the build `superseded` and queues a build with the same reason, unless `contextBrainBuildSupersessionLimit` builds before it were superseded in a row. Then the build ends `failed` as `version_refused` and queues nothing, so the failure cooldown applies.

A retryable provider failure is recorded, the build stays `composing` and the step throws so Inngest retries it. Any other failure ends the build with its code. A failed build leaves the live version. When the settle door refuses the shape of what was composed, it writes nothing, so `composeContextBrain` settles the same calls once more as a failure that is not retried with the reason `context_brain_composition_output_invalid`. A second refusal is reported as `stale` and the build ends through the lapsed lease described below. `private.dead_letter_context_brain_build` ends a live build as `automatic_retries_exhausted` and leaves one that another run holds.

## The sweep

`private.queue_due_context_brain_builds` is the fourth step of `sweep-context-requests-v1`. It first ends every composing build whose lease has lapsed as `failed` with `lease_expired`, and cancels its open AI runs. Such a build has lost its run: the function returned `disabled`, the run was cancelled, the failure handler failed, or a settlement was refused. Nothing else would end it, and a Brain with a composing build is never due. It locks the Brain and then the build, as the claim does, and leaves one another session holds for the next pass. The answer counts them as `expiredCount`. Then, for each active Company, it asks `private.context_brain_build_due_reason`, queues a build for the reason and writes the compose event. It also writes another event for a queued build stuck past `contextBrainBuildRedispatchGraceMinutes`.

- No build is due while one is queued or composing.
- No build is due for `contextBrainBuildFailureCooldownMinutes` after a failure, or the rest of the UTC day after `spend_ceiling_reached`.
- No build is due while the last three builds all failed within 24 hours.
- The reasons are `research_published` for a current research version the last read did not use, `extraction_finished` for a Company fact extracted after that read, and `item_removed` for an input item that is no longer complete.

## Content stays out of plumbing

Facts, quotes, web text and item text are stored only in their own tables. The begin door returns them to the step that composes and no other door does. Events, step outputs, thrown messages, `ai_runs.output_json`, build rows and logs hold outcome names, ids and counts. `packages/testkit/test/context-brain-build.test.ts` and `apps/workflows/src/inngest/build-context-brain.test.ts` check that planted personal data never leaves a command or a step.

## Invariants

- At most one build per Brain is queued and one is composing.
- A door call after the claim is fenced by the run id on the build.
- A version is made only in the transaction that settles its build, and only through the Brain store.
- Every model call has one AI run, priced once.
- The current app's Company Brain tables are read and never changed by a build.
- A fact reaches the model only from an `extracted` attempt of an item that is still complete.

## Known gaps

- No Role Brain is built. A Role event returns `role_scope_unsupported`.
- Facts of Role items are not used for the Company Brain.
- Nothing writes `member_edit` builds, so a Member edit does not start one.
- A published version keeps evidence that cites an item removed later, until a build replaces the item.
- `app.context_brain_versions.build_id` has no foreign key, so builds point at versions and not the reverse.
- No recorded evaluation measures how a real model follows the preference rules or text planted in a fact.
