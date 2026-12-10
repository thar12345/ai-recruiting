# Sourcing runs

A run turns an approved checklist version into scored people. The surrounding
flow is in [sourcing.md](sourcing.md). Provider adapters are in
[providers-and-integrations.md](providers-and-integrations.md).

## Run request

The application owns the Exa run request. `requestExaSourcingRun` in
`packages/application/src/sourcing-proposal-approval.ts` builds it from
`sourcingProposalRunSettings`, so the dollar cap lives in one place. Two commands
in the same file reach it: `approveAndRunSourcingProposal` (a confirmed search)
and `continueExaSourcingSearch` (Find more). Each calls the door `request_sourcing_run` with `source: 'exa_search'`, the
default dollar cap, a batch size of 100, 50 requested matches, no credit cap, no
provider query and no variant cap, so the door clamps the variants to the plan.
The pool date is the UTC day by the command's clock, or the lineage's pinned date
for Find more. The browser posts identifiers only.
The first caller is a confirmed agent proposal. The `sourcing_propose_search`
executor (`packages/agent-tools/src/confirmation/sourcing-propose-search-executor.ts`)
calls `approveAndRunSourcingProposal`: the
Member's confirmation is the approval of the version the card showed, which the
chat saved unapproved, and the command refuses a version that is no longer the
thread's current one. It reads the chat's brief first and settles the proposal
stale when the brief is not the one the card was drawn from. The executor's clock is the first confirmation time, so a takeover
after a crash hashes the same pool date, and it settles the proposal stale when
the cap, batch size or match count the card showed differs from
`sourcingProposalRunSettings`.
The second caller is a confirmed Find more proposal. The `sourcing_find_more`
executor (`packages/agent-tools/src/confirmation/sourcing-find-more-executor.ts`)
runs `continueExaSourcingSearch`: a completed Exa run that is still
the thread's newest is continued into a child run under the lineage's pinned
pool date. The agent's call also names the version and lock version its card
showed, and a thread that moved on or whose current version was never approved is
refused. The child is a new run id and a new pack. It carries every row of its
parent with the parent's decisions, so once it completes the parent stays
readable, and the chat panel opens it read-only under the same superseded
banner, and its undecided candidates are decided in the
child. A plan with no variant left is refused (`plan_exhausted`) before a card;
the agent then offers a new search for the same brief, which is a new root run
and supersedes nothing.
A takeover can follow a click that crashed after the door had started the
search, and by then the command's prechecks or the door's own checks (a newer
version, an archived thread, a Role Brain no longer approved, a pool date outside
its window, a key older than its 24 hours) would refuse the repeat before the
door's idempotency answer. So the executor first calls
`private.find_requested_sourcing_run`, which reads the `exa_search` run the same
Member requested for the Role and thread under the proposal id from the job run
and run the door wrote. A run found is the outcome, settled `executed` with its
ids, `wasReplayed: true` and no wake, whatever the checks would say now. Only
when none exists does the normal path continue, and a lookup that cannot answer
settles nothing and leaves the proposal held. The lookup runs once more when the command or the door refuses because a search is already in progress (`run_active`): a first click that committed its run after the first lookup is then found and replayed, not settled `failed` beside a paid run.
A confirmed proposal also opens a watch on its run for the chat that confirmed
it. `private.settle_agent_proposed_action` inserts an `agent_job_watches` row in
the settle transaction when the result names a search run of the proposal's Role,
starting from the run's status at that moment. A result that names no such run
opens none and the proposal still settles (see
[data-model.md](data-model.md), "State machines and their doors").
A Crust checklist run records the requested match count, page size, credit cap in
milli-credits and `pool_as_of_date`
(`packages/contracts/src/sourcing-run.ts`). The door inserts a `queued` run, a
job run and an outbox row. A partial unique index,
`sourcing_runs_one_active_search_idx`, allows one active search run per Role
across providers (`crust_search` and `exa_search`), enforced under a Role row
lock across threads.

## Execution

| Function                                | File                                                              | Retries and concurrency              | Notes                                                                                                                                                                                      |
| --------------------------------------- | ----------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `execute-sourcing-run-v1` (single-shot) | `apps/workflows/src/inngest/execute-sourcing-run.ts`              | Retries 0. One per Role.             | One paid search must never run twice. An incomplete result dead-letters.                                                                                                                   |
| `execute-sourcing-scan-v1`              | `apps/workflows/src/inngest/execute-sourcing-scan.ts`             | Crash retries only. One per Role.    | One step per page, Crust or Exa by the claim. A `waiting` pacing gate sleeps until `nextEligibleAt`, within a bounded horizon, then fails with `provider_rate_limited`.                    |
| `import-linkedin-profiles-v1`           | `apps/workflows/src/inngest/import-linkedin-profiles.ts`          | Crash retries only. One per Role.    | One step per URL. A `waiting` pacing gate sleeps, within a bounded horizon, then the import dead-letters with `provider_rate_limited`.                                                     |
| `evaluate-sourcing-run-v1`              | `apps/workflows/src/inngest/evaluate-sourcing-run.ts`             | Bounded retries. 4 steps per Role.   | Judgement batches in waves, one provider attempt per step, three per batch. Short-circuits on auth, credits, refusal or configuration failures.                                            |
| `rescore-sourcing-run-v1`               | `apps/workflows/src/inngest/rescore-sourcing-run.ts`              | Database-only retries. One per Role. | Batches from stored snapshots. One job-level claim token.                                                                                                                                  |
| `redact-filtered-profile-snapshots-v1`  | `apps/workflows/src/inngest/redact-filtered-profile-snapshots.ts` | Cron.                                | Redacts `profile_json` of snapshots only hidden rows reference, 30 days after the newest reference, unless a calibration sample retains it or an autonomous sourcing result references it. |
| `draw-sourcing-label-samples-v1`        | `apps/workflows/src/inngest/draw-sourcing-label-samples.ts`       | Cron. Concurrency 1.                 | Draws up to five rows per kind from each completed run into `app.sourcing_label_samples`. Counts-only telemetry.                                                                           |

Every door above that writes `sourcing_runs.status` fires the trigger
`sourcing_runs_notify_agent_job_watch`, which tells the chats watching the run in
the same transaction: queued, running as searching, evaluating as judging,
completed as done, failed, cancelled as stopped. No door calls the notification
itself, so the claim, scan, evaluation, rescore, stop and dead-letter paths, and
the settlement of a run whose requester is no longer active, share one rule. A
retry that writes the status again changes nothing, and the trigger adds one
indexed lookup per status change.

### Scan page mechanics

`runSourcingScanPage` in `packages/application/src/sourcing-run-scan.ts` handles
one provider page:

1. Claim the page with `claim_sourcing_run_page`.
2. Recompile the pinned spec.
3. Make one Crust person search call.
4. Normalize rows. Invalid rows are quarantined.
5. Ensure company facts within a budget.
6. Evaluate the checklist.
7. Persist in chunks with `persist_sourcing_run_chunk`.
8. Settle the page.

`app.sourcing_run_pages` has one row per `(run, page_ordinal)`. Status moves
`claimed`, `dispatched`, then `persisted`, `failed` or `ambiguous`. The row holds
cursors, credits, counts and per-requirement pass counts.

- The claim refuses a page for authority before it issues one. An inactive Role
  or Company answers `role_inactive`, then a run whose `requested_by_member_id`
  is no longer an `active` Member answers `requester_inactive`, for either
  provider. Each settles the run and its job `failed` with that code in the same
  call, so the next claim answers `already_settled` and no page exists to pay for.
  The Member is read without a lock, so a revocation that commits while a page
  is in flight stops the run at the next claim. Neither refusal charges or marks
  a page a crash left `dispatched`, unlike the re-claim path below.
  `requester_inactive` is not a code `fail_sourcing_run` accepts, and
  `execute-sourcing-scan-v1` ends on it like any other settled claim.
- Each paid page is fenced with `claim_provider_effect` and
  `complete_provider_effect`, key `v1|sourcing_scan_page|<page id>`. A page found
  still `dispatched` after a crash becomes `ambiguous`. The run then fails with
  `sourcing_search_outcome_unknown`, and the page is never reissued.
- The scan stops with `target_reached`, `pool_exhausted`, `credit_cap`,
  `page_cap` or `failed`. The `target_reached` check counts the run's
  provisional matches, rows awaiting judgement included, so it only pauses the
  scan. Only judged matches confirm it. See Scoring and judgement.
- The page cap is defined in SQL by the newest scan page cap migration and
  mirrored by `sourcingScanPageCap` in
  `packages/application/src/sourcing-company-facts.ts`. The worker loop stops a
  few pages beyond it as a backstop.
- The credit cap is checked in `claim_sourcing_run_page`. It stops with
  `credit_cap` when people spend, company spend and the price of unreported pages
  would exceed the cap. The claim returns `remainingCreditMilli`, which the worker
  passes to `ensureCompanyFacts` as its budget after subtracting the page's search
  cost. History fetches keep a reserve for the pages still left.
- Cross-page duplicates are skipped by `persist_sourcing_run_chunk`.
- Normalization is `sourcing-run-normalizer.ts` in
  `packages/application/src/`. It builds `profileJson` field by field, so contact
  data cannot pass through.
- A schema 4 employment entry may carry `employerDomain`, the Crust
  `company_website` reduced to a bare hostname. The rule is
  `normalizeCompanyWebsiteDomain` in
  `packages/domain/src/company-website-domain.ts`. An unusable website is stored
  as null and never quarantines the row. The model projection in
  `packages/application/src/sourcing-profile-projection.ts` does not read it.

### Exa scan pages

A run whose `source` is `exa_search` pins a version-2 spec with a
`query_plan_json`: an ordered list of query variants, each a query string and a
result count (1 to 100). `claim_sourcing_run_page_v2` returns the page's
variant, its index and the run's remaining dollar headroom
(`remainingCostMicroUsd`); a Crust claim carries `variant: null`.
`runSourcingScanPage` routes a claim with a variant to `runExaSourcingScanPage`
in `packages/application/src/sourcing-run-scan-exa.ts`. A worker without Exa
ports fails the page `configuration_unavailable`.

1. Record the `searching` system turn (ordinal 1 only). Parse the version-2
   spec. A spec that does not parse, or a query variant whose text mentions
   age or gender, fails the page `sourcing_run_spec_invalid` before any call.
   Age and gender requirements stay in the spec and are checked in code against
   the stored profile, never sent to the provider.
2. Admit the call through the global Exa pacing gate (`admitExaRequest`). A `waiting` answer leaves the page claimed and the step
   sleeps; the page is not settled.
3. Mark the page `dispatched`, then make one Exa people search for the variant.
   The request asks for each result's markdown text (`contents.text`, at most
   12,000 characters), the only content option the port sends. An ambiguous
   outcome or a throw settles the page `ambiguous`; a 429 records the cooldown
   and settles it `failed` with `provider_rate_limited`, which fails the run.
4. `normalizeExaSearchRows` builds a schema 5 profile field by field. Its
   optional `profileText` is the result's About and Experience sections only,
   scrubbed before storage by `packages/application/src/sourcing-profile-text.ts`
   (links with a scheme or `www.`, and schemeless links to a short list of
   personal hosts, dropped; lowercase or numbered @handles, email addresses and
   phone numbers dropped, dates and round figures kept; the person's
   names replaced by "this person" in any Unicode form, with diacritics folded
   and hyphenated or apostrophe names split; every sentence or line stating an
   age, saying when someone graduated or using a word from a bounded gendered
   list dropped whole; remaining pronouns made neutral; control and invisible
   characters removed) and capped at 4,000 characters at a whitespace boundary.
   What a word list cannot see still passes; the file header and the test named
   for the known residual say what. A result with no text, or text with
   neither section, has no `profileText` and is never quarantined for it. The
   judge is the only reader: card decoders pick their own fields, the training
   export overlay is an allow-list, `private.triage_submission_profile_text`
   drops the key, and redaction replaces the whole document. A row
   whose LinkedIn URL `normalizeSuppressionLinkedInUrl` rejects, a duplicate, a
   row whose employment array is too long to store whole, or an unreadable row
   is quarantined, and only a per-reason count is kept. Every string kept
   loses control characters (NUL included) and any half of a surrogate pair,
   and a cut at a length limit never splits a pair, so no stored string can
   fail the `::jsonb` cast that persists the chunk.
5. Company facts, one Exa company lookup per employer id, within a dollar
   budget (remaining headroom less this search and a reserve for the variants
   still to run). Up to ten lookups are in flight at once, the gate's own
   request rate. Each is still admitted through `private.admit_exa_request`.
   Within one page pass admission is one request at a time; passes of other
   pages admit independently, and the gate keeps the global rate. A lookup
   holds its worst-case price against the budget from before its admission
   until its reported cost replaces it. A stop (deadline, refusal, budget,
   failure) admits and sends nothing further and lets the lookups already
   dispatched finish and be recorded. When the spec has a judgement
   requirement or a judgement preference, a second pass after the code stage
   looks up the current employer of each person the code stage left standing
   whose description has not been looked up in the last thirty days
   (`description_observed_at` null or older, a no-match answer counting as
   looked up), so the judge can read its description. It reserves under the
   `description` kind, spends from the same budget, trims to what the budget
   covers before reserving anything, and a hidden row triggers no lookup. An
   employer the page itself looked up in the code stage is not looked up
   again. The pass shares one provider with the code
   stage, so a refusal there ends it. Any failure of the pass (cache read,
   reservation, write or lookup) leaves those employers without a description:
   the page still persists, the lookups actually made are still settled in its
   cost, and one content-free warning (a closed code, the job id and a count) is
   logged. A refused, failed or ambiguous lookup, a 429 included, ends
   the page's lookups: the employers not yet read stay unverified, a later page
   tries them again, and the page still settles `persisted`. Only the people
   search fails the run on a 429.
6. Evaluate with `provider: "exa"` and persist in chunks with
   `persist_sourcing_run_chunk`, which drops a suppressed person before anything
   is stored and returns only the count: a suppressed row leaves no row,
   snapshot or quarantine.
7. Settle `persisted` with the dollar cost. The last variant exhausts the plan
   (`cursor_out` null). Earlier variants advance to the next index, including
   variants that find no new people.

For Exa, `cursor_in` and `cursor_out` hold variant indexes, not provider
cursors. For `target_reached`, the scan counts matches pending or skipped in
the pack plus provisional matches awaiting judgement. Repeat results with an
existing Candidacy in another run contribute to ranking totals but do not fill
the pack target. The scan also stops with `pool_exhausted` after the final
variant, `credit_cap` when the next variant's projected price would exceed the
dollar cap, or `page_cap` past the run's variant cap. The `reading_profiles` system turn follows each page with the scanned
count, `failed` precedes a failing settle, and a stop on a run with no
judgement records `done`.

Exa pages carry `costMicroUsd` in `app.sourcing_run_pages`
(search plus company lookups) and are never reissued after `ambiguous`, as for
Crust. A dispatched page that ends without a settlement is charged once through
`private.charge_lost_exa_scan_page`: the re-claim in `claim_sourcing_run_page_v2`,
a settlement whose lease ran out (the cost the worker reports, else the
variant's projected price) and `private.dead_letter_sourcing_scan` all call it,
and a page that already carries a cost is left alone. A stopped run's page is
recorded by the late report instead. The price of an ambiguous page is read from
the page's own variant index, so a continuation prices the variant it issued.

## Company facts

Tables `app.company_facts` (key `provider_company_id`),
`app.company_headcount_history` and `app.company_funding_rounds`. Logic is in
`packages/application/src/sourcing-company-facts.ts` and
`sourcing-company-facts-selection.ts`. The repository is
`packages/database/src/company-facts-repository.ts`.

- A snapshot comes from Crust company search by id and goes stale after a
  window. History comes from company enrich and only when a tenure stint needs
  it. History is append-only.
- Snapshots are fetched only for rows whose outcome could still change, and only
  for employers the definition's quantifiers read.
- Write doors are worker only and fenced by the scan or chat job's claim token.
  Per-page company spend is recorded by `record_company_credits_used`.
- Company search also retains the nullable HTTPS `basic_info.logo_permalink` in
  `company_facts.logo_url`, keyed by the exact provider company id. Missing logos
  do not trigger a fetch. Slack cards reuse this cache; it is separate from the
  hiring Company's Brain.
  Exa retains the public HTTPS image from the result containing the exact
  matching company entity. This display-only image stays out of model input;
  an absent or invalid image remains null.
- A rescore reads the cache and never fetches.
- Snapshots are keyed by `(provider, provider_company_id)` and the id is text, so
  an Exa entity id and a Crust numeric id never collide. An Exa snapshot comes
  from one Exa company lookup per id, is priced per lookup, and has
  no history phase. It also caches the entity's `description` (bounded to 1,000
  characters, control characters removed) and `description_observed_at`, when a
  description lookup last answered. A snapshot cached before the columns existed
  has neither and is looked up once for its description, inside the page budget.
  A lookup that finds no entity for a company whose facts are fresh records only
  `description_observed_at` and leaves the facts a code rule reads; for any other
  company it caches the miss whole. A lookup that returns no matching entity stores a name-only
  snapshot of nulls; it is cached like any snapshot but reads as `unverified`.
  An Exa null acquisition or IPO field is unknown, never a pass, because Exa
  does not report absence.
- `CompanyFactsView.provider` lets the evaluator read a snapshot under the rules
  of the provider that wrote it. Evidence schema 7 records `provider` and
  `profileSchemaVersion`; evaluator version 4 reads both Crust profiles (schemas
  3 and 4) and Exa profiles (schema 5). A version 1 spec still evaluates over
  either.
- The market tables `app.market_companies`, `app.market_refresh_runs` and
  `app.market_refresh_spend_reservations` are separate. They neither read nor are read by
  these three tables, because a miss here overwrites a row with nulls. See
  [market-signals.md](market-signals.md).

## Scoring and judgement

- Code first. `evaluateSourcingChecklist` handles requirements and bands.
  `sourcing-signal-scorer.ts` produces `match_score` and `match_rank`. Both are
  pure and take an injected as-of date.
- AI on survivors only. Survivors are stored with
  `eligibility = 'awaiting_judgement'`, code evidence and no Candidacy. The run
  moves to `evaluating`. Per batch the steps are begin, call the judge, validate
  (`packages/application/src/sourcing-judgement-validation.ts`), resolve
  (`sourcing-checklist-judgement.ts`) and settle.
- `settle_sourcing_judgement_batch` admits a survivor through
  `private.admit_checklist_survivor`, which rechecks duplicate status and
  suppression before opening a Candidacy. An Exa repeat that survives the code
  stage is judged against the current run when it has judgement requirements.
  The repeat does not count toward the fresh match target. Matches and near misses
  keep their completed evidence on the repeat result and keep their earlier
  Candidacy for review. A hidden repeat and any older repeat without required
  judgement are excluded from the pack history tabs.
- Judge adapter:
  `packages/integrations/src/sourcing-judgement/openai-sourcing-profile-judge.ts`.
  It uses no tools, `store: false`, a strict schema and no SDK retries. Verdicts
  are `met`, `partly`, `not` and `not_enough_evidence`
  (`packages/contracts/src/sourcing-profile-judgement.ts`). Profiles are
  referenced by opaque refs and stripped of identity. A requirement verdict needs
  evidence, otherwise it is `not_enough_evidence`. A judged requirement the
  profile cannot decide never hides a person: `resolveSourcingChecklistJudgement`
  bands over the other requirements, and a person who would match is a near miss
  while any judged requirement is unconfirmed. A judged `not` or a failed code
  rule still hides. `private.rank_checklist_run_results` orders near misses by
  how few requirements are unverified, then by score times closeness.
- A judged Hidden person keeps the judge's verdicts. The hidden branch of
  `private.settle_sourcing_judgement_batch` stores
  `sourcing_run_results.hidden_judgement_evidence_json`: for each requirement the
  judge assessed, its id, code status, verdict and explanation, built by
  `private.sourcing_hidden_judgement_evidence`. A row hidden by the code rules
  alone, and every row that is not hidden, keeps it null, and a check allows it
  only when `band` is `hidden`. When `private.redact_expired_filtered_profile_snapshots`
  blanks a snapshot it also nulls the explanations of that snapshot's rows and
  keeps the verdict words. `private.load_sourcing_run_hidden_verdicts` is the web's
  read, per run and Role, by result id: person id, requirement label, status,
  verdict and explanation, never profile text. The chat's `sourcing_explain_run`
  sums it into counts per requirement through `loadSourcingHiddenVerdictSummary`
  and names no person.
- The judge's input is `toJudgeProfile` (`sourcing-profile-projection.ts`):
  `toModelPreviewSample` plus the stored `profileText` and the cached
  description of the person's current employer, each null when absent. Both are
  untrusted text under `untrustedRequest`; the prompt reads them as evidence.
  `runSourcingJudgementBatch` joins the description from `loadCompanyFacts`, and
  a cache that cannot be read means no description, not a failed batch, and logs
  one content-free warning. A run is pinned to the judge prompt active when its
  evaluation began; the claim carries that pin's template and not its version, so
  the fields are sent, and the batch settles under projection version 2, only
  when the pinned template names both `profileText` and
  `currentEmployerDescription`. An older pin gets the version 1 input it was
  written for. The prompt tells the judge to paraphrase evidence in its
  explanations and reasons, never quoting it or carrying a name, contact detail,
  or age or gender statement; the output schema's length limits are the only
  bound on the output.
- Versions pinned in the lineage. `sourcingJudgeProfileProjectionVersion`
  (`packages/contracts/src/sourcing-profile-judgement.ts`) versions the
  identity-stripped profile the judge sees (`toJudgeProfile`). The worker
  passes it to `settle_sourcing_judgement_batch`, which stores it as
  `projectionVersion` in the settled `ai_runs.output_json`; it is not part of
  the settlement hash. The 11-argument settle signature stays as a wrapper that
  records version 1. The training export accepts only decisions judged under
  version 1, whose input its profile overlay can reproduce. `sourcingChecklistEvaluatorVersion`
  (`packages/contracts/src/sourcing-checklist.ts`) versions
  `evaluateSourcingChecklist`. Evidence v6 carries it as `evaluatorVersion` in
  `sourcing_run_results.code_checklist_evidence_json` and
  `candidate_evaluations.checklist_evidence_json`, and the evaluation constraint
  requires a positive value on a stored v6 row. Older rows read back with a
  null `evaluatorVersion`. A change to either output must bump its constant,
  and `sourcing-profile-projection.test.ts` pins the projection bytes. Version 3
  added the `person_country` rule, which the Known gaps section describes; rows scored under version 2 keep it.
  Version 4 counts `years_of_experience` from professional work: a job whose
  title marks an internship or student work (intern, co-op, student, summer,
  part-time) is left out, and a first counted job begun while studying counts
  from the end of the first degree, a bare graduation year reading as June.
  A job begun at least four years before that degree started is a career of
  its own and still counts (a school-age or gap-year job does not), and a
  profile with no such titles or school dates reads as before.
  `criterion_evaluations.evidence_json` stays `{"schemaVersion":1}`.
- Blend: `sourcing-judgement-blend.ts` combines preference judgements with
  signals using weighted tiers.
- Batching: `begin_sourcing_run_evaluation` cuts the batches in rank order
  through `private.plan_sourcing_judgement_batches` by estimated input length,
  32,000 characters with a 25-row cap. A row counts 600 characters of
  structure, its `profileText` length, and for an Exa profile (schema version 5) a flat 1,000 characters for the employer description the evaluation reads
  for every Exa row. So Crust rows still batch at 25 and Exa rows batch at
  fewer. A row over the budget on its own gets its own batch, and a job's
  batches are cut once: a repeated begin keeps them. The worker runs the
  batches in waves of four. Inngest's concurrency `limit` caps concurrent
  steps, so `evaluate-sourcing-run-v1` allows 4 per Role and 8 overall, enough
  for one wave and for two Roles' waves at once; that is an estimated 64,000
  input tokens in flight at most (eight batches of up to 32,000 characters).
  A retryable failure waits before the next attempt (a sleep step, 30 seconds
  per attempt spent after a rate limit and 5 after any other failure), since
  the judge reports no retry-after hint. Two evaluations of one Role (a
  LinkedIn import beside a search) may interleave steps. A batch claim locks
  the job, run and batch rows, answers `busy` while a lease is live and fences
  the settle on its claim token, a stopped or superseded run answers `stale`
  (`run_active` for a repair), and a settle takes a per-Role transaction
  advisory lock before it admits anyone, so two settles of one Role run in
  turn. Claims, leases, the three-attempt budget and the per-attempt
  idempotency key stay per batch.
- Durable state: `app.sourcing_judgement_batches` (bounded size and attempts,
  claim token and a 200 second lease that outlives the judge's 150 second
  provider timeout, `current_ai_run_id`), `app.strategy_criteria`,
  `app.candidate_evaluations` and `app.criterion_evaluations`. Finalization
  completes only with exact coverage, for checklist and legacy runs alike. An
  exhausted batch leaves its rows `awaiting_judgement`, never admitted on their
  provisional band, and the run fails with `sourcing_scoring_incomplete` and
  valid evidence kept, for a missing-only repair through
  `requestSourcingRunRescoreAction`.
- Only judged matches count toward the requested match count. A scan that
  pauses on `target_reached` while rows await judgement keeps that stop reason
  and moves to `evaluating`. `finalize_sourcing_run_evaluation_unchecked` then
  completes the run as `target_reached` when the judged matches reach the
  requested count. For Exa, only the pack's pending and skipped matches count.
  When they fall short it answers `scan_resumed`: the same
  run returns to `running` with no stop reason, counts recomputed from judged
  bands, and a new `execute-sourcing-scan-v1` job and outbox row. The new job
  starts at page ordinal 1, reads each persisted page as `already_persisted`
  and continues from the stored cursor. The page cap, credit cap and pool
  exhaustion bound every pass. A strategy without judgement requirements has no
  awaiting rows and completes at its first stop.
- Each pause appends the next numbered `evaluate-sourcing-run-v1` job for the
  run, and each resume appends the next numbered scan job under the original
  idempotency key. `sourcing_runs.job_run_id` always names the newest scan job.

## LinkedIn imports

A Member can import named profiles into a Role instead of searching. The request
door `request_linkedin_import` is called by `requestLinkedInImport` in
`packages/application/src/linkedin-import.ts`. It accepts at most
`linkedInImportMaximumRows` canonical URLs (`packages/contracts/src/linkedin-import.ts`)
and refuses a second import while one is in flight for the Role (`import_active`).
It writes one `app.imports` row of type `linkedin_urls`, one `app.import_rows`
row per URL, a job run, a `linkedin_url_import` sourcing run with
`source_import_id` and an outbox row. The run is pinned to the chat's approved
checklist version. It needs no active search and does not block one.

The Member started an import from the old Sourcing tab's composer. That
composer, its actions and the import card are gone with the tab, so the web app
has no way to start an import. The door and the worker below stay
until the follow-up that removes the old chat-turn pipeline. The composer offered
Import when the draft was only LinkedIn profile URLs (`composerImportIntent`,
which used `parseLinkedInImportUrls`), and Import became its primary action and
Send secondary. `importLinkedInProfilesAction` re-read the chat's workspace and
refused a locked chat before the database door, because the door only checks
that the version is a checklist and a Crust-era one passes. It posted no actor,
version or lock.

`runLinkedInImportRow` handles one URL per Inngest step:

- `claim_linkedin_import_row` leases the row and decides before any paid call. A
  person who already holds a Candidacy on the Role settles `already_in_role`. A
  matching Company suppression settles `suppressed`. Neither is fetched, and no
  decision, lock version or state of an existing Candidacy changes.
- The fetch is one Crust person enrich through the provider-effect fence and the
  shared Crust pacing gate, so a retried step never bills a URL twice. The
  profile passes the same normalizer as a search row. A profile that reports a
  different address than the one requested fails `profile_mismatch`.
- The row is evaluated with the pinned checklist, a v1 or v2 spec, and persisted through
  `private.persist_sourcing_run_chunk`, which owns identity, duplicate and
  suppression admission. A Hidden band is floored to Near miss, because the
  Member asked for this person. The evidence is stored as evaluated. A v1 spec
  looks up company facts on Crust as a search does. A v2 spec skips them: its
  company ids are Exa's, and the import run carries no Exa budget, so a
  definition requirement reads `unverified` on an imported profile.
- `settle_linkedin_import_row` records `imported`, `failed` with a closed error
  code, or `ambiguous` when a paid call's outcome is unknown. An ambiguous row is
  never retried automatically.
- The stop claim past the last row calls `complete_linkedin_import`, which
  completes the run with stop reason `import_complete` and re-ranks it. A version
  with judgement criteria goes to `evaluating`, and `evaluate-sourcing-run-v1`
  resolves the rows with the same Hidden floor (`runKind` `checklist_import`).

A row's result is not stored on the row. `load_linkedin_imports` joins
`app.sourcing_run_results.provider_rank` to `app.import_rows.row_number`. Retry
failed in the web app submits only the failed URLs as a new import with a new
idempotency key. Persisted people enter the run's results like a searched run and
are labelled by source. An import never approves, publishes or sends. Approval is
the Member's separate decision.

An import writes no status system turn: `record_sourcing_system_turn` accepts
only scan and evaluation jobs of a search source. The page reads the viewed
chat's ten newest imports through `private.load_linkedin_imports_v2`, which
scopes to the chat before it applies the limit, so another chat's imports never
displace them, and returns each run's `failureCode`. The Role-wide
`load_linkedin_imports` is kept for older builds. The transcript places each
import by its request time (`interleaveSourcingImports`) as an `ImportEntry`
with a progress or summary line, the imported people as `candidate_cards` headed
"imported profiles", and a list of every URL that was not imported with its
reason in words. The newest import's cards are read with the page. An older
import's cards are read when the Member opens its group, through the cards
route, as an earlier search's are. The cards hang on no turn, so a decision
stores decision context version 2, the page the card sat on. The run is also
removed from the chat's earlier searches so its people are drawn once. An import
whose judging ran out fails the run with `sourcing_scoring_incomplete`. Its
people are still readable as cards, and the entry offers the same scoring repair
a search does.

A run's `source` and requester name are not keys of the existing results, review
and unfinished-run reads, whose key sets an older web build checks exactly. The
web-only door `private.load_sourcing_run_sources` returns them for up to 50 runs
of one Role, and `readSourcingRunSources` in `packages/database/src` merges them
into the run summaries. The ledger floor is therefore unchanged, and only the
head and the two runtime minimums move with this feature.

## Continuation and rescore

- "Find more" (`continueExaSourcingSearch`) creates a `continuation` child
  run from the stored provider cursor. It is available for an Exa run that is
  completed, on the approved current version, whose
  cursor is `more_available` and still names a variant of the plan. A dollar cap
  the run stopped at does not decide it, because a continuation is a new run with
  a cap of its own. The command names the run it continues and refuses unless that
  is still the newest run and completed.
- For `exa_search`, the 17-argument `request_sourcing_run_unchecked` continues
  from the newest non-cancelled Exa run of the Role when it is `completed`, on
  the same version, and stopped as `more_available` or `provider_exhausted`. The
  child's first variant is the parent's `cursor_out`, and its variant cap is the
  least of the requested cap and the variants left in the plan.
  `plan_exhausted` means the plan has no variant left; `plan_missing` means the
  version has no plan; `continuation_unavailable` is the generic refusal. Lineage
  columns carry over as for Crust.
- A tuning save creates a `rescore` child run through
  `request_sourcing_checklist_rescore`. `rescore-sourcing-run-v1` re-evaluates
  from stored snapshots and cached facts at zero provider cost.
- Lineage columns on `sourcing_runs`: `parent_run_id`, `lineage_kind`,
  `lineage_root_run_id`, `pool_as_of_date`, carried-row columns. The newest run
  carries every parent row forward, including decisions. Decisions on a
  superseded run are refused with `run_superseded`.
- Candidates found by another thread appear as `eligibility = 'duplicate'` with
  `exclusion_reason = 'existing_candidacy'`. A Candidacy that only stopped
  searches refer to is the exception: `private.admit_checklist_survivor` takes it
  over (`private.candidacy_held_only_by_stopped_searches`) when it is still
  `surfaced` and no `review_actions` row names it, so the next search's row is
  `eligible` and `pending` on that same Candidacy. A person suppressed since is
  `suppressed`, not taken over. A person a kept search also found, one past
  `surfaced` and one no search refers to stay duplicates. A duplicate's "also in" facet skips stopped runs when it names the
  run that opened the Candidacy.
- The Sourcing results page leaves out a duplicate whose Candidacy had already
  left `surfaced` when the row was written. A duplicate decided at or after
  that stays listed with its decision. Candidate Packs read two additional
  filters of that door. `previously_seen` reads surfaced duplicates, and
  `decided` reads decisions on the pack's own rows and duplicate rows whose
  Candidacy has left `surfaced`, even when the decision predates the repeat.
- A duplicate holds no Candidacy, so it is decided on another row.
  `private.load_sourcing_duplicate_decision_rows`, through
  `packages/application/src/sourcing-duplicate-decision-rows.ts`, names that
  row for each duplicate of a run: while the Candidacy is `surfaced`, its
  `eligible` `pending` or `skipped` row on a kept, unsuperseded run of the Role;
  once decided, the row the latest decision was stored on. The door is web-only,
  has the facets door's scope checks and writes nothing. The web reads that
  row's facets from its own run and sends Approve and Reject there, so every
  fence is that run's.

## Stopping a run

A Member can stop a search that is queued, running or evaluating, to save the
provider credits the rest of it would spend. A stopped search is as if it was
never started: it is never the Role's newest run, adds no review candidates and
spends nothing more once the step in flight ends.

- Request: the tab's `stopSourcingRunAction` (removed with the tab) posted the
  Role and the run. `stopSourcingRun` in `packages/application/src/sourcing-run.ts` calls
  `private.stop_sourcing_run`, a web-only door that checks the active Member
  pair, an active Company, a Role that is not archived (`role_locked`) and a
  search run (`crust_search` or `exa_search`) of that Role.
- Effect: the door locks the Role row `for share`, then the run's job, the
  evaluation jobs and the run, the order the scan and judgement doors take. It sets the run and
  its live jobs to `cancelled`, clears the job's claim token and lease, fails a
  `claimed` page and releases its provider effect, and marks a `dispatched` page
  `ambiguous` with the effect `ambiguous`, so a page whose call may have been
  made is never issued again. A judgement batch a worker holds goes back to
  `pending` and its AI run is cancelled. Credits and counts already recorded stay
  on the run. The audit event is `sourcing.run_stopped`, with identifiers only.
- Outcomes: `stopped`, `already_stopped` (idempotent), `already_finished` (the
  run completed or failed first, so it is left alone), `not_stoppable`, `not_found`
  and the scope refusals. Stop and the request door serialize on the Role lock. A
  scan or judgement completion racing a stop resolves to one terminal state,
  because both lock the job first. The evaluation finalizer's scan-resume path and
  the request door lock in other orders, so a stop racing one of them can
  deadlock; PostgreSQL aborts one side with `40P01` and the Member sees the
  retryable unavailable message.
- Not stoppable: a rescore, which spends no credit, and a single-shot search once
  its runner has claimed the job, because its one provider call has no step to
  stop at.
- Worker: every worker door fences on the claim token or on the job and run
  status. After a stop the page claim answers `already_settled`, and the
  dispatch, persist, settle and completion doors answer `stale`, so
  `runSourcingScanPage` ends `busy` and the scan function returns without
  another provider call. The company-facts admission and
  `begin_sourcing_judgement_batch` refuse, and `finalize_sourcing_run_evaluation`
  and `begin_sourcing_run_evaluation` answer `already_settled`. A provider call
  already in flight is not interrupted and its rows are dropped, but the provider
  charged for it: `settle_sourcing_run_page` and `record_company_credits_used`
  still answer `stale` or `false`, and hand the reported credits to
  `private.record_stopped_scan_page_spend`, which adds them once to the page the
  stop left `ambiguous` and to the stopped run. `runSourcingScanPage` offers that
  settlement after a stale persist for this reason. No status, claim, cursor or
  result changes.
- Reads: `private.load_sourcing_workspace`, `private.load_sourcing_status` and
  `private.request_sourcing_run_unchecked` skip a cancelled run, so the previous
  run is current again, Run again and Find more stay available on it, and a
  continuation never takes a stopped run as its parent. A run named by id still
  reads as `cancelled`.
- Candidacies: a stopped run keeps the Candidacies it opened. The Candidates tab and
  its slide-over leave them out, and [Continuation and rescore](#continuation-and-rescore)
  covers how the next search takes them over.
- The action, `stopSourcingRunAction`, was removed with the tab. It applied only
  to the run its thread owned, not to a rescore or a running single-shot search,
  and took no confirmation. No screen called it, and none does now.

## Candidate review and the Ready pool

Review cards show the stored estimate of current annual compensation and its
component confidence. A confirmed search pins its Role Brain default or an
explicit search override. Above-budget grouping is applied before result paging
and counts, and the chat panel offers a reversible Above budget tab. It preserves
below-band, overlapping and uncertain candidates, and every decision stays a
Member action. See [compensation.md](compensation.md).

- Candidates are reviewed from the cards of the Sourcing chat (see
  [sourcing.md](sourcing.md)). The route
  `apps/web/src/app/(workspace)/roles/[roleId]/review/page.tsx` only redirects.
  Skip and the review queue reads were retired by
  `supabase/migrations/20261010000000_retire_candidate_review_skip.sql`. Stored
  `skipped` rows can still be decided. No door refuses a decision because the
  chat is locked: a Crust-era chat is read-only for messages only, so its cards
  still accept Approve and Reject.
- Facets come from `private.load_sourcing_run_review_facets` through
  `packages/application/src/sourcing-review-facets.ts`. Dispositions are
  `pending`, `approved`, `rejected`, `skipped`, `not_reviewable`.
- A card's photo and location, and on request its saved profile, come from
  `private.load_sourcing_card_profiles` through
  `packages/application/src/sourcing-card-profiles.ts`: a web-only door with the
  facets door's scope checks that reads only the named results' snapshots.
- Approve and reject are in `packages/application/src/candidate-review.ts` and
  `packages/database/src/candidate-review-repository.ts`. Commands carry fence
  operands: run, result, Candidacy, snapshot, strategy version, expected lock
  version, expected disposition, idempotency key and correlation id. Both need a
  reason and write a feedback event: `cpl_rejection` for a reject, `cpl_approval`
  for an approve. The doors link it from `review_actions.feedback_event_id`.
- An approval reason is one to three tags and an optional note, which the tag
  `other` makes mandatory. The tags come from the approval catalogue in
  `packages/domain/src/candidate-review-reason.ts`, version 2, and are stored in
  pick order. The feedback event's `structured_feedback_json` is
  `{schemaVersion: 2, sourceKind: "approval", sourceCatalogVersion, tags,
sourceText, note}`, its `reason_code` is the first tag and its `reason_text` is
  the note. The catalogue is written in the domain package and as SQL literals in
  `private.approve_reviewed_candidate_unchecked`, `private.reject_reviewed_candidate`
  and `private.load_sourcing_run_review_facets`;
  `scripts/database/candidate-review-reason-catalogue.test.ts` fails when they
  differ. The approve door refuses a missing reason with `reason_required`, an
  unknown, repeated or more than three tags with `reason_invalid` and a note over
  2,000 characters with `reason_too_long`. The rejection standards keep catalogue
  version 1 on the reject door and the facets door.
- A rejection reason is any number of distinct picks and an optional note. A pick
  is a review standard from catalogue version 1 or an anti-pattern of the current
  approved Role Brain, in any mix, and the picks are stored in pick order. There
  is no fixed count: each option can be picked once, so the list is bounded by
  the five standards and the Role Brain's anti-patterns. With no pick, non-blank
  text is a custom reason. The 16-argument `private.reject_reviewed_candidate`
  takes the picks as `p_reasons`, a jsonb array of `{kind, code, catalogVersion,
itemId, versionId}`, and the note or custom text as `p_reason_text`. It
  refuses a malformed list with `invalid_request`, a repeated or unknown pick or
  a list longer than the options there are with `reason_invalid`, an item that is
  not an anti-pattern of the current version with `reason_stale`, no pick and no
  text with `reason_required`, and text over 2,000 characters with
  `reason_too_long`. The domain rules are `validateCandidateReviewRejectionReasons`
  in `packages/domain/src/candidate-review-reason.ts`. The feedback event's
  `structured_feedback_json` is schemaVersion 2: the version 1 keys
  (`sourceKind`, `sourceCode`, `sourceCatalogVersion`, `sourceItemId`,
  `sourceVersionId`, `sourceStableKey`, `sourceText`, `note`) describe the first
  pick, `sourceText` is every label joined by `; ` in pick order, and `reasons`
  lists each pick with its stable key and text, empty for a custom reason. Its
  `reason_code` is the first pick's code, so the facets read and every reader of
  the top-level keys keep working, and `feedback_events_cpl_rejection_v2_shape_check`
  pins the shape of a version 2 row. The 20-, 19- and 18-argument signatures
  remain as wrappers over the new door for web builds from before it. Up to one
  reason the idempotency request is the one the single-reason signature hashes,
  so a retry through either replays; two or more bind the ordered list. The agent
  still proposes exactly one standard reason.
- The decision components open one decision dialog for each of approve and reject
  (`apps/web/src/features/roles/components/candidate-review/candidate-decision-dialog.tsx`).
  The approve dialog preselects nothing, keeps Approve disabled until a tag is
  picked, and confirms with Enter. The reject dialog offers the standards and the
  current Role Brain anti-patterns as toggle buttons and an optional note, saves
  with Save or Enter rather than on a pick, and carries the picks as one JSON form
  field, `rejectionReasons`, parsed by
  `apps/web/src/features/roles/candidate-rejection-reasons.ts`. The facets door
  projects the saved reason for either action, so the decision caption reads an
  approval like a rejection. The results view model shortens a saved reason or
  note over 2,000 characters for display only.
- A Member can change a decided candidate between rejected and approved from the
  pack side panel's decided rows, including a repeat card whose decision was made
  in an earlier run. A switch is a new review action that supersedes the
  stored one (see [data-model.md](data-model.md)). Two web-only doors,
  `private.switch_reviewed_candidate_to_approved` and
  `private.switch_reviewed_candidate_to_rejected`, mirror the decide doors'
  fences, reasons, corrections,
  contact-safety locks, suppression and idempotency scope, but fence to the
  decision the Member saw (`expectedReviewActionId`) and the Candidacy lock
  version instead of a result's disposition. A reject to approve is allowed at any
  time. An approve to reject needs the Candidacy to be `cpl_approved`, and a
  `published` or later one answers `candidate_published`. Both also refuse with
  `run_superseded`, `suppressed`, `role_inactive`, `role_brain_not_approved` and
  `state_conflict`. A switch to rejected is a rejection, so it takes the same
  list of reasons and optional note as the reject door (`p_reasons` and
  `p_reason_text`, the 16-argument signature), writes the same schemaVersion 2
  snapshot and refuses with the same reason codes; the single-reason signature
  stays as a wrapper for web builds from before the list. The dialog sends the
  same `rejectionReasons` and `reasonText` fields for a switch as for a fresh
  rejection. The decide doors answer `state_conflict` for a decided row,
  and `already_decided` is only the facets door's `unavailableReason`. They take
  only a version 5 context from the panel (`view: "pack_panel"`,
  `source: "member"`) and refuse an agent proposal's context with
  `invalid_request`. A switch is not a fresh decision for the results page: a
  duplicate hidden because its person was decided before the run found them
  stays hidden after the decision is switched
  (`private.sourcing_duplicate_decided_before_found` ignores superseding rows).
  `private.load_candidate_decision_switches` reports, for a run's decided
  results, the current decision, the lock version and whether it is switchable
  with the reason it is not; the pack panel offers the change only where it is.
  The code is `packages/application/src/candidate-decision-switch.ts`,
  `packages/database/src/candidate-decision-switch-repository.ts` and the pack
  actions in `apps/web/src/features/chat/pack-decision-actions.ts`. The agent
  tools never import the switch exports (`agentToolNeverCapabilities`), and no
  key shortcut switches.
- Each command also carries a decision context. The web action builds it from
  form fields in `apps/web/src/features/roles/candidate-decision-context.ts`,
  whose `contextSchemaVersion` field picks the stored shape. The schema is in
  `packages/contracts/src/candidate-decision-context.ts`. The doors store it in
  `review_actions.decision_context_json` and refuse a malformed one with
  `invalid_request`. Versions 2 and 3 are history: version 2 holds the filters,
  page and row place of the removed Sourcing tab, and version 3 a card of the
  sourcing chat (`view: "chat"`, its turn, place, band and `promptVersionId`).
  Both carry a dwell time the server computes from the client's clock and bounds
  to one day, and both stay valid. Version 3 names a turn by shape only: no
  foreign key checks that it exists. A decision made in the chat's pack side panel is
  version 5: `view: "pack_panel"`, the conversation, the agent turn and the tool
  call whose card opened the panel, the row's 1-based place in the tab's list,
  how many rows the list showed, its band and the strategy version, with
  `source: "member"`. A decision the Member confirms from a batch the agent
  proposed is also version 5, with `view: "agent_batch"`, `source: "agent_proposal"` and the proposal id,
  written by the `sourcing_propose_decisions` executor through the same doors as a
  fourth writer, one decision at a time under the proposal's audit context, so
  each `candidate_review.*` audit row carries `agent_proposed_action_id`. The
  panel's own actions
  (`apps/web/src/features/chat/pack-decision-actions.ts`) write the panel's version and refuse
  versions 2 and 3, which only the removed Sourcing tab wrote. The
  panel's Skip writes nothing, because no door stores a skip. Version 2 and later
  add `firstReasonCode`, the reason the Member picked first even if they
  unpicked it, and `dialogOpenMs`, how long the decision dialog was open, so a
  later reader can tell a considered label from a quick one. The idempotency request hash includes the context except `dwellMs`
  and `dialogOpenMs`, and includes the approval reason, so a retry replays. The
  18-argument reject remains as a wrapper for web builds from before the context.
  The 12- and 13-argument approve wrappers, the only path that approved without a
  reason, were dropped in `20261013071000`: every approval now links a
  `cpl_approval` event from `review_actions.feedback_event_id`, and a call with
  null reason arguments is refused with `reason_required`. Approve rows written
  before then may still carry a null `feedback_event_id`.
- A Member can disagree with the judge about a checklist requirement's verdict
  chip before deciding. Each disagreement is `{criterionEvaluationId,
humanVerdict, note}` in the judge's own vocabulary (`met`, `partly`, `not`,
  `not_enough_evidence`); the web action takes the list as one JSON form field,
  `criterionCorrections`, validated by
  `packages/contracts/src/criterion-verdict-correction.ts`. The approve door's
  17-argument and the reject door's 16-argument signature (and its 20-argument wrapper) take it as
  `p_criterion_corrections` and write one `app.criterion_verdict_corrections` row
  per entry, in the decision's transaction, so a refused decision stores none.
  Every entry must name a criterion of the evaluation stored for the fenced
  result and strategy version, or the door answers `evidence_conflict`, and must
  differ from the judge's verdict, or `invalid_request`: only a disagreement is
  stored, with the judge's outcome copied beside it. Rows are immutable and
  reference the criterion row, the review action and its Member by composite
  keys. The idempotency request includes the corrections as sent, with none and
  an empty list the same request. `private.load_sourcing_run_review_facets` with
  `p_include_criteria` returns each row's judged criteria and the correction
  stored with its decision, which the chips show as words. The 16-argument
  approve and the 19- and 18-argument reject store none.
- Refusals: `actor_forbidden`, `run_not_finished`, `run_superseded`,
  `evidence_conflict`, `state_conflict`, `suppressed`, `idempotency_conflict`,
  `already_decided`, `role_inactive`, `role_brain_not_approved`, `ineligible`,
  `candidate_changed`.
- The experience list in
  `apps/web/src/features/roles/components/candidate-review/candidate-profile-card.tsx`
  shows each employer's icon. The browser loads it from Google's favicon
  service by `employerDomain`, with no referrer, and nothing stores it. An
  employer with no domain, or whose image fails to load, keeps its initials.
  The Crust normalizer in `packages/application/src/sourcing-run-normalizer.ts`
  and the stored-profile decoder in
  `packages/application/src/candidate-review.ts` both read a link shortener or
  job-board host as unknown through `isEmployerIdentityDomain` in
  `packages/domain/src/company-website-domain.ts`. The v4 snapshot schema still
  accepts such a host already stored. A v5 entry from Exa carries no domain, so
  it keeps its initials.
- Approval moves the Candidacy `surfaced` to `cpl_approved`. A `cpl_approved`
  Candidacy is in the Ready pool. The publish gate in
  [outreach-and-sending.md](outreach-and-sending.md) moves it to `published`.
- A person in the Ready pool whose stored profile is stale is looked up again
  once, by `refresh-person-profile-v1`. The refresh stores the answer with the
  statements of `private.persist_sourcing_run_chunk_bound` and adds no
  Candidacy, result or run row. See
  [person-profile-refresh.md](person-profile-refresh.md).

## Calibration samples and retention

Recruiters only label candidates that passed the code filters, so hidden rows
would never reach a label. `draw-sourcing-label-samples-v1` takes an explicit
random sample from every completed run, and redaction honours it.

- The cron calls the worker-only door `private.draw_sourcing_label_samples` on
  completed runs whose `sourcing_runs.label_samples_drawn_at` is null. The door
  locks a bounded batch with `for update skip locked`, inserts the samples,
  stamps the marker in one statement, and creates no Candidacy and no
  `sourcing_run_results` write. A replay finds the marker set and writes nothing.
  A run without samples is stamped too.
- `app.sourcing_label_samples` holds one row per sampled result, keyed
  `(sourcing_run_id, sourcing_run_result_id)`. A composite foreign key to
  `sourcing_run_results` carries role, person, profile snapshot and strategy
  version, so each sample names the exact pinned decision.
- Kinds, up to five per run each: `hidden_random` (band `hidden`),
  `near_miss_random` (eligible `near_miss`) and `match_undecided` (eligible
  `match` still `pending` or `skipped`). A row whose snapshot is already
  redacted is not sampled.
- Order is `md5(run id || ':' || result id)` then result id, so one run and one
  set of rows give one sample. `draw_seed` records the run id.
- `retain_until` is `least(drawn_at + 180 days, labelled_at + 30 days)`. The draw
  sets `drawn_at + 180 days`. The labelling door sets `labelled_at` on an
  unlabelled row and writes nothing else. The trigger
  `private.protect_sourcing_label_sample` refuses deletes, other column changes
  and a second label, and recomputes `retain_until`, which can only shrink.
- `private.redact_expired_filtered_profile_snapshots` skips a snapshot while any
  sample for it has `retain_until` after the clock it was given. Redaction
  resumes after that instant. It also skips a snapshot an
  `autonomous_sourcing_results` row references, with no end: the autonomous
  persist door reads the snapshot `for share`, so a redaction that has not claimed
  it yet skips it. It also skips the current snapshot of a person with an open
  talent pool entry, until the entry closes (see [talent-pool.md](talent-pool.md)).
  Labels (verdicts, no profile text) are kept. An autonomous
  result nobody reviewed is redacted by the second door of the same step; see
  [autonomous-sourcing-review.md](autonomous-sourcing-review.md).

### Labelling a sample

The Calibration card lists up to five samples of a Role and stores a Member's
labels. It closes the chat list column in every chat of the Role: a collapsed
"Calibration (n to label)" row that opens in place from the `lg` breakpoint and
as a sheet below it (`components/calibration/calibration-disclosure.tsx`). The Sourcing tab landing draws the same row in place of that list. The page reads it once for
the Role (`loadSourcingCalibrationData`) inside a Suspense boundary of its own, so
the queue read never holds up the transcript. The labels the Member gives are
held above the list and the drawer (`components/calibration/calibration-labels.tsx`), and count against
the door's own figures only while their sample is still listed. Samples are drawn from every completed
run, so an Exa run's version 5 profiles are listed, decoded by
`decodeCandidateReviewProfile`, and an import run is sampled like a search. Labels teach the judge and never reach the pipeline:
a label creates no Candidacy and no state event, writes no review action and
changes no result's eligibility or disposition.

- `private.load_sourcing_label_queue` is the web-only read. It applies the
  review gates (active Member pair, Role exists with an active Company, Role
  active, Role Brain approved) and returns a counts row plus one row per
  sample. A sample is listed only while its profile snapshot is not redacted and
  no active Company suppression matches its person, so suppression and
  redaction fail closed and count as withheld or expired in the counts row. A
  Role that is not active or whose Role Brain is not approved lists no sample.
- A sample row carries the saved profile and the judgement criteria of its
  strategy version. It never carries the band, the sample kind, the rank, the
  checklist evidence or a judge verdict, and the browser never receives them.
  The order interleaves the sample kinds and breaks ties by a hash of the id.
- `private.label_sourcing_sample` is the web-only write. It re-checks the gates
  and the sample's Role and strategy version, refuses a suppressed person or a
  redacted profile, and replays by idempotency key per sample and Member.
- `app.sourcing_sample_labels` is immutable and holds one row per judgement
  criterion (`strategy_criterion_id`, a verdict in the judge's vocabulary) plus
  one overall row (`strategy_criterion_id` null, `overall_would_approve`, an
  optional `note`) for each Member. The key `(sample_id, strategy_criterion_id,
actor_member_id)` treats null as a value, so a Member labels a sample once and
  several Members label it independently. The submitted criteria must be exactly
  those of the version the sample was judged under.
- The door sets `labelled_at` on the first label of any Member and writes
  nothing else on the sample. `retain_until` follows from the trigger, so the
  30 day rule counts from the first label. The door writes one
  `sourcing.sample_labelled` audit event without the note.

## Cost and caps

- Exa spend is tracked in micro-dollars (`cost_micro_usd`) on `sourcing_runs`
  and `sourcing_run_pages`. The run's dollar cap (`costCapMicroUsd`) is checked
  in `claim_sourcing_run_page_v2`; the claim returns the remaining headroom the
  worker uses as the company lookup budget. The thread's total run cost reaches
  the status read as the viewed run's `costMicroUsd` and `costCapMicroUsd`.
- Crust spend is tracked in milli-credits on `sourcing_chat_turns`,
  `sourcing_runs` (`credits_used_milli`, `company_credits_used_milli`) and
  `sourcing_run_pages`.
- Caps: per-turn tool caps in [sourcing-chat.md](sourcing-chat.md), the page cap,
  the credit cap with an accepted range enforced by the request door, a
  company-facts budget from remaining headroom, and the history reserve.
- One account-wide pacing gate, `app.crust_token_rate_gate`, is shared by chat
  tools, scans and company facts.

## Known gaps

- Location is judged by code only for a country: the `person_country` rule reads
  the profile's free-text `location` through `personLocationCountry`
  (`packages/domain/src/person-location.ts`), which knows US states, Canadian
  provinces and a bounded list of countries. A city, a metro area or "Remote" is
  `unverified`, never a fail, and no rule reads a city or a radius.
- The `stopped` and judged `done` system turns, and a turn for a claim-level
  `ambiguous` outcome, are not recorded. The `done` turn of a run with no
  judgement has no detail count. The `judging` turn is written in SQL by
  `private.begin_sourcing_run_evaluation_unchecked`, not by the worker, because
  an evaluation job holds no job-level claim token.
- A failed run's Candidacies are never taken over by the next search, and the
  Candidates tab keeps listing them. Only the Candidacies a stopped run opened
  are taken over and hidden from `private.load_role_candidates_v3` and
  `private.load_role_candidate_detail_v3` until then.
- `company-facts.ts` in `packages/integrations/src/crust/` is exported and
  composed nowhere in `apps/`.
- Crust sourcing has no execution flag beyond `CRUSTDATA_API_KEY`. Spend control
  relies on database gates and credit caps.
