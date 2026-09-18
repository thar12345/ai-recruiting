# Chat-driven sourcing implementation plan

| Field                    | Value                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Status                   | `Draft`                                                                                                                              |
| Owner                    | Shivam Suri                                                                                                                          |
| Tracking                 | Linear project [Strategy + Sourcing v2](https://linear.app/provena-os/project/strategy-sourcing-v2-f915d21edc6f), PRO-251 to PRO-264 |
| Target                   | N/A                                                                                                                                  |
| Target branch            | `main`                                                                                                                               |
| Verified repository base | `051d42ba54abb024827b618e422e31d1c36de701`                                                                                           |
| Last verified            | 2026-09-18                                                                                                                           |
| Review cadence           | Before each slice starts, and after any rebase onto main.                                                                            |

Most of this plan is not built. It describes a target design; F1's pure spec/catalog/compiler/diff,
F2's stored-strategy read and by-hand chip removal, and F3's chat plumbing behind a canned agent
are the only checked behaviour today, described under **Current evidence**. The real agent, tools
and a run remain target design.

## Outcome

The autonomous Strategy and Sourcing engine was removed in #497 because it had grown too complex
to iterate on. Sourcing is rebuilt so the thinking moves to the Member. Once a Role has an
approved Role Brain and a Company Brain, the Sourcing tab is a chat: the Member describes who
they want, an agent writes the people-search filters and the ranking, the Member keeps refining
by message ("change Ramp to Robinhood"), approves a version, picks 100 to 500 people, and runs
it. The run returns candidates in the table the preview already shows.

The Member's prompt is the source of truth for **filters**. The Role Brain and Company Brain are
context for **ranking**; the agent may suggest a filter from them but never applies one silently.

### Success measures

- A vague prompt — "founding AEs who worked at a high-growth startup and are early in their
  career" — produces visible, editable filters and ranking the Member can approve, with the
  agent's assumptions stated, before anything is run.
- A follow-up message changes only what it asks to change.
- Nothing searches for people at run scale until a Member approves an exact version and presses
  Run. A run is one bounded provider search.
- The Sourcing page issues no background requests while idle, and no AI or provider work runs in
  the web deployable.
- A failed agent turn leaves the strategy exactly as it was.

## Current evidence

| Claim                                                                                                                                                                                                                                                                                                                                     | Evidence or reproduction                                                                                  | Source/path                                                                                                                                                                                                                | Verified at                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| F2 (PRO-252): the Sourcing tab reads a Role's stored strategy, or an honest empty state, and removes one filter chip by hand, appending an immutable `human_edit` version. Chat, approval and running a search remain disabled, honest surfaces on the same route.                                                                        | Read the read/save functions, the application layer and the split components                              | `supabase/migrations/20260917213106_sourcing_workspace_and_strategy_edit.sql`, `packages/application/src/sourcing-workspace.ts`, `apps/web/src/features/roles/components/sourcing/`                                        | this commit 2026-09-17             |
| F3 (PRO-253): sending a chat message writes a durable turn, AI run, job run and outbox row atomically; a worker claims and answers it through a deterministic canned agent that never reads the message text, appending an immutable `prompt_generated` strategy version. Approval and running a search remain disabled, honest surfaces. | Read the request/claim/complete/fail/dead-letter functions, the application layer and `sourcing-chat.tsx` | `supabase/migrations/20260918000000_sourcing_chat_turns.sql`, `packages/application/src/sourcing-chat-turn.ts`, `packages/integrations/src/sourcing-chat/canned.ts`, `apps/workflows/src/inngest/respond-sourcing-chat.ts` | this commit 2026-09-18             |
| The baseline Sourcing Run and Evaluation tables still exist empty with no commands. `sourcing_runs` already checks a 100–500 batch size and allows one active search run per Role. `app.strategies`/`app.strategy_versions` gained their first reader and writer in F2 with no new table or column.                                       | Read step 3 of the removal migration and the F2 migration                                                 | `supabase/migrations/20260917042941_remove_strategy_and_sourcing_lanes.sql`, `supabase/migrations/20260917213106_sourcing_workspace_and_strategy_edit.sql`                                                                 | `051d42ba`, this commit 2026-09-17 |
| The people-search adapter survives: one `POST /person/search` call, `limit` up to 500, opaque `filters`, five closed sorts, no pagination, credits read from the response. Nothing in production calls it.                                                                                                                                | Read the contract; grep for `createCrustProfessionalSearch`                                               | `packages/integrations/src/crust/professional-search-contract.ts`                                                                                                                                                          | `051d42ba` 2026-09-17              |
| The company-search adapter survives and already projects headcount, headcount growth and last funding round and date. No company-identify or autocomplete adapter exists; the autocomplete one is recoverable from history.                                                                                                               | Read the adapter; `git show 29ff025d^1:packages/integrations/src/crust/strategy-autocomplete.ts`          | `packages/integrations/src/crust/company-cohort-search.ts`, `company-facts.ts`                                                                                                                                             | `051d42ba` 2026-09-17              |
| `private.open_candidacy` survives but no production command creates a Person or a Candidacy.                                                                                                                                                                                                                                              | grep callers                                                                                              | `supabase/migrations/20260830215826_activate_candidate_pipeline_transitions.sql`                                                                                                                                           | `051d42ba` 2026-09-17              |
| Campaign copy drafting is the live precedent for asynchronous AI work: one transaction writes the work row, AI run, job run and IDs-only outbox row; a fenced worker calls OpenAI with `store: false`; the card polls every 2 seconds.                                                                                                    | Read the path end to end                                                                                  | `packages/application/src/campaign-copy-draft.ts`, `apps/workflows/src/inngest/draft-campaign-copy.ts`                                                                                                                     | `051d42ba` 2026-09-17              |
| A tool (built-in web search), a strict JSON schema and `max_tool_calls` are already combined in one Responses request. Function tools are not used anywhere yet.                                                                                                                                                                          | Read the adapter                                                                                          | `packages/integrations/src/company-brain/openai-company-brain.ts`                                                                                                                                                          | `051d42ba` 2026-09-17              |
| The generic outbox dispatcher claims every registered event outside the A2 and A3 sets and is woken by the scan event the web app can send after commit.                                                                                                                                                                                  | Read the dispatcher and the wake                                                                          | `apps/workflows/src/inngest/outbox-dispatcher.ts`, `apps/web/src/server/a2-outbox-wake.ts`                                                                                                                                 | `051d42ba` 2026-09-17              |
| Crustdata rate card: people search 3 credits per 100 results, company search 0.03 per result, identify and autocomplete free, a search that returns nothing is not billed.                                                                                                                                                                | Crustdata pricing documentation as synced on 2026-08-03                                                   | N/A — dated vendor evidence                                                                                                                                                                                                | 2026-09-17                         |

### Known gaps and assumptions

- The wire shape of the zero-result `remarks` field is not proven in this repository. Capture a
  sanitized fixture before the adapter exposes it.
- `funding.last_round_type` is returned by company search, but nothing here proves it works as a
  filter. Growth, headcount, industry and fundraise date were proven as filters on 2026-09-12.
- Company semantic search is enabled per account. The design does not depend on it.
- Skills are searchable but are not returned by search, so they cannot feed a code-computed
  ranking signal.
- Turn latency is the main experience risk. Targets are 5–10 seconds for a simple turn and 15–30
  seconds for a vague one; measure in the first chat slice before adding tools.
- Company exclude compiles to `company_name not_in` on the parallel display names the catalog
  filter carries, not to a company-id exclusion: `not_in` on `company_id` was never executed
  against the account, only `in`. A model-selected company exclusion is therefore only as precise
  as the resolved name string, and a person whose employer name varies from the resolved literal
  will not be excluded by id. `packages/contracts/src/sourcing-field-catalog.ts`'s `current_company`
  and `past_company` rows carry this in their `providerPath` comment.

## Scope

### In scope

- The chat turn: prompt, Brains and current strategy in; a new immutable strategy version out.
- Removing a filter by hand, approving a version, and running it for 100 to 500 people.
- Persisting People, snapshots, surfaced Candidacies and ranked run results.
- The candidates table for the latest completed run.
- An evaluation corpus for agent quality.

### Non-goals

- Rebuilding any deleted A4/A5 machinery: the V1–V3 filter DSL, routes, cohorts, pool probes,
  preflight, expansion, feedback review, imports, employer facts, stage-2 profile enrichment.
- Approving results into the Ready pool, the Review queue, and a command that activates a Draft
  Role. These remain follow-ups.
- Paginating a provider search, or excluding previously returned profiles at the provider.
- Streaming responses.

### Constraints

- No new feature flag. The feature is available when `OPENAI_API_KEY` and `CRUSTDATA_API_KEY` are
  configured in the workflows deployable, and otherwise settles as a visible
  `configuration_unavailable` state.
- Events, step names, step results and logs carry identifiers only. Message text, filter text and
  profiles never leave the database and the single worker step that uses them.
- Role Brain approval is re-checked inside every command; the navigation lock alone is not
  enforcement.
- A paid provider call whose outcome is unknown is never retried automatically.
- The agent never infers age. "Young" is restated as early-career and expressed as an experience
  bound, and the reply says so.

## Sources and decisions

| Question                                        | Authority                                                    | Consequence for this plan                                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Does the agent's change wait for confirmation?  | `docs/PRD.md` V1-SRC-21 says changes apply on confirmation.  | Conflict. The owner's direction is apply immediately and gate on approving a version. Recorded under **Open decisions**; the PRD changes in F4. |
| How large is a run and how many provider calls? | `docs/PRD.md` V1-SRC-7                                       | One bounded request whose `limit` is the chosen size, 100 to 500. No auto-paging.                                                               |
| Where does schema change come from?             | ADR 0001, ADR 0006                                           | SQL migrations only; reuse the precreated baseline shells before adding tables.                                                                 |
| How does work reach a worker?                   | ADR 0005, `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`        | Transactional outbox, registered IDs-only events, the existing generic dispatcher.                                                              |
| What must a provider adapter carry?             | `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` adapter contract | Schemas, timeout and rate-limit mapping, fixtures and a fake for each new adapter.                                                              |

## Architecture and contract impact

### How one message becomes filters

```text
Member sends a message
  └─ Server Action → one transaction: turn + AI run + job run + IDs-only outbox row
       └─ after-commit wake → generic dispatcher → respond-sourcing-chat-v1
            ├─ load: field catalog, Role Brain, Company Brain, current spec, recent turns
            ├─ bounded tool loop: resolve · explore values · find companies · web search · preview people
            ├─ strict final output: full new spec + reply + assumptions
            ├─ validate, ground company ids, compile, diff
            └─ complete (fenced by claim token and base version) → new strategy version
  └─ page polls every 2 s while the turn is active → chips, ranking and reply appear
```

**The search spec.** The model never writes provider JSON. It emits a small closed spec through
strict Structured Outputs, and pure code compiles it to the provider filter tree, renders the
chips and computes the diff.

- Filters are `{field, mode, values, companyIds, min, max, radiusKm}`. `field` is a key in a
  checked-in field catalog — data, not code — listing each filterable person field with its value
  type, allowed operators, vocabulary source and display group. Supporting a new kind of filter
  is a catalog row. The compiler is generic over the value types.
- Ranking criteria are one of two kinds, each weighted high, medium or low. A **signal** is
  computed by code from the returned employment and education history: company-set membership,
  title match, promotion velocity, tenure stability, experience fit, school set, job-change
  recency. A **judgement** is a plain-English criterion scored by a model reading each returned
  profile at run time. Judgement criteria are what let the agent rank on anything a recruiter can
  say in a sentence.
- The compiler reuses only verified provider facts from the deleted manifest: the `=>` and `=<`
  operators, enum filters as an OR of equalities, the closed seniority and function
  vocabularies, the `(.)` and `(!)` text operators, and inverted start-date operators for
  tenure. Same-employment correlation compiles to a plain `and` group; `all_of` is never
  emitted, because only the executed `and` semantics were verified.

**The method.** Nothing is written per example prompt. The versioned prompt teaches a method:
split the request into pieces, route each piece, test the result against real data, state
assumptions.

| Piece                   | Examples                                                                                    | Route                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Named thing             | "Ramp", "Stanford", "Bay Area"                                                              | Resolve to the dataset's exact value.                                                                                                     |
| Kind of company         | "high-growth startups", "YC companies", "Sequoia-backed", "our competitors", recent layoffs | Build an explicit, visible company list — dataset search, web search for what the dataset cannot know, Company Brain — then filter by it. |
| Kind of person          | "senior", "early-career", "ICs not managers"                                                | Map to seniority, function, experience and title fields using the dataset's real vocabulary.                                              |
| Expertise               | "payments infrastructure", "LLM training"                                                   | Skills and keyword filters, plus a judgement criterion for depth.                                                                         |
| Career shape or quality | "fast growth", "not job hoppers", "career switchers"                                        | Not filterable. A code signal when one exists, otherwise a judgement criterion. The reply says which.                                     |

**The tools.** General-purpose, capped per turn in code; a simple prompt uses none.

| Tool             | Backed by                                                                | Cost                        | Gives the agent                                                                                   |
| ---------------- | ------------------------------------------------------------------------ | --------------------------- | ------------------------------------------------------------------------------------------------- |
| `resolve`        | Company identify and person/company autocomplete                         | Free                        | Exact dataset values for any named company, school, title, location, skill, industry or investor. |
| `explore_values` | Autocomplete with an empty query, optionally scoped by filters           | Free                        | What the data actually contains, so vocabulary is learned rather than guessed.                    |
| `find_companies` | Company search by attributes, or by description where the account allows | At most 1.5 credits         | Any kind of company as an explicit list.                                                          |
| `web_search`     | The OpenAI built-in tool the Company Brain adapter already uses          | Model cost                  | Facts outside the dataset, turned into names and then resolved.                                   |
| `preview_people` | People search with `limit` 1 to 10                                       | 0.03–0.3 credit, 0 if empty | Match count, the zero-result remark, and a few real profiles so the agent can check its own work. |

The field catalog sits in the cached prompt prefix. The current spec is the agent's memory, so
context stays bounded however long the chat runs: stable prefix, then current spec, then the last
ten turns, then the new message. The model returns the full new spec and code computes what
changed. When two readings of a request would give very different pools the agent may answer
with one question and change nothing; otherwise it acts and lists its assumptions, because
nothing runs until a Member approves.

| Surface                  | Current behavior                         | Intended change                                                                                                                                                                                                        | Compatibility or failure concern                                                                                        |
| ------------------------ | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Product/domain           | Sample-data preview                      | Search spec, field catalog, compiler, diff, display text and signal scorer as pure code                                                                                                                                | Golden tests pin the provider operators and same-employment semantics.                                                  |
| Data/migrations          | Empty baseline shells                    | One new table, `app.sourcing_chat_turns`. Additive score, rank and signal columns on `sourcing_run_results`; credits on `sourcing_runs`. Protected request, claim, complete, fail and load functions. Two prompt rows. | New table needs grants, RLS, pgTAP, backup classification as private content, and the Prisma projection.                |
| API/events/serialization | No sourcing event registered             | Two IDs-only events on the generic lane with the interactive workload                                                                                                                                                  | No new dispatcher lane.                                                                                                 |
| UI/copy/accessibility    | Client-only component on fixtures        | One protected page read; results table in its own Suspense boundary with 50-row keyset pages; optimistic Member bubble; persisted progress label; closed failure states                                                | Polling reuses the visible-tab, capped `router.refresh()` pattern and stops on a terminal state.                        |
| Providers/workflows      | Search adapter unused                    | New company-identify and autocomplete adapters; `remarks` and `total_count_relation` on the search receipt; workers `respond-sourcing-chat-v1` and `execute-sourcing-run-v1`                                           | 180-second lease above a 120-second deadline; no retry on the tool loop; lazy lease expiry rather than a recovery cron. |
| Config/security/privacy  | N/A                                      | No new variable or flag                                                                                                                                                                                                | Brain text, remarks and company names are untrusted input to the model and reach nothing else.                          |
| Operations/observability | `sourcingReadReporter` diagnostics exist | Credits and tool-call counts recorded on the turn and run rows                                                                                                                                                         | No separate credit ledger.                                                                                              |

### Invariants

- A strategy version is immutable. Approval points at one exact version, so any new version
  withdraws approval by arithmetic.
- The model proposes meaning; code owns the provider wire format, the diff and every score blend.
- Every company id in a saved spec came from that turn's tool results or from the base spec.
- One active turn and one active search run per Role.
- A turn completes only against the base version it was claimed for.

### Failure and degraded behavior

- Missing configuration, provider credit exhaustion, refusal, timeout, invalid output and an
  exhausted lease are named states on the turn. The previous strategy stands and the Member can
  resend.
- Removing a filter, approving and running never depend on the agent being available.
- An ambiguous paid search fails the run and is not retried; the Member runs again.
- A judgement batch that exhausts its retries leaves those rows on their code score, marked as
  not fully scored. The run still completes.

## Delivery graph

Fourteen sequential features, each one pull request stacked on the previous one. The order builds
the thinnest end-to-end path first and then improves one stage at a time: after F1, every feature
changes something visible on the Sourcing tab and leaves the app working.

```text
A  chat produces filters        F1 ─► F2 ─► F3 ─► F4 ─► F5
B  a run returns candidates                              └─► F6 ─► F7
C  smart agent, one tool each                                      └─► F8 ─► F9 ─► F10 ─► F11 ─► F12
D  judgement ranking, hardening                                                                   └─► F13 ─► F14
```

| ID  | Outcome                                                                                             | Branch                              | Base branch/PR                    | Base SHA   | Depends on | Owner | Status      | PR  | Tracking |
| --- | --------------------------------------------------------------------------------------------------- | ----------------------------------- | --------------------------------- | ---------- | ---------- | ----- | ----------- | --- | -------- |
| F1  | Search spec, field catalog, compiler and diff: pure code pinned by golden tests                     | `feat/sourcing-search-spec`         | `docs/sourcing-chat-architecture` | `2390e618` | N/A        | TBD   | In progress | N/A | PRO-251  |
| F2  | The tab shows the stored strategy instead of fixtures; removing a chip saves a new version          | `feat/sourcing-tab-stored-strategy` | F1                                | `17d07e54` | F1         | TBD   | In progress | N/A | PRO-252  |
| F3  | Chat plumbing with a fake agent: send, thinking bubble, canned reply and chips, failure states      | `feat/sourcing-chat-plumbing`       | F2                                | `462e1f5f` | F2         | TBD   | In progress | N/A | PRO-253  |
| F4  | Real agent with no tools: prompt, OpenAI adapter, Brains as context, eval corpus started            | TBD                                 | F3                                | TBD        | F3         | TBD   | Planned     | N/A | PRO-254  |
| F5  | Approve an exact version; any later change withdraws approval; Run unlocks                          | TBD                                 | F4                                | TBD        | F4         | TBD   | Planned     | N/A | PRO-255  |
| F6  | Run: one people search, persisted People and surfaced Candidacies, real rows in the table           | TBD                                 | F5                                | TBD        | F5         | TBD   | Planned     | N/A | PRO-256  |
| F7  | Code-signal ranking; trajectory and tenure columns from real job history                            | TBD                                 | F6                                | TBD        | F6         | TBD   | Planned     | N/A | PRO-257  |
| F8  | Tool `resolve`: named things become exact dataset values; the bounded tool loop and grounding check | TBD                                 | F7                                | TBD        | F7         | TBD   | Planned     | N/A | PRO-258  |
| F9  | Tool `preview_people`: match count, zero-result self-repair, sample profiles                        | TBD                                 | F8                                | TBD        | F8         | TBD   | Planned     | N/A | PRO-259  |
| F10 | Tool `explore_values`: the agent learns the dataset's real vocabulary                               | TBD                                 | F9                                | TBD        | F9         | TBD   | Planned     | N/A | PRO-260  |
| F11 | Tool `find_companies`: any kind of company becomes an explicit, editable list                       | TBD                                 | F10                               | TBD        | F10        | TBD   | Planned     | N/A | PRO-261  |
| F12 | Tool `web_search`: facts outside the dataset, always resolved before use                            | TBD                                 | F11                               | TBD        | F11        | TBD   | Planned     | N/A | PRO-262  |
| F13 | Judgement criteria scored in batches and blended into the rank by code                              | TBD                                 | F12                               | TBD        | F12        | TBD   | Planned     | N/A | PRO-263  |
| F14 | Live canary, latency measurement, final documentation pass                                          | TBD                                 | F13                               | TBD        | F13        | TBD   | Planned     | N/A | PRO-264  |

Why this order:

- **A fake agent before the real one (F3 then F4).** Plumbing bugs and prompt bugs are never
  mixed.
- **The run before the tools (F6–F7 before F8–F12).** The whole product works by F7. After that,
  each tool is a quality upgrade judged against real results and the evaluation corpus.
- **One tool per feature.** Each has its own adapter, per-turn caps and evaluation cases, so a
  regression has one suspect.

F4 ships the agent with no tools on purpose: it shows how far a single strict call gets on vague
prompts before tools are added. F4 also changes `docs/PRD.md` V1-SRC-21 and V1-SCR-7. F3 and F6
are the largest features; either may split into backend first, interface second. F1, F8 and F10
are the smallest.

The evaluation corpus is not a feature of its own: it starts in F4 and every later agent feature
adds its cases. A prompt the agent gets wrong becomes a corpus case, and the fix is a catalog row,
a change to the method, or a tool — never a special case.

### Stack rules

- A stacked pull request targets its immediate predecessor, not `main`.
- Every feature has one acceptance sentence, recorded on its ticket, and carries its own
  migration, tests and documentation. No layer-only pull requests.
- Database and worker features run `pnpm check:foundation`; all run `pnpm check`.
- One worktree and one fresh agent per feature.

## Concurrency and conflict map

The features are strictly sequential, so file conflicts are resolved by order. What remains is
shared local and provider state.

| Path or resource                                             | Writers/users               | Conflict or side effect                                         | Coordination rule                                | Owner |
| ------------------------------------------------------------ | --------------------------- | --------------------------------------------------------------- | ------------------------------------------------ | ----- |
| `supabase/migrations`, Prisma projection, runtime floor      | F2, F3, F4, F5, F6, F7, F13 | Revision ordering against other lanes landing on `main`         | Rebase and re-stamp the revision before merge.   | TBD   |
| `packages/contracts/src/outbox-events.ts`                    | F3, F6                      | Registry and union edits by other lanes                         | Rebase.                                          | TBD   |
| `apps/web/src/features/roles/components/sourcing-screen.tsx` | F2 onward                   | One large client component                                      | F2 splits it; later features own separate files. | TBD   |
| `apps/web/messages/en.json`                                  | Most features               | Shared copy file                                                | Rebase; keep keys under `Product.Role.sourcing`. | TBD   |
| Local Supabase, fixed ports, Docker state                    | All                         | `pnpm check:foundation` resets local data                       | Serialize destructive runs across worktrees.     | TBD   |
| Crustdata and OpenAI accounts                                | F9, F11, F14                | Paid calls during fixture capture, filter probes and the canary | Owner-approved, bounded, synthetic inputs only.  | Owner |

## Validation evidence

| Scope      | Command or evidence                                                                               | Result                                                                                                                                                                                                                                                                                                                                                                                     | SHA/date   | Owner |
| ---------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | ----- |
| Narrow     | Package tests for the compiler, scorer and adapters                                               | Planned                                                                                                                                                                                                                                                                                                                                                                                    | N/A        | TBD   |
| Repository | `pnpm check`; `pnpm check:foundation` for database and worker slices                              | F2: `pnpm check` and `pnpm check:foundation` passed locally, including the Database workflow sequence, the recovery drill, `pnpm test:integration` and the pgTAP suite (87 files, 4533 tests). F3: both passed locally, including the pgTAP suite (88 files, 4584 tests) and every package/app unit suite (`apps/web` alone: 125 files, 1941 tests).                                       | 2026-09-18 | TBD   |
| Workflow   | Provider-free integration: persisted turn → dispatcher → worker with injected fakes → reload      | F3: exercised through `pnpm check:foundation`'s `pnpm test:integration` step (`apps/workflows/testkit/verify-sourcing-chat-integration.ts`), covering request → claim → complete, the lazy lease-expiry recovery path, and a failure/dead-letter case; reported as "Local workflow runtime smoke test passed."                                                                             | 2026-09-18 | TBD   |
| Browser    | `pnpm local:setup` then `pnpm test:e2e`: send, edit, approve, run, table; idle page polls nothing | F3: all 221 tests passed locally across the four lanes (197 production, 1 development, 12 publish, 11 sending-release); `sourcing-chat.spec.ts` covers the composer's optimistic bubble and the persisted turn surviving a reload, settling through the poll without a reload, polling stopping on a terminal state, six named failure codes with Resend, and phone/desktop accessibility. | 2026-09-18 | TBD   |
| Remote CI  | `CI` and `Database` workflows                                                                     | Planned                                                                                                                                                                                                                                                                                                                                                                                    | N/A        | TBD   |

## Open decisions

| Decision                                     | Options/tradeoff                                                                                                     | Owner | Needed by | Status/evidence                     |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----- | --------- | ----------------------------------- |
| How ranking is executed                      | Code signals only; model only; or both                                                                               | Owner | F1        | Decided 2026-09-17: both, core.     |
| Apply immediately versus confirm each change | PRD V1-SRC-21 says confirm. Applying immediately is simpler and approval already gates the run.                      | Owner | F4        | Open; plan assumes immediately.     |
| Where results land                           | Surfaced Candidacies now, Ready-pool approval later; or approve from the results table in this plan                  | Owner | F6        | Open; plan assumes surfaced.        |
| Restating "young" as early-career            | The agent never infers age and says how it read the word                                                             | Owner | F4        | Open; plan assumes yes.             |
| Shared dispatcher slot                       | Chat shares the generic dispatcher's single slot with sending and webhook events; a dedicated lane is more machinery | Owner | F14       | Open; measure in F14 before adding. |

## Progress log

| Date       | SHA        | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Next step                                                                     |
| ---------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| 2026-09-17 | `051d42ba` | Plan drafted from a read-only review of the base.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Owner review of open decisions.                                               |
| 2026-09-17 | `f0c3c592` | Delivery split into fourteen sequential features; Linear project and tickets PRO-251 to PRO-264 created.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Owner review of open decisions; start F1.                                     |
| 2026-09-17 | `2390e618` | F1 implemented on `feat/sourcing-search-spec`: the field catalog, search spec, compiler, chip descriptors and diff landed as pure code with golden tests, including a parse-through check against the real Crust adapter's request schema. Nothing calls this code yet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Open F1's PR against `docs/sourcing-chat-architecture`; start F2.             |
| 2026-09-17 | `17d07e54` | F2 implemented on `feat/sourcing-tab-stored-strategy`: `private.load_sourcing_workspace` and `private.save_sourcing_strategy_edit` (no new table or column), `packages/application/src/sourcing-workspace.ts`, `packages/database/src/sourcing-workspace-repository.ts`, and the web slice (loader, view model, Server Action, and the split `features/roles/components/sourcing/*`) replace the fixture-backed preview. Chat, approval and running a search render as honest, disabled surfaces. `pnpm check`, `pnpm check:foundation` and all four `pnpm test:e2e` lanes pass locally; running the pgTAP suite surfaced and fixed a fixture that left the edited Role's Brain unapproved, and the browser suite surfaced and fixed the fixture's missing migrator role and a duplicated empty-state sentence.                                                                                                                                                                            | Open F2's PR against `feat/sourcing-search-spec`; start F3.                   |
| 2026-09-18 | `55c492cd` | F3 (PRO-253) implemented on `feat/sourcing-chat-plumbing`: `app.sourcing_chat_turns`, the five protected request/claim/complete/fail/dead-letter functions, the `provena/sourcing-chat.turn.requested.v1` outbox event, the application port and use cases, `respond-sourcing-chat-v1` with a deterministic canned agent, and the web composer (`sendSourcingMessageAction`, `sourcing-chat.tsx`). `pnpm check` and `pnpm check:foundation` pass locally, including the pgTAP suite (88 files, 4584 tests) and the provider-free workflow integration module. `pnpm test:e2e` passes all 221 cases across the four lanes. The one case that first read red -- the composer's message surviving a reload -- was the test reloading while its own Server Action was still in flight, so the reload's render read the database before the turn committed; the case now waits for the action's response before reloading, and the composer keeps only `useOptimistic` for the Member's bubble. | Open F3's PR against `feat/sourcing-tab-stored-strategy`; start F4 (PRO-254). |
