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

1. **Send message.** On the Sourcing tab,
   `apps/web/src/features/roles/sourcing-actions.ts` `sendSourcingMessageAction`
   calls `requireActiveMember()` and validates the exact form fields. It calls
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
8. **Approve.** The proposal card posts `approveSourcingProposalAction`, which
   parses the form, calls `approveAndRunSourcingProposal`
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
   browser chooses none of them. Try again (`runSourcingSearchAction`) requests the
   same approved version again, and Find more (`findMoreSourcingMatchesAction`)
   continues the newest run; both use `requestExaSourcingRun`. A search emits
   `provena/sourcing-scan.requested.v1`. A Member can stop the run before it
   finishes. See [sourcing-runs.md](sourcing-runs.md#stopping-a-run).
10. **Scan, judge, continue, review.** See [sourcing-runs.md](sourcing-runs.md).
    An approved Candidacy joins the Role's Ready pool. The publish gate then hands
    it to [outreach-and-sending.md](outreach-and-sending.md).

A Member can also name profiles directly. `importLinkedInProfilesAction` in
`apps/web/src/features/roles/linkedin-import-actions.ts` parses pasted URLs with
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

Under `apps/web/src/features/roles/`:

| Kind        | Files                                                                                                                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Page        | `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx`                                                                                                                                  |
| Loaders     | `sourcing-data.ts`, `sourcing-chat-cards-data.ts`, `sourcing-cards-data.ts`, `sourcing-activation-data.ts`, `sourcing-calibration-data.ts`, `linkedin-import-data.ts`, `role-chat-conversation-data.ts`      |
| Actions     | `sourcing-actions.ts`, `candidate-decision-actions.ts`, `sourcing-calibration-actions.ts`, `linkedin-import-actions.ts`                                                                                      |
| View models | `sourcing-view-model.ts`, `sourcing-results-view-model.ts`, `candidate-card-view-model.ts`, `sourcing-calibration-view-model.ts`, `linkedin-import-view-model.ts`                                            |
| Components  | `components/sourcing/` (the old tab), `components/candidate-review/` (shared with the chat's pack panel and the Candidates slide-over), `components/calibration/` and `components/sourcing-chat-landing.tsx` |

Repositories are `packages/database/src/sourcing-*-repository.ts` and
`role-sourcing-activation-repository.ts`.

`sourcing-cards-data.ts` holds the page-of-cards read that the old tab, the cards
route and the chat's pack panel share (`readSourcingCardsPage`,
`readRunRequirementLabels`, `loadSourcingReviewActor`); `sourcing-chat-cards-data.ts`
keeps only the old tab's first-page loader. A Member who gets the chat (a pilot
Member, or everyone once the switch is on) does not get the tab described below:
the page renders `SourcingChatLanding` with Calibration, and the old tab's reads
and start-work actions stay closed to them. See
[web-application.md](web-application.md#app-router-structure) and
[agent-chat.md](agent-chat.md#gates-and-authority).

For a Member who does not, the tab is one chat. `?thread=` is its only URL state, and every other parameter
is ignored. The page starts the Role, workspace, import-status and Calibration
reads once, reads the viewed chat's imports once the workspace has named the
chat, and renders `SourcingChatScreen`
(`apps/web/src/features/roles/components/sourcing/sourcing-chat-screen.tsx`) in
one Suspense boundary, whose fallback is the chat skeleton.

| Part                 | File                                                                                                                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Screen               | `sourcing-chat-screen.tsx`, a list column beside the chat of the chat in view                                                                                                                         |
| Chat list            | `sourcing-chat-list.tsx`: New persona, rename, close, archived chats, restore                                                                                                                         |
| Drawer               | `sourcing-chat-drawer.tsx`: the list in a sheet below the `lg` breakpoint                                                                                                                             |
| Transcript, composer | `sourcing-chat.tsx`                                                                                                                                                                                   |
| Generative parts     | `chat-component.tsx`: one switch over the stored component kinds                                                                                                                                      |
| Unknown-chat notice  | `sourcing-thread-notice.tsx`: in the chat pane, so a phone reads it                                                                                                                                   |
| Composer focus       | `sourcing-composer-focus.ts`: the focus request of New persona, a send and a stop, held in the module with the chat that may honour it                                                                |
| Calibration row      | `components/calibration/calibration-slot.tsx` reads the samples in a Suspense boundary of its own; `calibration-disclosure.tsx` draws the closed row; `calibration-labels.tsx` holds the labels given |
| Import               | `sourcing-chat.tsx` offers Import for a draft of profile URLs; `import-entry.tsx` draws each import                                                                                                   |

`sourcing-data.ts` reads `private.load_sourcing_workspace_v2` through
`packages/database/src/sourcing-workspace-repository.ts`. The v2 keys are decoded
by `packages/database/src/sourcing-exa-reads.ts`. The view model drops analysis
turns from the transcript, keeps system turns (a run's lifecycle, with no Member
message) and reads each turn's intent, envelope version, components and cost. A
pending or processing analysis left from before the Exa chat is not in the
transcript, but `activeTurn` carries it, so the closed composer, the status row,
Stop and the poller all read the same turn.

The generative parts live in `components/sourcing/components/`, except the answer parts, which are shared with the chat kit:

| Part             | File                                                                                                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Answer parts     | `apps/web/src/features/chat/components/display/`: `text-component.tsx`, `company-list-component.tsx`, `fact-list-component.tsx`, `suggested-actions.tsx` |
| Question options | `question-options.tsx`: a radio group per question, optional own words, one Send answers                                                                 |
| Proposal         | `proposal-card.tsx`: underlined additions, time zone for a draft Role, Approve, `request-changes-input.tsx` for edits                                    |
| Search progress  | `run-status.tsx`: step rows, outcome in words, cost line, Stop search, Try again and Find more                                                           |

The view model derives what these draw. A proposal turn is `pending`, `approved`,
`superseded` or `stale` from its result version, the thread's current version, the
approval pointer and the proposals after it. A run's system turns are merged onto
the run's last turn, and its outcome comes from the snapshot's newest run. A run
that is neither active nor the newest, and wrote no terminal entry, reads as
stopped, because a stopped run records no entry and is never the newest. An older
run a later one followed reads as ended. The snapshot's newest run excludes a
stopped one, so a run is stopped when its first entry came after that run was
requested, and ended when it came before. A queued run with no entry yet draws a
searching row from the active run, and a failed newest run with no entry draws
its failure with Try again. Try again and Find more name the run they were drawn
for and refuse unless it is still the newest and in that state. Find more follows the workspace's `findMore` hint, which for an Exa run holds the
cursor and the plan's length (`20261031000400`). The page
reads `loadSourcingActivationData` beside the workspace, and an unreadable
activation never reads as an active Role.

A thread is locked when its current strategy is not a checklist v2 spec or its
newest search run is a `crust_search` run. `sourcing-view-model.ts` and
`claim_sourcing_chat_turn_v2` apply the same rule. A locked thread renders its
turns read-only, ends with a `locked_notice` component the web adds when the
transcript has none, and disables the composer.

The transcript renders each stored component through `ChatComponent`. `text`,
`fact_list`, `company_list`, `suggested_actions`, `question_options`, `proposal`,
`run_status` and `locked_notice` draw. `candidate_cards` draws one neutral line,
and a component the build cannot parse is kept as `unsupported` by the
application snapshot and draws a line saying so. A turn whose envelope version is
5 or less keeps its assumptions, web sources, preview, estimate and question
bundle, read-only. A suggested action sends its own words through the composer's
path. Suggested actions and question options belong to the newest conversation
turn only, and suggested actions that follow a company list draw under it. A
system turn and a locked turn's acknowledgement store a reply only to satisfy the
column (`Run update.` and `lockedSourcingChatTurnReply`); the
transcript shows their components and not that text.

### Change detection and refresh

The tab does not render its route on a timer. One poller watches work in flight
and refreshes the route when something it shows has changed.

1. `SourcingStatusPoller`
   (`apps/web/src/features/roles/components/sourcing/sourcing-status-poller.tsx`)
   wraps the chat list and the chat once in `sourcing-chat-screen.tsx`. It is
   active while the render shows an active search, a running turn in the viewed
   chat, a turn in another open chat, a LinkedIn import, an evaluating run or a
   scoring repair that was asked for.
2. While the tab is visible, it requests `/api/roles/{roleId}/sourcing/status`
   with the viewed chat and the run a component registered with
   `useSourcingStatusRun`. It asks every two seconds for the first eight minutes
   of polling, every five seconds until twenty minutes, then every ten, so a long
   Exa run keeps updating without a request every two seconds. It sends at most
   one request at a time, and none while a hold is registered or a refresh it
   started is running; time spent waiting for those or for a hidden tab does not
   count toward the pace. A new watched fact (a turn sent while a search scans, a
   run that moved on) starts the pace over.
3. `apps/web/src/app/api/roles/[roleId]/sourcing/status/route.ts` calls
   `requireActiveMember`, parses the params and the query strictly, and reads
   `private.load_sourcing_status` through `loadSourcingStatus` in
   `packages/application/src/sourcing-status.ts`. It answers 403 for a Member the
   door refuses, 404 for a Role, chat or run outside the Member's scope, 503 when
   the read fails, and never caches.
4. The door applies the scope of `private.load_sourcing_workspace`: an active
   Member pair, then a Role of an active Company. A chat or run that is not the
   Role's is refused. The row holds identifiers, statuses and counts, plus the turn
   progress label and detail already shown in the chat. It holds no personal data.
   The counts are the progress the page shows: for the viewed chat's newest search,
   scanned, match and near-miss counts, the pool size, persisted pages, rechecked
   people and pending judgements, and for the run the results show, its evaluation
   job, pending judgements, rescore batches and, while it is evaluating, its
   scoring coverage and band counts. For the viewed chat's newest search run it
   also holds `viewedThreadRun`: the run's provider and its dollar cost and cap in
   millionths of a dollar, and `cardCount`, its matches and near misses together
   (null until the run has banded its rows). The active run carries its provider.
5. The poller sorts every fact of the answer into one of three groups in
   `apps/web/src/features/roles/sourcing-status-contract.ts`, and compares each
   with the previous answer:
   - Transitions (`sourcingStatusTransitionSignature`): which work is in flight
     and how it stands, such as a run's status, a new turn or strategy version,
     the cards becoming available (`cardCount` going from null to a number), a
     run finishing, its scoring job starting or its last pending judgement
     settling, and a LinkedIn import changing status. A change starts one
     `router.refresh()` in a transition at once.
   - Counts (`sourcingStatusCountsSignature`): the number of cards, the scoring
     coverage, the scan, match, near-miss, pool, page and judgement counts, the
     run's pending judgements and rescore batches, and the rows an import has
     settled. They move on every Exa page, judge batch and imported profile, so
     a change refreshes the route at most once every ten seconds, counted from
     the last refresh whatever started it.
   - Live figures (`sourcingStatusLiveSignature`): the viewed run's spend and cap,
     and the viewed turn's progress label, detail and update time. A change
     refreshes nothing. The poller keeps the figures in its context, and the
     run status's spend line (`useSourcingLiveRunCost`) and the chat's thinking
     row (`useSourcingLiveTurnProgress`) read them, but only for the run or turn
     id that matches the one rendered, so a figure for another run or turn never
     shows. They live in a context of their own, so an answer re-renders only
     what shows them. A figure an answer no longer carries (the turn finished)
     stays while the render still shows that turn or run, and so does one the
     poller holds when it stops or stalls; they go when the watched facts change
     and the loop starts over, which a refresh that lands causes, and when the
     page shows no work in flight.

   The first answer is the baseline, and it also refreshes once if the page
   already disagrees with it on a fact it shows (not on spend, progress or a
   count). A refresh that leaves the page disagreeing is repeated at most three
   times. At most one refresh is in flight: the poller sends no request while
   one runs, so a change that happens meanwhile is compared with the baseline
   afterwards and costs one more refresh.

6. 401, 403, 404, an unexpected status or a body outside the contract stop the
   poller. A 401, 403, 404 or a redirect (an ended session) also sets
   `connectionLost`, which the chat shows once as a status line under the
   transcript. Any other stop, a body outside the contract (a deploy between the
   page and the route) or an unexpected status, sets `stalled` while the page
   still shows work in flight, and the chat shows a status line asking for a
   reload. A run that outlasts the eight fast minutes does not stop the poller:
   it only slows. The one time stop is a ceiling of two hours of polling with no
   new watched fact, after which a run that is still going is stuck rather than
   slow, and `stalled` asks for a reload. A 5xx or a network failure retries on
   the next tick and counts toward that ceiling like any other request.

Components register a hold with `useSourcingPollHold` while an action, decision or
save is pending, so a poll refresh never queues ahead of the Member's action. The
composer takes focus back after a send, a suggested prompt or action, Resend or
Stop once it opens again, including after the remount a Role's first chat
causes, and the phone drawer leaves focus on the new persona's composer rather
than returning it to the strip. The chat keeps the composer's focus through a refresh, and it scrolls a settled
transcript to the top of its newest completed entry and a transcript with a turn
in flight to its end.

A candidate decision renders before the server has recorded it.
`CandidateDecisionSavesProvider`
(`apps/web/src/features/roles/components/candidate-review/candidate-decision-saves.tsx`)
holds the queue, and each `candidate_cards` component mounts one with its own
rows. On confirm it shows the decision through
`useOptimistic`, counts it in the run's decided and undecided figures, and queues
the request on one client promise chain, so the server receives one decision at a
time in confirm order. Each confirm carries a new idempotency key, and a retry of
an uncertain save repeats the same request and key. The page the action itself
refreshes reconciles the rows and the run's counts, and the number ready for
Outreach is read from that page only. A refusal puts the decision back to the
stored one, or to none, and the candidate shows the refusal. The poller's hold
spans the whole queue.

### Candidate cards and profiles

A finished search's candidates are the `candidate_cards` component of the chat.
Nothing stores that component: `toSourcingWorkspaceView` adds it to the newest
`run_status` system turn that names the chat's newest search run when the run is
`completed`, `evaluating` or `failed` on `sourcing_scoring_incomplete`. A run
with no status turn (searched before the Exa chat, or one whose completion wrote
none) gets its cards after the last turn of the transcript.

Only a continuation (`p_parent_run_id`, same version) carries rows forward. A
refinement or a repeat search starts with no rows, so the people an earlier
search left undecided are reachable only from that search. The page lists them
beside the workspace: `readEarlierCardRuns` in
`apps/web/src/features/roles/sourcing-data.ts` reads
`private.load_unfinished_candidate_review_runs` through
`loadUnfinishedCandidateReviewRuns` in one call, `limit` 25 and no
`beforeRunNumber`. The door lists the whole Role's unfinished runs newest first
and takes no chat, so the read sees only the Role's 25 newest and keeps those
that belong to the thread, counting their pending and skipped candidates. The
view model drops the thread's newest run, whose cards the transcript draws. Each
remaining run becomes an
`earlierCards` group on that run's newest status turn, or at the top of the
transcript when it has none, drawn by `EarlierRunCards` as a collapsed
"{n} undecided from an earlier search". Nothing is read until it opens: the
component then asks the cards route for the run's rows. An opened group decides
like the newest search's cards and stores its own run's turn. A run a
continuation superseded has no group, because the door refuses its decisions. A
failed newest run draws no cards, since the results door shows a failed run only
when it failed on `sourcing_scoring_incomplete`, so the completed run before it is
what stays reachable.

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
what it asks. `readRunRequirementLabels` (`sourcing-chat-cards-data.ts`) reads
them from the run's own version through `loadSourcingVersionRequirementLabels`
and `private.load_sourcing_version_requirement_labels`, a web-only, Member- and
Role-scoped door that returns `{versionId, requirements: [{id, label}]}` for the
Role's checklist versions and nothing else of the spec (no query plan, ranking or
notes). A version it does not return, or a failed read, makes the run unavailable
rather than falling back to another version's words. Because the version is the
run's own, an earlier search found under a persona since refined shows its people
decidable in the words they were judged against.

1. The page reads the cards after the workspace, because the run comes from it.
   `loadSourcingChatCardsData`
   (`apps/web/src/features/roles/sourcing-chat-cards-data.ts`) reads the first
   page of the matches band and of the near-miss band, 25 rows each and in
   parallel, through `loadSourcingRunResultsPage`. For each page it reads, in
   parallel, the review facets through `loadSourcingRunReviewFacets` without
   profiles (and, for a checklist run, with criteria) and the card faces through
   `loadSourcingCardProfiles` and `private.load_sourcing_card_profiles`. That
   door is web-only and checks the same Member, Role and run scope as the facets
   door but reads no completeness, suppression or review state. For each result
   it returns the photo and the location taken from the saved snapshot's JSON,
   which the adapter re-validates (an https photo of at most 2048 characters, a
   location of at most 300). The saved profile never rides with a card page: the
   page and the cards route carry only the face, so a render's size follows the
   number of cards and not the size of their histories. A run that never banded
   its rows is one group of every row. A failed read of either door is
   `unavailable` and never fails the page. When a page holds duplicates, it then
   asks `loadSourcingDuplicateDecisionRows` which earlier row each is decided on,
   and reads those rows' facets from their own runs. Such a card shows its
   "Also in" line above Approve and Reject, and its decision is sent to the
   earlier row (see [sourcing-runs.md](sourcing-runs.md)). A failure of either
   read leaves the duplicates without controls.
2. Show more reads the next page of one band through
   `apps/web/src/app/api/roles/[roleId]/sourcing/cards/route.ts`. Every page,
   the first and each Show more, is 25 rows, one of the sizes the results door
   serves, so a card's place in its list is counted in pages of one size. The
   route calls `requireActiveMember`, parses the params and the `run`, `thread`,
   `band` and `page` keys strictly (and an optional `labels=1`), and reads the
   same three doors. It also returns the run, and with `labels=1` its requirement
   labels, which an earlier group's first read asks for. It answers 403 for a
   Member the door refuses, 404 for a Role, chat or run outside the Member's
   scope, 400 for a malformed request, 503 when the read fails, and never caches.
   `sourcingCardsPageResponseSchema`
   (`apps/web/src/features/roles/sourcing-cards-contract.ts`) shapes the body, and
   the browser parses it again.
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
3. The component registers its run with `useSourcingStatusRun`, so an evaluating
   run keeps the poller alive and a refresh brings judged rows in, and holds the
   poller while a page is being read. Rows Show more brought are keyed by
   `resultId`, read again when the server renders, and counted for a card's place
   from the de-duplicated list. The pages of both bands are read again in
   parallel, at most three at a time; a band whose page cannot be read keeps the
   rows it had, and unmounting stops the reads still waiting. The review state
   they came with is used only while it is the one the server last rendered.
4. A decision goes through the unchanged Server Actions. A card stores decision
   context version 3 (`view: "chat"`, the turn it hung on, its place among the
   cards, how many cards were showing, its band and the run's strategy version)
   when it hangs on a status turn, and version 2 with `view: "cards"` and the
   page it was read on when it does not. A card's context names its own row's
   strategy version, and the action refuses a context whose version differs from
   the form's. Nothing locks a decision: a chat made
   with the previous search is read-only for messages, and its cards still accept
   Approve and Reject, so the people it left undecided are not stranded.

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
- A locked thread is locked in the web only. For an import the lock is checked
  in `importLinkedInProfilesAction`, not in `request_linkedin_import`.
  `request_sourcing_chat_turn` does not refuse a send on one, and
  `claim_sourcing_chat_turn_v2` reports the lock to the worker.
