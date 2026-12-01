# Context Brain builds

A Context Brain build composes a new version of a Company's Brain, or of one Role's Brain, from the checked facts of the client's own items and the version that is live. A Company build also reads the web research the current app holds. A Role build also reads the Company Brain's selling points as background. It publishes the version through the store described in [context-brains.md](context-brains.md). The facts come from [context-extraction.md](context-extraction.md).

## Flow

1. A trigger starts `build-context-brain-v1` in `apps/workflows/src/inngest/build-context-brain.ts`. With MCP Connect off it returns `disabled` before any step.
2. Step `queue-context-brain-build` calls `private.queue_context_brain_build_for_trigger`. The `roleId` of the event names the Brain: none for the Company Brain, a Role for that Role's Brain. It queues a build for that Brain or joins the one already queued and counts the trigger in `request_count`. A run that joined returns at once.
3. The run that queued the build sleeps `contextBrainBuildDebounceSeconds`, so triggers close together share one build.
4. Steps `claim-context-brain-build-<n>` call `private.claim_context_brain_build`. While a Company-wide item of the Company is still extracting (for a Role build, also an item of its Role), or another run holds the Brain, the answer is `waiting` or `busy` with a retry time and the run sleeps until then. After `contextBrainBuildClaimAttemptsMaximum` checks the run throws and Inngest retries it.
5. Step `compose-context-brain` runs `composeContextBrain` in `packages/application/src/context-brain-build.ts`. It opens the build with `private.begin_context_brain_composition`, calls the model, builds the draft in code and settles with `private.settle_context_brain_build`.
6. The settle door publishes through `private.publish_context_brain_version` in the same transaction and ends the build `published`, `unchanged`, `superseded` or `failed`.
7. When the build ended `published` or `unchanged`, step `plan-context-follow-up` plans the follow-up request for what the Brain still lacks, as [client-context-follow-ups.md](client-context-follow-ups.md#the-gap-follow-up) describes. The function result carries `followUpOutcome` and `followUpAskCount`.
8. After the retries are used, the failure handler calls `private.dead_letter_context_brain_build` under the failed run's id.

## Components

| Layer                | File                                                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Domain rules         | `packages/domain/src/context-brain-composition.ts`, `packages/domain/src/role-context-brain-composition.ts`                       |
| Output contracts     | `packages/contracts/src/context-brain-composition.ts`, `packages/contracts/src/role-context-brain-composition.ts`                 |
| Events               | `packages/contracts/src/outbox-events.ts`                                                                                         |
| Application commands | `packages/application/src/context-brain-build.ts`, `packages/application/src/context-brain.ts`                                    |
| Store adapter        | `packages/database/src/context-brain-build-repository.ts`                                                                         |
| Model adapter        | `packages/integrations/src/context-brain/openai-context-composition.ts`                                                           |
| Function and sweep   | `apps/workflows/src/inngest/build-context-brain.ts`, `apps/workflows/src/inngest/sweep-context-requests.ts`                       |
| Migrations           | `supabase/migrations/20261130133848_context_brain_builds.sql`, `supabase/migrations/20261130133849_role_context_brain_builds.sql` |
| Database tests       | `supabase/tests/389_context_brain_builds.test.sql`, `supabase/tests/390_role_context_brain_builds.test.sql`                       |
| SQL and TS parity    | `scripts/database/context-brain-build-catalogue.test.ts`                                                                          |
| Concurrency lane     | `scripts/local/verify-context-brain-build-concurrency.ts`                                                                         |
| Integration check    | `apps/workflows/testkit/verify-context-brain-build-integration.ts`                                                                |
| Fakes and fixtures   | `packages/testkit/src/context-brain-fakes.ts`, `packages/testkit/src/client-context-fixtures.ts`                                  |

## Triggers

| Event                                        | Written by                                       | Build reason                                    |
| -------------------------------------------- | ------------------------------------------------ | ----------------------------------------------- |
| `provena/context-brain.build.requested.v1`   | `private.complete_context_item_extraction`       | `extraction_finished`                           |
| `provena/context-item.removed.v1`            | `private.remove_member_context_item`             | `item_removed`                                  |
| `provena/context-brain.compose.requested.v1` | `private.process_context_deletion_requests`      | `item_removed`, for a deletion request          |
| `provena/context-brain.compose.requested.v1` | `private.request_context_brain_build`, the sweep | `member_request`, or the reason the sweep found |

The extraction writes one build request for the Company Brain when it kept a Company fact and one for each Role with a Role fact, with that Role's `roleId`. The removal of a Role item names its Role and queues that Role's Brain. The removal of a Company-wide item queues the Company Brain only; the Role Brains that used the item are queued by the sweep, which finds the removed input. The trigger door queues the Brain the event names and answers `not_found` when the Role asked for is not the Role the event carries.

`private.request_context_brain_build` is the web door for a Member rebuild request, for the Company Brain or for a Role. It writes one audit row naming the Company and the Role. The reasons `member_edit` and `research_published` are values of the table check. Research publication writes no event, so the sweep finds it. Nothing writes `member_edit` yet: the Member edit door that will queue it belongs to the Member edit work.

## Data

| Table                                          | Holds                                                                                                                                                                                     | Status                                                                                                 |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `app.context_brain_builds`                     | One build per row: Brain, reason, request count, lease, pinned prompt version, AI run, path, the versions read and made, the background version and band outcome of a Role build, counts. | **status** `queued`, `composing`, `published`, `unchanged`, `nothing_to_build`, `superseded`, `failed` |
| `app.context_brain_build_inputs`               | The client items whose facts a build read, with the fact count of each.                                                                                                                   | none                                                                                                   |
| `app.context_brain_composition_daily_counters` | One row per Company with its UTC day and its composition model calls.                                                                                                                     | none                                                                                                   |

`context_brain_builds_fence_check` requires a run id and a lease exactly while a build is `composing`. `context_brain_builds_error_pairing_check` requires an error code exactly when it is `failed`. `context_brain_builds_version_pairing_check` requires a version exactly when it is `published` or `unchanged`. `context_brain_builds_background_scope_check` allows a background version only on a Role build, and `context_brain_builds_band_outcome_check` allows `proposed` or `unsupported` only there. The error codes include `role_unavailable` beside `company_unavailable`. No row has a foreign key to a `company_brain_*` table.

## Queue, claim and lease

- Partial unique indexes `context_brain_builds_queued_key` and `context_brain_builds_composing_key` allow one queued and one composing build per Brain.
- Locks are taken in the order Company, Role, items, Brain, build. The claim locks the Brain first and then its build with `skip locked`.
- A claim waits while a Company-wide item has an extraction under `contextBrainBuildExtractionWaitMinutes`, and a Role build also while an item of its Role has. An item of another Role never holds a build back. After the wait the build goes on without it.
- A build of a Role that is archived, or gone, ends `failed` as `role_unavailable` at the claim, the begin, the settle and the sweep. The queue and the Member door answer `role_archived`.
- The Inngest run id is stored on the build with a lease of `contextBrainBuildLeaseSeconds`. A redelivery by the same run resumes. Another run gets `busy` while the lease lives and takes the build over after it lapses. The old build ends `lease_expired`.
- A build begins composing at most `contextBrainBuildComposeAttemptsMaximum` times.
- Every door after the claim is fenced by the run id and answers `stale` under another.

## What a build reads

`private.begin_context_brain_composition` assembles the input.

Company build:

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

1. It prices every open AI run of the build. A Role build takes up to `contextBrainBuildRunsMaximum` runs and up to `contextBrainBuildItemsMaximum` items.
2. It checks the run fence and the lock version of the Brain. A Brain that changed since the build read it ends the build `superseded` and queues another.
3. A queued build supersedes the composing one, unless `contextBrainBuildSupersessionLimit` builds before it were superseded in a row.
4. It calls `private.publish_context_brain_version` for the build's Role, or for the Company, with the band of a Role build. The version is `published`, or `unchanged` when its checksum matches the live one. A Role archived meanwhile ends the build `role_unavailable`.
5. A publication that answers `stale` or `evidence_unresolved` ends the build `superseded` and queues a build of the same Brain with the same reason, unless `contextBrainBuildSupersessionLimit` builds before it were superseded in a row. Then the build ends `failed` as `version_refused` and queues nothing, so the failure cooldown applies.

The eleven-argument settle door carries the band. The ten-argument door remains as a wrapper that settles with no band, so a worker that predates the Role build still settles a Company build; remove it when no deployed worker calls it.

A retryable provider failure is recorded, the build stays `composing` and the step throws so Inngest retries it. Any other failure ends the build with its code. A failed build leaves the live version. When the settle door refuses the shape of what was composed, it writes nothing, so `composeContextBrain` settles the same calls once more as a failure that is not retried with the reason `context_brain_composition_output_invalid`. A second refusal is reported as `stale` and the build ends through the lapsed lease described below. `private.dead_letter_context_brain_build` ends a live build as `automatic_retries_exhausted` and leaves one that another run holds.

## The Role Brain build

A Role build runs the same function, queue, claim and lease. It differs in what it reads, what the model returns and what code checks.

| Input          | Source                                                                                                                                                                                                |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Role facts     | `private.role_context_brain_build_input_document`: Role facts of the Role from `extracted` attempts of complete items that are Company-wide or about the Role, with their quotes, item kind and date. |
| Selling points | The `selling_points` items of the Context Company Brain's current version, as text only. They are background, never cited and never evidence. Their version is the build's `background_version_id`.   |
| Live version   | The Role Brain's current version, as for a Company build. Member and pinned items are carried.                                                                                                        |

The Company facts of an item are not used by a Role build, and the Role facts of a Role item never reach the Company Brain. With no Role fact a build ends `nothing_to_build`, whatever the Role Brain holds and the Company Brain says. The input checksum covers the fact ids, the carried keys, the prompt version and the background version, so a Company Brain that publishes makes the next Role build read again. A Company Brain publishing does not queue a Role build.

The prompt row `role_context_brain_composition` version 1 and `roleContextBrainCompositionOutputSchema` in `packages/contracts/src/role-context-brain-composition.ts` give the answer: items in the nine Role sections that cite facts as `f<n>`, the conflicts the model saw, and a seniority band with the facts that support it, or null. One call covers the input up to the same budget as a Company build; a larger input takes one call for each Role section that has input, up to nine, and the band is read only from the call that saw every section or from the call for `seniority`. The `selling_point` call is made only when the Role has a `selling_point` fact or an earlier item of its own to rework, because the Company Brain's selling points are background and nothing to compose from. The daily ceiling is the Company's, shared by its Company Brain and its Role Brains.

`buildRoleContextBrainCompositionDraft` in `packages/domain/src/role-context-brain-composition.ts` applies these rules after the shared reference and evidence rules. It takes one entry per call, with the references and sections that call was sent, so a section call is held to its own input exactly as a Company call is, and it reads the band only from a call asked for `seniority`.

| Rule              | Behaviour                                                                                                                                                                                                                                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source preference | `settleRoleContextBrainConflict` ranks a transcript, a chat or email thread and a note (`conversation`) above a job description, a document and an org chart (`written`). Within a rank the newer dated source wins. A conversation older than the written side it beats is counted as unsettled, and so are two sources it cannot order. |
| Must-have         | `roleMustHaveStands` keeps a `must_have` only when it cites a `must_have` fact, cites no `nice_to_have` fact and neither it nor its cited statements and quotes hold a phrase of `roleContextMustHaveHedgePhrases`. Otherwise it becomes a `nice_to_have`.                                                                                |
| Salary            | `roleSalaryFiguresAreStated` drops a `salary_band` item with a figure or currency its cited facts do not state, or without a currency they state. "£95k" is not "£95,000".                                                                                                                                                                |
| Seniority band    | `resolveRoleSeniorityBand` keeps the band only when it is valid on the seniority ladder and every fact it cites is a Role fact that still stands and that the call returning the band was sent. Without a band the composed `seniority` items are dropped, so the section is not covered.                                                 |
| Copied background | An item whose text is a selling point of the Company Brain is dropped.                                                                                                                                                                                                                                                                    |
| Age and gender    | An item the shared refusal rejects is dropped and counted as refused.                                                                                                                                                                                                                                                                     |

The settle door takes the band with the version and `private.publish_context_brain_version` stores it in the same transaction, so a version never has a band apart from its `seniority` section. A build that published, or found its content live, records `seniority_band_outcome`: `proposed` when the version carries a band and `unsupported` when the sources earned none. That is the gap a follow-up question asks about. A version the store refuses because of its band ends `failed` as `version_refused`.

## The sweep

`private.queue_due_context_brain_builds` is the fourth step of `sweep-context-requests-v1`. It first ends every composing build, of a Company or of a Role, whose lease has lapsed as `failed` with `lease_expired`, and cancels its open AI runs. Such a build has lost its run: the function returned `disabled`, the run was cancelled, the failure handler failed, or a settlement was refused. Nothing else would end it, and a Brain with a composing build is never due. It locks the Brain and then the build, as the claim does, and leaves one another session holds for the next pass. The answer counts them as `expiredCount`. Then, for each active Company, it asks `private.context_brain_build_due_reason`, queues a build for the reason and writes the compose event. It then does the same for each active Role of an active Company that has a Role fact, in Company and Role id order and within the same limit, asking `private.role_context_brain_build_due_reason`. It also writes another event for a queued build stuck past `contextBrainBuildRedispatchGraceMinutes`, naming its Role when it has one; a stuck build of an archived Role ends `role_unavailable`.

- No build is due while one is queued or composing.
- No build is due for `contextBrainBuildFailureCooldownMinutes` after a failure, or the rest of the UTC day after `spend_ceiling_reached`.
- No build is due while the last three builds all failed within 24 hours.
- The reasons are `research_published` for a current research version the last read did not use, `extraction_finished` for a Company fact (for a Role, a fact of the Role) extracted after that read, and `item_removed` for an input item that is no longer complete and was not redacted by the retention clock. A Role has no research reason. A timed redaction therefore queues no build and the live version keeps its quotes, while a Member removal or a client's request does.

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

- The schema floor does not move with the Role build. A worker built before it (MC-15 alone) must not run against this schema with `MCP_CONNECT_ENABLED` on: its begin door would charge a Role build's calls to the Company's daily ceiling, and the worker could not read a Role answer or the `role_archived` and `role_unavailable` outcomes. MC-15 and MC-16 deploy together, and MCP Connect stays off until they do. Nothing in the database refuses the older worker.
- A Role item's Company facts reach no Brain: the Company Brain refuses Role items and a Role build reads Role facts only, so one Role's material never spreads to the Brain every Role reads.
- A Role rebuild does not carry a band a Member set in an earlier version when the sources earn none; the Member edit work decides whether it should.
- A must-have that the sources hedge in words the phrase list does not hold, while its cited fact is a `must_have`, is kept. No recorded evaluation measures it yet.
- Nothing writes `member_edit` builds, so a Member edit does not start one.
- A published version keeps evidence that cites an item redacted by the retention clock, until a later build replaces the item. A deletion request or a Member removal withdraws such versions and queues a rebuild with the reason `item_removed`. See [client-context-retention.md](client-context-retention.md).
- `app.context_brain_versions.build_id` has no foreign key, so builds point at versions and not the reverse.
- No recorded evaluation measures how a real model follows the preference rules or text planted in a fact.
