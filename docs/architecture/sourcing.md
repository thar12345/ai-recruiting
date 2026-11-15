# Sourcing

Sourcing turns recruiter intent in a chat into a reviewed set of candidates.
This page holds the flow, the checklist model, strategy versions, data sources
and invariants. [sourcing-chat.md](sourcing-chat.md) covers the agent and its
tools. [sourcing-runs.md](sourcing-runs.md) covers scans, company facts,
judgement, continuation and review.

The earlier autonomous strategy and lane engine was removed by
`supabase/migrations/20260917042941_remove_strategy_and_sourcing_lanes.sql`. It
dropped route pools, ranked routes, signal probes, top-K enrichment, employer
facts and candidate signal policies, and its AI prompt rows. Only the shell
tables `strategies`, `strategy_versions`, `strategy_criteria`,
`strategy_approvals`, `sourcing_runs`, `sourcing_run_results`,
`candidate_evaluations` and `criterion_evaluations` remain, and the chat-driven
design fills them. Code that mentions route pools, probes or top-K enrichment
describes the removed engine.

## End-to-end flow

This is the flow the Sourcing tab's own chat ran. The tab and its web actions are
gone (see [Web surface](#web-surface)). The agent chat starts the same
searches through its tools, and the Member's confirmation on a card is the
approval ([agent-chat.md](agent-chat.md)); its executors call
`approveAndRunSourcingProposal` and `continueExaSourcingSearch`. Steps 1 to 7 and
the LinkedIn import below remain in the database and the worker with no web
caller, until the follow-up that removes the old chat-turn pipeline.

1. **Send message.** The tab's `sendSourcingMessageAction` (removed) called
   `requireActiveMember()` and validated the exact form fields. It called
   `requestSourcingChatTurn` in `packages/application/src/sourcing-chat-turn.ts`,
   which runs the door `request_sourcing_chat_turn`. In one transaction the door
   writes `app.sourcing_chat_turns`, an `app.job_runs` row, an `app.ai_runs` row
   pinned to the active prompt, `ai_run_sources` for the Role Brain and Company
   Brain versions, and an outbox row. It calls no provider. The Role Brain must be
   approved and current. One turn may be active per thread.
2. **Dispatch.** The outbox publishes `provena/sourcing-chat.turn.requested.v1`,
   an identifiers-only envelope.
3. **Answer.** `respond-sourcing-chat-v1` runs `runSourcingChatTurn` in one step.
   The claim reloads the message, both Brains, the job description, recent turns,
   the base spec, the thread's persona and the stored prompt, model, schema and
   reasoning effort.
4. **Agent.** The adapter runs a bounded tool loop and returns one of four kinds:
   answer, clarify, proposal or acknowledge. See
   [sourcing-chat.md](sourcing-chat.md).
5. **Validate in code.** `checkSourcingChatEnvelopeV6` in
   `packages/application/src/sourcing-chat-turn-v6.ts` checks the kind, the
   questions and the company lists. A proposal also passes
   `checkSourcingProposalForSave` (schema, company id grounding, canonical name
   regrounding, no age or gender in a query, plan cost). A failing answer gets one
   repair round. If it still fails the turn ends `sourcing_chat_output_invalid`
   and writes no version.
6. **Persist.** `complete_sourcing_chat_turn` stores the intent and components. A
   proposal appends an immutable `strategy_versions` row with source
   `prompt_generated` and moves `strategies.current_version_id`. Other kinds
   append nothing. A turn the Member stops before this step ends `cancelled` and
   writes nothing. See [sourcing-chat.md](sourcing-chat.md#stopping-a-turn).
7. **Edit, tune, approve.** See [Strategy versions](#strategy-versions-and-approval).
   Analysis turns are retired. See
   [sourcing-chat.md](sourcing-chat.md#analysis-turns-retired).
8. **Approve.** The tab's proposal card posted `approveSourcingProposalAction`
   (removed), which parsed the form, called `approveAndRunSourcingProposal`
   (`packages/application/src/sourcing-proposal-approval.ts`) and maps its outcome
   to the card's codes. The command runs three doors in the one order they
   accept, with no shared transaction. It approves the card's exact version
   (`setSourcingStrategyApproval`, fenced by the version id and the strategy
   lock). For a draft Role it then activates the Role once, with the reviewed time
   zone and the approved Role Brain (`activateRoleForSourcing`,
   `packages/application/src/role-sourcing-activation.ts`). Last it requests the
   search. Everything the command can read that a door would refuse is refused
   before any write: a stale version or lock, the Role's status and lock, its
   Company, the Role Brain, a search running anywhere on the Role, an answer in
   flight on the chat, and a missing plan or time zone. A refusal a door gives
   after an earlier step landed leaves that step stored, and the outcome's
   `landed` field names it. A retry with the same key and inputs finishes the
   rest: a version that is current and already approved is not approved again, and
   its strategy lock, which the approval moved, is not compared. An approved
   version whose search never started, or was stopped, shows Start search on its
   card, which posts the same action.
9. **Run.** The command's last step calls `request_sourcing_run` for the source
   `exa_search`, with the default dollar cap, a requested match count of 50 and the
   plan's own variants (`requestExaSourcingRun`, the owner of those settings). The
   browser chooses none of them. The tab's Try again (`runSourcingSearchAction`) requested the
   same approved version again, and its Find more (`findMoreSourcingMatchesAction`)
   continued the newest run; both used `requestExaSourcingRun`. A search emits
   `provena/sourcing-scan.requested.v1`. A Member can stop the run before it
   finishes. See [sourcing-runs.md](sourcing-runs.md#stopping-a-run).
10. **Scan, judge, continue, review.** See [sourcing-runs.md](sourcing-runs.md).
    An approved Candidacy joins the Role's Ready pool. The publish gate then hands
    it to [outreach-and-sending.md](outreach-and-sending.md).

A Member could also name profiles directly. The tab's `importLinkedInProfilesAction`
(removed) parsed pasted URLs with
`parseLinkedInImportUrls` (`packages/domain/src/linkedin-import.ts`), re-reads the
chat's approved version and calls `request_linkedin_import`. The door writes an
`app.imports` row, one `app.import_rows` row per URL, a job run, a
`linkedin_url_import` sourcing run pinned to the approved checklist and an outbox
row for `provena/linkedin-import.requested.v1`. An import runs independently of
an active search, but only one import may be in flight per Role. The worker
fetches each profile once, evaluates it against the checklist and persists it
through the same door a scan page uses, so identity, duplicate and suppression
handling stay in one place. See [sourcing-runs.md](sourcing-runs.md#linkedin-imports).

## The checklist model

A version spec is `sourcingSearchSpecSchema`, a union of the legacy spec and the
checklist spec told apart by `kind`. The checklist contract is
`packages/contracts/src/sourcing-checklist.ts`. Current prompts emit only
`kind: "checklist"`. A legacy spec still parses and runs only on the single-shot
path.

| Part                | Contract                                          | Checked by                                                                                      | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `filters` (pool)    | `sourcingChecklistFilterSchema`                   | The provider search                                                                             | Closed recall-safe fields: titles, person location, profile freshness, seniority and function enums. The model never writes a company condition.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Derived filters     | `sourcingChecklistDerivedPoolFieldKeys`           | The provider search                                                                             | Tenure and experience bounds and company filters written by `deriveSafeNarrowing` in `packages/application/src/sourcing-safe-narrowing.ts`, widened so they admit only a superset of match and near-miss. The model never authors them. A named `employer` requirement becomes a `current_company`, `past_company` or `any_company` filter, by its quantifier, only when every possible match must pass it: the employer is a requirement's whole rule or one of the conjuncts of its top-level `and` groups, or every branch of an `or` there is a named employer. An `employer_definition` (a company class), a `not` or an `or` with any other branch adds no company filter. The compiler sends the filter as the company id or name on the scope's own paths. When that scope has include leaves it puts the company node in `all_of` beside them, so the company matches a different stint than the title; otherwise the node sits directly in the root. An employer requirement is `unverified` when the normalizer's employment collection limit dropped older stints or the collection evidence is unknown, and the filter can then exclude a near-miss the evaluator would have kept. |
| `requirements`      | `requirementSchema`, bounded count and rule depth | Code: `evaluateSourcingChecklist` in `packages/application/src/sourcing-checklist-evaluator.ts` | Rule kinds: group, employer, employer definition, role and company tenure, promotion count, title held, school, experience, estimated age, years since graduation, inferred gender, judgement, and `person_country`, which only a checklist v2 spec accepts (it is outside `sourcingChecklistRuleKinds` and both model-facing JSON schemas, so the sourcing chat cannot write it; the agent chat's search brief compiles it in code). Each has an allowance and an origin (agent, assumed, chosen, member). `estimated_age` and `inferred_gender` are protected-attribute rules kept for audit only: their evidence values (`estimatedAge`, `ageBasis`, `inferredGender`) are never a model feature or judge input, and `private.load_protected_attribute_rule_usage` reports the versions, runs and decisions that carry them.                                                                                                                                                                                                                                                                                                                                                                 |
| Judgement predicate | `SourcingChecklistJudgementRule`                  | AI, survivors only                                                                              | Allowed only as a requirement's whole top-level rule. Code marks it `pending_judgement`, a provisional pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `ranking`           | `sourcingSearchCriterionSchema`                   | Code signals plus AI judgement criteria                                                         | Signals are scored by `packages/application/src/sourcing-signal-scorer.ts`. Weights are high, medium, low.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `definitions`       | `sourcingChecklistDefinitionSchema`               | Code, from company facts                                                                        | A `company_class` predicate over acquisition, public status, founding year, funding, headcount and growth. Used through `employer_definition`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `notes`             | Assumptions and answers                           | Display only                                                                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Questions           | `sourcingChatQuestionsSchema`                     | Display only                                                                                    | Bundled questions are valid only with a null spec.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

Judgement criteria across requirements and preferences share one index space,
because the judge addresses a criterion by index. The helper
`sourcingChecklistJudgementCriteria` is mirrored in SQL by
`private.sourcing_version_judgement_criteria`.

A `title_held` rule reads titles as words in `packages/application/src/sourcing-title-match.ts`:
abbreviations are written out (`Sr.` is senior, `SDE` is software development
engineer), developer and engineer read as one, and word order is ignored. A title
that covers every word of a phrase passes. One that covers half or more of them,
including the phrase's last word, is `near` (a title of the same kind of job at a
neighbouring seniority), so the person is kept as a near miss instead of hidden. A
profile with no title is `unverified`. The `title_match` ranking signal uses the
same reading.

Banding is `computeBand` in `packages/application/src/sourcing-checklist-evaluator.ts`.
All requirements passing is `match`. Exactly one near or one unverified is
`near_miss`. Anything else is `hidden`. Unverified never passes alone. That is
the code stage. When the judge resolves a judgement requirement,
`resolveSourcingChecklistJudgement` bands over every requirement except a judged
one the profile could not decide, so lack of evidence never hides a person; such
a person is a near miss while any judged requirement is unconfirmed, and the
card names each one. A hidden
row is stored with `eligibility = 'filtered'` and no Candidacy. Evidence
envelopes are versioned and old versions stay readable. They hold data only, and
the UI renders words from message keys.

The stored prompt states the same split. Prompt versioning is in
[ai-platform.md](ai-platform.md).

## Strategy versions and approval

- A strategy row is a sourcing thread. A Role can have several threads.
  Candidacies, decisions and suppression are Role-wide. Threads scope only
  strategies, turns and runs.
- `strategy_versions` are immutable. The chat writes `prompt_generated`
  versions and Member edits write `human_edit` versions. The enum
  `app.strategy_version_source` also keeps values from the removed engine.
- The agent chat is a second producer of versions. `private.save_agent_sourcing_search`
  appends an unapproved `prompt_generated` version to the one thread the chat
  keeps for a Role (`strategies.agent_conversation_id`), compiled in code from the
  chat's search brief (`strategy_versions.agent_sourcing_brief_id`); the
  Member's confirmation on the proposal card approves it. See
  [sourcing-chat.md](sourcing-chat.md) and [agent-chat.md](agent-chat.md).
- The chat is the only web path that appends a version. The web has no control
  to remove a filter chip, tune an allowance, weight or definition, or ask for an
  analysis. The application commands behind them (`removeSourcingStrategyFilter`,
  `saveSourcingChecklistTuning` and the analysis commands) and their doors remain
  in `packages/application/src/` and `supabase/migrations/`, with no web caller.
- Approval is the first door of `approveAndRunSourcingProposal`. It writes
  `strategies.latest_approved_version_id` and an immutable `strategy_approvals`
  row. Any newer version withdraws approval, because the two pointers no longer
  match.
- An analysis is a chat turn of kind `analysis`. It appends no version, moves no
  pointer and changes no approval. The web loader leaves analysis turns out of the
  transcript, and one that is still running keeps its chat busy until it settles.
- A run needs an approved and current version. Tuning is refused while a run is
  active. A rescore pins a new, unapproved version, so it can be reviewed but not
  spent.

## Data sources and what is persisted

| Step                | External source                            | Persisted                                                                                                                                                                                                    | Transient                        |
| ------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| Chat answer         | OpenAI Responses and hosted web search     | Reply, assumptions, spec version, questions, web sources, token counts on `ai_runs`                                                                                                                          | Reasoning items, tool results    |
| Resolve, explore    | Crust identify and autocomplete            | Grounded ids and names inside the saved spec                                                                                                                                                                 | Lookup results                   |
| Preview             | Crust person search                        | `preview_json` samples, kept only if filters equal the saved spec                                                                                                                                            | Model-facing projection          |
| Estimate            | Crust person search and company snapshots  | `estimate_json` counts and projection, company facts snapshots                                                                                                                                               | Sample profiles                  |
| Find companies      | Crust company search                       | Ids and names only if saved in the spec                                                                                                                                                                      | Rows                             |
| Scan page           | Crust person search                        | `people`, `person_identifiers`, `person_profile_snapshots`, `sourcing_run_results`, `sourcing_run_pages`, `candidate_evaluations`, `candidacies` for eligible rows                                           | Raw response                     |
| Scan page (Exa)     | Exa people search                          | `people`, `person_identifiers`, `person_profile_snapshots` (schema 5), `sourcing_run_results`, `sourcing_run_pages`, `candidate_evaluations`, `candidacies` for eligible rows; suppressed rows leave nothing | Raw response                     |
| Company facts       | Crust company search by id, company enrich | `company_facts`, `company_headcount_history`, `company_funding_rounds`                                                                                                                                       | None                             |
| Company facts (Exa) | Exa company lookup by id                   | `company_facts` with `provider = 'exa'`                                                                                                                                                                      | None                             |
| Import profile      | Crust person enrich by LinkedIn URL        | `imports`, `import_rows`, and the scan page tables for the one run, except `sourcing_run_pages`                                                                                                              | Raw response                     |
| Judgement           | OpenAI                                     | `candidate_evaluations`, `criterion_evaluations`, `ai_runs`, batch rows                                                                                                                                      | Model text that fails validation |

Contact enrichment is not part of sourcing. See
[outreach-and-sending.md](outreach-and-sending.md).

## Web surface

The Sourcing tab (`apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx`)
holds no chat. For a Member who gets the chat (a pilot Member, or everyone once
the switch is on) it draws `SourcingChatLanding`: a link to the Member's newest
chat about the Role (`private.find_agent_conversation_for_role`, read by
`role-chat-conversation-data.ts`), or to `/chat?role=<id>` when there is none, a
notice for an archived Role, and Calibration. A Member who does not get the chat,
and a chat state that cannot be read, see `SourcingUnavailableCard`. The page
starts no read of the Role's earlier Sourcing chats. See
[web-application.md](web-application.md#app-router-structure) and
[agent-chat.md](agent-chat.md#gates-and-authority).

Under `apps/web/src/features/roles/`:

| Kind        | Files                                                                                                                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loaders     | `role-chat-conversation-data.ts`, `sourcing-calibration-data.ts`, `sourcing-cards-data.ts` (the page-of-cards read the chat's pack panel uses: `readSourcingCardsPage`, `readRunRequirementLabels`) |
| Actions     | `sourcing-calibration-actions.ts`                                                                                                                                                                   |
| View models | `sourcing-chat-landing-view-model.ts`, `sourcing-results-view-model.ts`, `candidate-card-view-model.ts`, `sourcing-calibration-view-model.ts`                                                       |
| Components  | `components/sourcing-chat-landing.tsx`, `components/candidate-review/` (shared with the chat's pack panel and the Candidates slide-over), `components/calibration/`                                 |

Repositories are `packages/database/src/sourcing-*-repository.ts` and
`role-sourcing-activation-repository.ts`.

The Sourcing tab has no composer, chat list, drawer, status poller or generative
parts, and the web app has no `status` or `cards` route and none of the old
actions (`sendSourcingMessageAction`, `approveSourcingProposalAction`,
`runSourcingSearchAction`, `findMoreSourcingMatchesAction`,
`importLinkedInProfilesAction` and the rest). Nothing in the web app calls the
old chat-turn pipeline: its commands in `packages/application`, its doors, the
`respond-sourcing-chat-v1` worker and its prompt stay until the follow-up that
removes them, and no row of an old chat is deleted. What the earlier chats found
is still read: the Candidates tab names the chat that found a candidate as text,
and the agent's pack tools read every run of the Role.

### Candidate cards and profiles

The agent reads a candidate pack, which is one checklist search run of the Role
and never a cancelled run or an import, through `private.load_agent_sourcing_packs`
and `private.load_agent_sourcing_results`. `loadSourcingPack` in
`packages/application/src/sourcing-packs.ts` reads the pack's Matches and Near
misses with `sourcingCardsBandQuery`, the query `readSourcingCardsPage` sends too,
and maps each requirement to Met, Not confirmed or Short. It holds at most the
first fifty of each band, beside the band's full total, so the model's pack view
counts Met, Not confirmed and Short over those candidates only and carries
`countedCandidates`, with `countsAreSample` when that is fewer than the band
totals; the pack card's "+N" is the band total less the initials shown.

A card names a requirement by the label in the spec its run was pinned to, never
the chat's current version's: a refinement keeps a requirement's id and can change
what it asks. `readRunRequirementLabels` (`sourcing-cards-data.ts`) reads
them from the run's own version through `loadSourcingVersionRequirementLabels`
and `private.load_sourcing_version_requirement_labels`, a web-only, Member- and
Role-scoped door that returns `{versionId, requirements: [{id, label}]}` for the
Role's checklist versions and nothing else of the spec (no query plan, ranking or
notes). A version it does not return, or a failed read, makes the run unavailable
rather than falling back to another version's words. Because the version is the
run's own, an earlier search found under a persona since refined shows its people
decidable in the words they were judged against.

The chat's pack panel reads a page of one band of a run, narrowed to one
decision filter and at the page size it asks for, through `readSourcingCardsPage`
in `apps/web/src/features/roles/sourcing-cards-data.ts`. For each page it reads, in
parallel, the review facets through `loadSourcingRunReviewFacets` without
profiles (and, for a checklist run, with criteria) and the card faces through
`loadSourcingCardProfiles` and `private.load_sourcing_card_profiles`, behind
`loadSourcingRunResultsPage`. That door is web-only and checks the same Member,
Role and run scope as the facets door but reads no completeness, suppression or
review state. For each result it returns the photo and the location taken from
the saved snapshot's JSON, which the adapter re-validates (an https photo of at
most 2048 characters, a location of at most 300). The saved profile never rides
with a card page, so a render's size follows the number of cards and not the size
of their histories. A run that never banded its rows is one group of every row. A
failed read of either door is a refusal the panel says, never a failed page. When
a page holds duplicates, it then asks `loadSourcingDuplicateDecisionRows` which
earlier row each is decided on, and reads those rows' facets from their own runs.
Such a card shows its "Also in" line above Approve and Reject, and its decision
is sent to the earlier row (see [sourcing-runs.md](sourcing-runs.md)). A failure
of either read leaves the duplicates without controls.
`sourcingCardsPageResponseSchema`
(`apps/web/src/features/roles/sourcing-cards-contract.ts`) shapes the rows of the
panel's answer, and the browser parses it again.

A card's experience and education are read when its details first open.
`useSourcingCardProfile` fetches
`apps/web/src/app/api/roles/[roleId]/sourcing/profile/route.ts` with the `run`
and `result` keys, which reads one result through
`private.load_sourcing_card_profiles` with the profile included and answers the
`sourcingProfileResponseSchema` body. The route calls `requireActiveMember`
first, refuses a repeated or unknown key with 400, answers 403 for a Member the
door refuses, 404 for a Role, run or result outside the Member's scope or a
result with no profile, 503 when the read fails, and never caches. The card
shows a loading line while it waits, a note that the profile is unavailable for
a 400, 403 or 404 or a profile this build cannot read, and a failure with a
Try again button for anything else. The answer is kept while the details close,
so reopening them reads nothing.

`decodeCandidateReviewProfile` reads profile versions 1 to 5. An Exa snapshot
keeps a single plain headline under its matching name heading, or a display line
from its current title and employer, when available. It participates in the
snapshot checksum but stays out of model projections. School years have year
precision; collection evidence is absent because the provider returns each entity
whole. The photo is the result's image, excluding LinkedIn's shared silhouette.

## Invariants

- Events carry identifiers only. All sourcing envelopes extend
  `outboxEventEnvelopeSchema` and reload content in the claim.
- Each sensitive operation is one `step.run` whose result holds only ids, counts
  and closed codes. Failure telemetry is content-free.
- Every worker door checks the exact claim token and a live lease. Stale claims
  write nothing. Dead-letter handlers wait out a live lease.
- A paid call is never billed twice. The legacy run has zero retries. Scan pages
  use the provider-effect fence. Judge batches are idempotent and bounded.
  Rescore makes no provider calls.
- One active run per Role. Decisions on a superseded run are refused. A stopped
  run is `cancelled`, is never a thread's or the Role's newest run and holds no
  review candidates.
- An import never approves, publishes or sends. It reuses an existing person and
  Candidacy without changing a decision, and a suppression match stops the URL
  before any fetch.
- Web actions call `requireActiveMember` and validate exact fields. Doors recheck
  Member, Role, Company and Role Brain status. Question-bundle answers are rebuilt
  in SQL from stored options, so the browser cannot spoof them.
- The judge receives `toModelPreviewSample` of the profile and the criteria,
  never checklist evidence (`packages/application/src/sourcing-run-evaluation.ts`).
  The signal scorer reads no estimated age or inferred gender.
- The agent has no special write rights. Its output passes the same schema as
  human edits, plus grounding and compilation. Derived filters are always
  recomputed by code, so a checklist spec's company reaches the provider only
  as a derived filter. Legacy specs, and `preview_people` which takes them, can
  still send authored current or past company filters.
- Snapshots referenced only by hidden rows are redacted 30 days after the newest
  reference by `redact-filtered-profile-snapshots-v1`, unless a calibration
  sample from `draw-sourcing-label-samples-v1` retains them until its
  `retain_until`. The same pass nulls the judge's explanations kept for those
  rows and leaves the verdict words. See [sourcing-runs.md](sourcing-runs.md).

## Known gaps

- The earlier-runs read is one call over the Role's 25 newest unfinished runs.
  A chat's older unfinished run beyond that window gets no earlier-cards group,
  so its undecided people are not reachable from the chat until newer runs
  finish. A chat-scoped door parameter would remove the window.
- An import into an Exa chat skips company facts, so a definition requirement
  reads `unverified` on an imported profile. See
  [sourcing-runs.md](sourcing-runs.md).
- A stopped run and a judged completion write no system turn, so the web derives
  them. A stopped run is not in the workspace read, so its cost is not shown.
- A locked thread was locked in the web only, and the tab that checked it is
  gone. For an import the lock was checked in `importLinkedInProfilesAction`
  (removed), not in `request_linkedin_import`.
  `request_sourcing_chat_turn` does not refuse a send on one, and
  `claim_sourcing_chat_turn_v2` reports the lock to the worker.
