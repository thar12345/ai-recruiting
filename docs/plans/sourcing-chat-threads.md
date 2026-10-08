# Sourcing chat threads implementation plan

| Field                    | Value                                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Status                   | `Draft`                                                                                                          |
| Owner                    | Shivam (product); implementer TBD per ticket                                                                     |
| Tracking                 | T1 PRO-326, T2 PRO-327                                                                                           |
| Target                   | Sourcing tab, next release after `20261007000000`                                                                |
| Target branch            | `main`                                                                                                           |
| Verified repository base | `b4df761732c362d92a14c71c399e1399243e05b8`                                                                       |
| Last verified            | `2026-10-08`                                                                                                     |
| Review cadence           | Re-verify after T1 merges and before T2 branches; the plan is `Done` when T2 (tabs and the overlap badge) merges |

Local `main` at the verified base is 43 commits behind `origin/main`; every one of
those commits is release, backup or CI work (`git diff --stat main origin/main`
over `supabase/migrations`, `packages/*/src`, `apps/web/src/features`,
`apps/workflows/src/inngest` and `apps/web/messages` is empty), so the sourcing
claims below hold on `origin/main` too. Each slice still records its own base SHA.

## Outcome

A Member can open several chats with the sourcing agent on one Role, each with its
own strategy versions and its own runs, and move between them to compare
strategies and the people they find. Today a Role has exactly one chat, one
strategy and one results list; starting over means losing the thread of the old
conversation. After this plan the Sourcing tab carries browser-like tabs: one per
chat, "New chat" to start another, inline rename, close-as-archive with restore.
The Role's Ready pool, Candidacies, suppression, one-active-search rule and
activation stay Role-wide, so approving from any chat still lands in the same
pool and a person found by two chats is one Candidacy with one decision.

### Success measures

- A Role with an existing chat, strategy versions and runs migrates with no data
  loss into one thread whose name derives from its first message; nothing on the
  tab reads differently until a second chat exists.
- "New chat" opens an empty thread (no checklist, no runs, Role and Company Brain
  context still applied); its first message names it; it can be renamed,
  archived and restored, and archive is refused while it has a turn or search in
  flight.
- Switching tabs scopes the chat, the Checklist/Strategy card, the Run and Find N
  more cards and the results table to that thread; `?thread=` in the URL survives
  reload and Back/Forward.
- While a search runs in chat A, Run and Find N more in chat B are disabled with a
  reason that names chat A; a chat turn in B still proceeds.
- A person chat B finds whose Candidacy chat A surfaced shows "Also in <chat A> ·
  Approved / Rejected / Pending" in B's results, with no second review action,
  and the decision stays the Candidacy's.
- At most ten open threads per Role; archived ones do not count.
- `pnpm check`, `pnpm check:database:core` and `pnpm test:e2e` are green on every
  slice; a new Playwright spec proves two threads, switching, archive/restore, the
  overlap badge and the one-active-search block at desktop and phone width, light
  and dark.

## Current evidence

| Claim                                                                                                                                                                                                                                                                                                             | Evidence or reproduction                                                                               | Source/path                                                                                                                                                                                           | Verified at |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| One strategy per Role: `app.strategies` carries `strategies_role_id_key unique (role_id)`                                                                                                                                                                                                                         | DDL                                                                                                    | `supabase/migrations/20260917042941_remove_strategy_and_sourcing_lanes.sql:685-697`                                                                                                                   | `b4df761`   |
| One active search per Role: partial unique index `sourcing_runs_one_active_crust_idx (role_id)` over queued/running/evaluating/partially_completed                                                                                                                                                                | DDL                                                                                                    | `supabase/migrations/20260917042941_remove_strategy_and_sourcing_lanes.sql:909-913`                                                                                                                   | `b4df761`   |
| One active chat turn per Role: stored generated column `active_role_id` plus `sourcing_chat_turns_one_active_key`; `strategy_id` is nullable                                                                                                                                                                      | DDL and the PRO-92 projection rationale in the column comment                                          | `supabase/migrations/20260918000000_sourcing_chat_turns.sql:41-131`                                                                                                                                   | `b4df761`   |
| The turn request door locks "the Role's strategy row" `for update`, refuses `turn_in_flight` on the Role's one open turn, and resolves answers against the Role's newest turn                                                                                                                                     | Function body                                                                                          | `supabase/migrations/20260928000000_sourcing_chat_questions_estimate.sql:107-520` (newest-turn rule at 266-272, lock 439-442, in-flight 444-470)                                                      | `b4df761`   |
| The claim reloads "up to ten prior succeeded turns on the Role" and `base_version_estimated` over the Role's turns                                                                                                                                                                                                | Function body                                                                                          | `supabase/migrations/20260928000000_sourcing_chat_questions_estimate.sql:834-849, 900-912`                                                                                                            | `b4df761`   |
| `complete_sourcing_chat_turn` locks the strategy by `role_id` and creates the root when none exists                                                                                                                                                                                                               | Function body (`insert into app.strategies (id, role_id)`)                                             | `supabase/migrations/20260928000000_sourcing_chat_questions_estimate.sql` (section 3)                                                                                                                 | `b4df761`   |
| `load_sourcing_workspace` returns one strategy, the Role's last 20 turns, the Role's newest run (with `findMore`), and the newest estimate                                                                                                                                                                        | Function body; newest definition is the `CREATE OR REPLACE` in the judgement migration                 | `supabase/migrations/20260929000000_sourcing_run_lineage.sql:1669-1962`; `20260930000000_sourcing_judgement_requirements.sql:3028`                                                                    | `b4df761`   |
| The web adapter refuses an unknown key on that row (`hasExactKeys` over `loadKeys`)                                                                                                                                                                                                                               | Repository                                                                                             | `packages/database/src/sourcing-workspace-repository.ts:53-66`                                                                                                                                        | `b4df761`   |
| `save_sourcing_strategy_edit` and `set_sourcing_strategy_approval` select the strategy by `role_id`; approval withdrawal refuses `run_active` on any Role run                                                                                                                                                     | Function bodies                                                                                        | `supabase/migrations/20260917213106_sourcing_workspace_and_strategy_edit.sql:289-306`; `20260918134549_sourcing_strategy_approval.sql`                                                                | `b4df761`   |
| `request_sourcing_run_unchecked` locks the strategy by `role_id` (the lock that serializes approval against run requests), requires the posted version to be the current approved one, takes "the Role's newest `crust_search` run" as the continuation parent, and refuses `run_active` over the Role's open run | Function body                                                                                          | `supabase/migrations/20260929000000_sourcing_run_lineage.sql:796` onward (strategy lock +247, `not_approved` +251, continuation +269-309, `run_active` +360-420)                                      | `b4df761`   |
| `save_sourcing_checklist_tuning` rescores "the Role's newest completed run" when it is a checklist lineage                                                                                                                                                                                                        | Function body and comment                                                                              | `supabase/migrations/20260929000000_sourcing_run_lineage.sql` (`save_sourcing_checklist_tuning`)                                                                                                      | `b4df761`   |
| A person who already has a Candidacy on the Role outside the run's lineage is written `eligibility = 'duplicate'`, `exclusion_reason = 'existing_candidacy'`, `review_disposition = 'not_reviewable'`, `candidacy_id` null                                                                                        | `admit_checklist_survivor` returns that triple; `sourcing_run_results_candidacy_check` forces the null | `supabase/migrations/20260930000000_sourcing_judgement_requirements.sql` (`admit_checklist_survivor`); `20260917042941_...:928-931`                                                                   | `b4df761`   |
| The results reader already returns duplicate rows (it excludes only `filtered`), defaults to the Role's newest completed run, and the table reads them as "Already a candidacy"                                                                                                                                   | Function body; copy key `results.status.duplicate`                                                     | `supabase/migrations/20260930000000_sourcing_judgement_requirements.sql` (`load_sourcing_run_results_filtered_page`, default-run block and `rr.eligibility<>'filtered'`); `apps/web/messages/en.json` | `b4df761`   |
| The unfinished-review list is Role-wide, lists lineage tips, and links each run with `?run=`                                                                                                                                                                                                                      | Function body; component                                                                               | `supabase/migrations/20260929000000_sourcing_run_lineage.sql` (`load_unfinished_candidate_review_runs`); `apps/web/src/features/roles/components/sourcing/unfinished-review-runs.tsx:55-84`           | `b4df761`   |
| Publish and Review gate on the approval-origin run through the Candidacy's review action, result row and run: per run, not per Role                                                                                                                                                                               | `sourcing_approval_origin_complete`                                                                    | `supabase/migrations/20260923073824_complete_sourcing_profile_scoring.sql:2156-2190`                                                                                                                  | `b4df761`   |
| Role activation reads and pins "the Role's strategy" by `role_id` (`select s.* ... where s.role_id`) and already takes `p_expected_strategy_id`                                                                                                                                                                   | Function bodies                                                                                        | `supabase/migrations/20260924060000_review_role_time_zone_at_activation.sql` (`load_role_sourcing_activation`, `activate_role_for_sourcing`)                                                          | `b4df761`   |
| Candidacies are unique per `(role_id, person_id)`                                                                                                                                                                                                                                                                 | DDL                                                                                                    | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:1275-1308`                                                                                                                  | `b4df761`   |
| The Sourcing page reads `?run=`, `?results*` and `?reviewRunsBefore=`; the screen composes chat, Checklist/Strategy card, controls and results                                                                                                                                                                    | Page and screen                                                                                        | `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx`; `apps/web/src/features/roles/components/sourcing/sourcing-screen.tsx`                                                    | `b4df761`   |
| Run and Undo are disabled Role-wide on `runActive`; the reasons are closed unions                                                                                                                                                                                                                                 | View model                                                                                             | `apps/web/src/features/roles/sourcing-view-model.ts:201-209, 710-717`                                                                                                                                 | `b4df761`   |
| The chat worker serializes per Role (`key: "event.data.roleId", limit: 1`); the scan, run, rescore and evaluation workers do the same                                                                                                                                                                             | Worker registrations                                                                                   | `apps/workflows/src/inngest/respond-sourcing-chat.ts:66`; `execute-sourcing-scan.ts:84`; `evaluate-sourcing-run.ts:78`; `rescore-sourcing-run.ts:83`; `execute-sourcing-run.ts:81`                    | `b4df761`   |
| The chat turn event envelope carries `roleId`, `companyId`, `recordId` (the job id) and `outboxEventId` only                                                                                                                                                                                                      | Contract                                                                                               | `packages/contracts/src/outbox-events.ts:90-98`                                                                                                                                                       | `b4df761`   |
| Schema head and all three runtime floors are `20261007000000`; the staging bridge is pinned to it; a partial unique index over a column in a composite FK breaks the Prisma projection                                                                                                                            | Compatibility module, docs                                                                             | `packages/database/src/schema-compatibility.ts`; `docs/SUPABASE_IMPLEMENTATION.md:394-410, 1740-1755`; `docs/DATABASE_ARCHITECTURE.md:778-786`                                                        | `b4df761`   |
| Prisma projects `strategies.role_id @unique`, `roles.strategies strategies?`, and `sourcing_chat_turns.active_role_id`                                                                                                                                                                                            | Projection                                                                                             | `packages/database/prisma/schema.prisma:3213, 2581, 2941`                                                                                                                                             | `b4df761`   |
| The blocking browser smoke runs one `sourcing-approval.spec.ts` case; the full matrix is nightly                                                                                                                                                                                                                  | Script                                                                                                 | `scripts/ci-browser-smoke.sh:22-31`                                                                                                                                                                   | `b4df761`   |

### Known gaps and assumptions

- No ADR pins "one strategy per Role": ADR 0009 describes the strategy and its
  pointers but not the Role uniqueness, which lives only in the constraint. This
  plan changes the constraint and records the decision in ADR 0009's successor
  note (see T1 documentation).
- The PRD's V1-SCR-7 describes one chat panel. T2 amends that paragraph.
- `apps/web/e2e/sourcing-fixture.ts` seeds strategies and runs by Role
  (`seedSourcingStrategy`, `seedActiveSourcingRun`, `settleQueuedSourcingRun`);
  the fixture gains a thread parameter defaulting to the Role's first thread so
  every existing spec keeps passing unchanged.
- No hosted environment has run any of this; the local disposable stack is the
  only proof until the usual staging cutover.

## Scope

### In scope

- Many threads per Role, each one `app.strategies` row with a title, archive
  state and its own turns, versions, approvals and runs.
- Thread-scoped reads and commands with the existing signatures retained as
  wrappers, migration of every existing Role into one thread, and the schema
  floor move.
- The tab strip, New chat, rename, archive and restore, `?thread=` URL state,
  empty state, keyboard operation, phone width and dark mode.
- Concurrent chat turns across threads of one Role; one active search per Role
  with the blocking chat named.
- The "Also in <chat>" overlap badge on duplicate rows, with no review action.
- Thread labels on the Role-wide unfinished-review list.

### Non-goals

- Forking or duplicating a strategy into a new thread (owner decision 4).
- Agent-produced thread names (see decision D3; a later prompt version could add
  one without touching this data model).
- Merging decisions across Roles, moving a Candidacy between Roles, or any change
  to Candidate review's Approve/Reject/Skip, Publish, suppression or activation
  semantics beyond pinning the activating thread.
- Bulk archive, reordering tabs, pinning, or per-Member tab state.
- A new prompt version, evaluation-corpus recording, or any paid provider call.

### Constraints

- PostgreSQL stays canonical; every door fails closed; no bypass for a happy path.
- Events stay identifiers-only; no event schema version changes are needed.
- Supabase SQL migrations are the sole DDL authority; each migration appends its
  revision and floor; the Prisma projection is re-verified with `pnpm db:drift`.
- Copy lives in `apps/web/messages/en.json` under `Product.Role.sourcing`.
- No new feature flags; the feature is on for every Role once deployed.
- Each slice is one stacked PR, independently green and reviewable.

## Sources and decisions

| Question                                                             | Authority                                                                                       | Consequence for this plan                                                                                                                                             |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One active search per Role stays                                     | Owner decision 1 (this request)                                                                 | `sourcing_runs_one_active_crust_idx` unchanged; the blocking run's thread is surfaced so chat B can name chat A.                                                      |
| Overlap: show, marked as already found, decision shared              | Owner decision 2                                                                                | Duplicate rows keep `duplicate/existing_candidacy/not_reviewable`; T2 adds a read-only `alsoIn` facet. No second Candidacy, no action.                                |
| Tabs auto-name, rename, archive/restore; archive refused while busy  | Owner decision 3                                                                                | Title derived from the first message in SQL (D3); `archive_sourcing_chat_thread` refuses `turn_in_flight` and `run_active`.                                           |
| New tab starts blank; Brains still apply                             | Owner decision 4                                                                                | `create_sourcing_chat_thread` writes a bare `app.strategies` row; the turn request re-checks the Role Brain exactly as today.                                         |
| 1 to 3 tickets, each a green vertical slice, stacked PRs             | Owner constraint; owner folded the badge into the tabs slice (2026-10-08)                       | Two slices: T1 data and doors, T2 tabs UI plus the overlap badge.                                                                                                     |
| Strategy, Sourcing run, Candidacy, Ready vocabulary                  | `docs/PRD.md` 3.2 and V1-SCR-7/8; ADR 0009, ADR 0010                                            | A thread owns a Strategy; a Candidacy, Ready pool and review queue belong to the Role. V1-SCR-7 is amended in T2.                                                     |
| Migration, grants, RLS, pgTAP, floor, Prisma projection              | `docs/DATABASE_ARCHITECTURE.md`, `docs/SUPABASE_IMPLEMENTATION.md` (floor contract, projection) | Every migration here appends its revision; T1 moves the three floors and the staging bridge; T2's badge migration does so only if an exact-key reader is in its path. |
| Partial unique indexes and composite FKs break the Prisma projection | `docs/DATABASE_ARCHITECTURE.md:778-786` (PRO-92)                                                | The per-thread one-active-turn rule uses a stored generated column `active_strategy_id`, never a partial unique index.                                                |

### Decisions record (2026-10-08)

The owner answered the plan's open questions on 2026-10-08. Nothing below is
open; each row names whether the owner decided it or accepted the plan's
default without overriding it.

| Decision                                                                     | Outcome                                                                                               | How decided      | Where it lands |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------- | -------------- |
| Concurrent chat turns across threads (D5)                                    | Yes: one active turn per thread; the chat worker keys on the job id                                   | Owner decided    | T1             |
| Open-thread cap (D7)                                                         | Ten open threads per Role; archived ones do not count                                                 | Owner decided    | T1             |
| Number of slices                                                             | Two: T1 backend, T2 tabs plus the "Also in <chat> · decision" badge (the former T3 is merged into T2) | Owner decided    | Plan           |
| Same-thread duplicates (D9)                                                  | Badge them "Also in Run N · <decision>"                                                               | Owner decided    | T2             |
| Activation pins the active thread's strategy, links an approved sibling (D4) | As written                                                                                            | Accepted default | T1, T2         |
| Title derivation (D3)                                                        | First message, 60 characters at a word boundary with an ellipsis, derived once in SQL                 | Accepted default | T1             |
| Archiving the last open thread                                               | Allowed; the strip shows only New chat and the Archived chats menu                                    | Accepted default | T2             |
| Blocking CI smoke                                                            | One `sourcing-threads.spec.ts` case joins `scripts/ci-browser-smoke.sh`; the rest stays nightly       | Accepted default | T2             |

## Design decisions (each with the chosen answer and why)

### D1. A thread is an `app.strategies` row

**Chosen:** no new thread table. `app.strategies` loses `strategies_role_id_key`
and gains `thread_number integer not null` (per-Role ordinal, unique
`(role_id, thread_number)`), `title text` (nullable; null reads "New chat"; check
1 to 80 trimmed characters with no control characters), `created_by_member_id
uuid` (nullable: the migrated first thread has no creator),
`archived_at timestamptz` and `archived_by_member_id uuid` (both set or both
null). `current_version_id`, `latest_approved_version_id` and `lock_version`
already are per-thread state.

**Why:** every thread-keyed object already references a strategy:
`strategy_versions.strategy_id`, `strategy_approvals` through the version,
`sourcing_chat_turns.strategy_id`, and runs through `strategy_version_id`. A
separate `app.sourcing_chat_threads` table with a 1:1 strategy would add a join
to every door for no extra fact. A `strategies` row with no version is already a
legal state (`current_version_id` nullable; the workspace reads it as the honest
empty state), so a blank "New chat" needs no new shape. The one contract that
changes: a strategy root is created by `create_sourcing_chat_thread`, not by the
first completed turn; `complete_sourcing_chat_turn`'s root-creating branch goes
away (every turn now names a thread at request time, so the branch is
unreachable).

Two denormalizations make thread scoping cheap and consistent:

- `app.sourcing_chat_turns.strategy_id` becomes `not null`; the stored generated
  column `active_role_id` is replaced by `active_strategy_id` (same expression
  over `strategy_id`) with `sourcing_chat_turns_one_active_key` rebuilt over it.
  `sourcing_chat_turns_base_strategy_check` becomes redundant and is dropped.
- `app.sourcing_runs.strategy_id uuid not null`, backfilled from the version,
  with a composite FK `(strategy_version_id, strategy_id) references
app.strategy_versions (id, strategy_id)` (that unique exists:
  `strategy_versions_id_strategy_key`) so a run can never name a version of
  another thread, plus an index `(strategy_id, run_number desc)`.
  `sourcing_runs_role_run_number_key` stays: run numbers remain Role-wide, so
  "Run 7" is unambiguous in review links and in the overlap badge.

**Migration of existing data (T1, one transaction):** for every Role, the
existing `strategies` row becomes thread 1; a Role that has turns but no
strategy row (only clarifying-question or failed turns) gets a bare thread-1 row
so its turns can be backfilled; `sourcing_chat_turns.strategy_id` is backfilled
to the Role's thread 1 where null, then set `not null`; `sourcing_runs.strategy_id`
is backfilled from `strategy_versions`; the thread title is derived from the
Role's earliest turn's `member_message` through the same SQL function the
request door uses (D3), and left null when the Role has no turn. Counts are
asserted inside the migration (no null `strategy_id` remains, every run's
strategy equals its version's strategy) and pinned by pgTAP on seeded rows.

### D2. Which doors become thread-scoped, and which stay Role-scoped

Thread-scoped (each gains a `p_strategy_id` overload; the old signature stays as
a wrapper, see D8):

| Door                                                                            | Today (Role)                                                                                                        | After (thread)                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.load_sourcing_workspace`                                               | one strategy, Role's 20 newest turns, Role's newest run, newest estimate, `runActive`                               | selected thread's strategy, its 20 newest turns, its newest run and `findMore`, its newest estimate; plus `threads` (every open and archived thread: id, number, title, archivedAt, approved, hasActiveTurn, lastActivityAt) and `activeRun { runId, strategyId, title }` for the Role-wide block |
| `private.request_sourcing_chat_turn`                                            | locks the Role's strategy; `turn_in_flight` on the Role's open turn; answers resolve against the Role's newest turn | locks the thread; refuses `thread_archived`; `turn_in_flight` on the thread's open turn; answers resolve against the thread's newest turn; sets the thread title from the message when `title is null` (D3)                                                                                       |
| `private.claim_sourcing_chat_turn`                                              | ten prior succeeded turns on the Role; `base_version_estimated` over the Role's turns                               | both scoped by `turn_record.strategy_id` (the version ids were already per-thread; the filter makes it explicit)                                                                                                                                                                                  |
| `private.complete_sourcing_chat_turn`                                           | locks by `role_id`, may create the root                                                                             | locks `app.strategies where id = turn_record.strategy_id`; no root creation                                                                                                                                                                                                                       |
| `private.save_sourcing_strategy_edit`, `private.save_sourcing_checklist_tuning` | strategy by `role_id`; tuning rescores the Role's newest completed run                                              | by thread; refuse `thread_archived`; tuning's `run_active` and rescore parent are the thread's own runs                                                                                                                                                                                           |
| `private.set_sourcing_strategy_approval`                                        | `run_active` refusal over any Role run                                                                              | over the thread's runs only; refuse `thread_archived`                                                                                                                                                                                                                                             |
| `private.request_sourcing_run` (+ `_unchecked`)                                 | strategy by `role_id`; continuation parent = Role's newest run; `run_active` over the Role                          | version must belong to the thread; continuation parent = the thread's newest `crust_search` run; `run_active` stays Role-wide and returns the blocking run's `strategy_id`; writes `sourcing_runs.strategy_id`                                                                                    |
| `private.load_sourcing_run_results_filtered_page`                               | default run = Role's newest completed run; `p_run_id` checked against the Role                                      | default run = thread's newest completed run; an explicit `p_run_id` outside the thread is `run_not_found`                                                                                                                                                                                         |
| `private.load_role_sourcing_activation`, `private.activate_role_for_sourcing`   | strategy by `role_id`                                                                                               | the named thread's strategy (D4)                                                                                                                                                                                                                                                                  |
| `private.load_unfinished_candidate_review_runs`                                 | Role-wide list                                                                                                      | stays Role-wide; each row gains `strategyId` and `threadTitle`                                                                                                                                                                                                                                    |

New doors (T1): `private.create_sourcing_chat_thread`,
`private.rename_sourcing_chat_thread`, `private.archive_sourcing_chat_thread`,
`private.restore_sourcing_chat_thread`, all active-Member-pair checked, audited,
idempotency-keyed where they write, refusing `role_locked` on an archived Role.
Create and restore lock the Role row `for update` and refuse `thread_limit`
above ten open threads (D7). Archive refuses `turn_in_flight` (the thread's
open turn, by the same lease rule the request door uses) and `run_active` (the
thread's own open run). Rename takes the thread's `lock_version` and refuses
`conflict` on a stale one.

Role-scoped, unchanged: `sourcing_runs_one_active_crust_idx`, Candidacies and
`admit_checklist_survivor`'s duplicate/suppression precedence, the Ready pool,
`approve/reject/skip_reviewed_candidate` (per run and result, including
`run_superseded`), `sourcing_approval_origin_complete`, suppression, the
evaluation and rescore workers' SQL doors (they take a run id), the generic
outbox and the chat-tool admission gate.

**Serialization that the strategy row lock used to provide.** Today approval and
a run request both take the Role's single `app.strategies` row `for update`,
which made run requests serialize across the whole Role. With one row per
thread, two threads' run requests would each pass the "no active run" read and
race on the insert. T1 makes `request_sourcing_run_unchecked` lock the Role row
`for update` (today `for share`) before its active-run read, so run requests
serialize per Role exactly as before, and adds a `unique_violation` handler on
the insert that answers `run_active` as a backstop. Approval still takes its own
thread's strategy row `for update`, which is what the thread's run request also
takes, so "withdraw approval while this thread's search is being requested"
still serializes. The wider Role lock is held for the length of one request
transaction, the same window the strategy lock covered.

### D3. Thread naming: derived in SQL from the first message, once

**Chosen:** a new immutable SQL function `private.derive_sourcing_chat_thread_title(p_message text)`
trims and collapses whitespace, strips control characters, and returns the
first 60 characters cut at the last word boundary after the 24th character,
with a trailing ellipsis when cut; the result satisfies the title check.
`request_sourcing_chat_turn` sets `title` from the message only when `title is
null`; the T1 migration backfills the migrated thread from the Role's earliest
turn through the same function. Rename writes any valid title and is never
overwritten (a renamed thread is never null again, so the derivation cannot
re-run). The UI renders a null title as "New chat".

**Why not the agent:** a model-produced name needs a prompt and schema change
(prompt v20 migration, corpus re-record, every floor moves), costs a provider
call, and is unavailable for a turn that fails before the model answers. The
deterministic rule is free, works for failed first turns, and lives in exactly
one place used by both the migration and the request door, so there is no
TypeScript/SQL drift to test for.

### D4. Role activation with several threads

**Chosen:** the Activation card stays on the Sourcing controls under the active
tab. `load_role_sourcing_activation` gains a 4-arg overload taking the thread
and computes readiness for that thread's strategy; `activate_role_for_sourcing`
keeps its signature and looks the strategy up by `p_expected_strategy_id` and
`role_id` instead of by `role_id` alone. The Role-level rule "Active needs at
least one approved, current strategy" holds by construction, because the Member
activates from a thread whose strategy is approved. When the active thread is
not approved but another open thread is, the card says so and links to it (the
workspace's `threads[]` already carries `approved`). The 3-arg wrapper resolves
the Role's sole open thread (D8). Accepted default: the owner did not override
it on 2026-10-08 (see the decisions record).

### D5. Concurrent chat turns across threads

**Chosen:** one active turn per thread, so a Member can chat in B while A's turn
runs. The database rule is the rebuilt `active_strategy_id` unique index; the
request door's `turn_in_flight` check scopes to the thread; the chat worker's
concurrency key changes from `event.data.roleId` to `event.data.recordId` (the
job id, already in the envelope), which keeps a duplicate delivery from racing
itself while letting distinct jobs run under the existing global limit of four.
No event or envelope change.

**Why:** the owner confirmed this on 2026-10-08; the whole point of tabs is to
work two strategies side by side, and a turn can take two minutes. Shared state
a turn touches is already per-thread (its strategy row) or designed for
concurrency (the account-wide Crust rate gate, company-facts admission per
job). Cost: more OpenAI spend can be in flight per Role; the per-turn caps are
unchanged.

The scan, run, rescore and evaluation workers keep `event.data.roleId` as their
key, which matches the Role-wide one-active-search rule.

### D6. URL state

`?thread=<uuid>` selects the thread. Absent: the Role's open thread with the
most recent activity (latest of its newest turn's or newest run's `created_at`),
else the highest `thread_number`, else no thread (empty strip with New chat).
Unknown or other-Role id: the page renders the default thread with a dismissible
"That chat wasn't found" notice (copy key `threads.notFound`). An archived id:
the archived thread renders read-only (chat composer, cards and Run disabled
with the `threads.archivedReadOnly` reason) with a Restore control, so the
"Archived chats" menu and a stale bookmark behave the same. `?run=` and
`?results*` are per run: switching tabs navigates with only `?thread=`, and a
`?run=` outside the thread reads `run_not_found` (the existing state). The
Role-wide `?reviewRunsBefore=` is independent of the thread and is kept across
switches.

### D7. Limit: ten open threads per Role

Enforced in `create_sourcing_chat_thread` and `restore_sourcing_chat_thread`
under the Role row lock (a policy, not a constraint, like the approval door's
`run_active`). Ten keeps the strip legible at phone width, bounds the workspace
read's `threads[]`, and is far above the two-to-three parallel strategies the
owner described. Archived threads do not count and are not capped.

### D8. Rolling compatibility and the schema floor

Every door above keeps its current signature as a thin wrapper that resolves
the Role's single open thread and refuses `thread_required` when the Role has
zero or more than one, following the repository's N-arg-wrapper precedent
(`request_sourcing_run`'s 9- and 11-arg doors, `complete_sourcing_chat_turn`'s
14-arg door). Those wrappers keep every existing pgTAP suite, the provider-free
integration check and every browser spec green inside T1 without the web
knowing about threads, because after the migration every Role has exactly one
open thread until T2 ships New chat.

The floor still moves to T1's revision: `load_sourcing_workspace`'s return
shape grows and the web adapter checks exact keys, so an older web build would
refuse the row; the turns table's generated column changes; and
`request_sourcing_run_unchecked` takes a wider lock. The head, the effective
minimum, the web and worker minimums in
`packages/database/src/schema-compatibility.ts`, the provisioning script's
expected head and the staging bridge target in `.github/workflows/deploy-staging.yml`
all follow, as they did for every sourcing migration since v13. The release
needs the same maintenance cutover the current head already requires. T2's only
migration is the badge's results-reader replacement; its row key is additive
and the row reader uses `hasKeys` (required keys only,
`packages/database/src/sourcing-run-repository.ts:592`), so T2 records its
revision at the current floor without moving it unless its pgTAP shows an
exact-key reader in the path.

### D9. The overlap badge

For a row with `eligibility = 'duplicate'` and `exclusion_reason =
'existing_candidacy'`, the results reader joins `app.candidacies (role_id,
person_id)` and then the Candidacy's surfacing row: the `eligible`
`sourcing_run_results` row carrying that `candidacy_id` with the lowest
`run_number` (the run that opened it; a lineage child carries the same
Candidacy but a higher number). The facet is
`alsoIn: { strategyId, threadTitle, runNumber, decision }` where `decision` is
read from the Candidacy's `current_pipeline_state` (`surfaced` with the surfacing
row's `review_disposition` `pending` or `skipped` reads Pending or Skipped;
`cpl_rejected` reads Rejected; every later state, `cpl_approved` onward, reads
Approved) and is null for a duplicate whose surfacing row cannot be found (a
Candidacy opened outside Sourcing). Within one thread, a fresh root run that
finds a person an earlier run of the same thread surfaced is also a duplicate
today and gets the same facet; the badge then names the run ("Also in Run 3 ·
Approved") rather than the chat. Continuations and rescores reuse the lineage's
Candidacy as `eligible` rows and are untouched. The table renders the badge in
the Status column in place of "Already a candidacy", links to
`?thread=<a>&run=<id>`, and offers no review control; the review queue already
excludes `not_reviewable` rows, so no door changes.

### D10. UI composition

The tab strip sits at the top of the `sourcing-workspace` section, above the
chat/Checklist grid, and scopes everything beneath it: chat, Checklist or
Strategy card, Run and Find N more, activation readiness, and the results
table. The Role-wide unfinished-review list below keeps its place and gains a
thread label per run. The strip is navigation, not in-page panels: a
`role="tablist"` of Next `Link`s with `aria-current="page"` on the selected one,
mirroring `role-workspace-header.tsx:186`, rather than the Base UI `Tabs`
primitive, so selection is URL state and server-rendered. Each tab shows the
title (null as "New chat"), a small activity indicator with an accessible label
when that thread has a turn or search in flight, and a `DropdownMenu` (Rename,
Archive). "New chat" is a button at the strip's end (disabled with
`threads.limitReached` at ten). "Archived chats" is a `DropdownMenu` listing
archived threads by title and archive date. Rename opens a `Popover` with one
labelled input (Enter saves, Escape cancels, stale lock reads `conflict`).
Archive opens a `Dialog` naming the thread and that it can be restored. The strip
scrolls horizontally inside `ScrollArea` at phone width with titles clamped to
one line and the full title in the link's accessible name. Colours are semantic
utilities only; the activity indicator never carries meaning by colour alone.
Every string lives under `Product.Role.sourcing.threads`. The empty state of a
new thread reuses the chat's `emptyState`, the card's existing no-strategy
state, Run's `notApproved` reason and the results `no_completed_run` state.

## Architecture and contract impact

| Surface                  | Current behavior                                                                       | Intended change                                                                                                                          | Compatibility or failure concern                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Product/domain           | One chat, one strategy, one results list per Role                                      | Many threads per Role; Role-wide pool, decisions, one active search                                                                      | A duplicate across threads is one Candidacy; the badge is read-only.                              |
| Data/migrations          | `strategies` unique per Role; nullable turn `strategy_id`; runs keyed to versions only | T1 migration (D1); T2 results-reader replacement for the badge (D9)                                                                      | Floor moves at T1; backfill asserted in-migration; rollback is a forward migration (see Rollout). |
| API/events/serialization | Doors keyed by Role                                                                    | Thread overloads plus wrappers; workspace returns `threads[]` and `activeRun`; results rows gain `alsoIn`                                | Exact-key adapters updated in T1; no event change; worker concurrency key change in T1.           |
| UI/copy/accessibility    | Single chat panel                                                                      | Tab strip, menus, rename popover, archive dialog, badge; `?thread=`                                                                      | Keyboard-operable links and menus; phone-width scroll; copy in `en.json`.                         |
| Providers/workflows      | Chat worker per Role                                                                   | Chat worker per job (D5); other workers unchanged                                                                                        | More concurrent OpenAI turns per Role, within existing per-turn caps.                             |
| Config/security/privacy  | Active-Member-pair checks on every door                                                | Same on every new door; thread ids are opaque uuids; titles are Member text (bounded, no control chars) shown only on the Role's own tab | Titles are not sent to any provider or event.                                                     |
| Operations/observability | Audits on edit, approval, run request                                                  | Audits on create, rename, archive, restore; existing telemetry unchanged                                                                 | Runbook gains the rollback note.                                                                  |

### Invariants

- A Candidacy is unique per `(role_id, person_id)`; a thread never opens a second
  one and never changes another thread's decision.
- At most one `crust_search` run per Role is queued/running/evaluating; the
  database index enforces it and the request door names the blocking thread.
- At most one pending/processing chat turn per thread; the generated-column
  unique index enforces it.
- A run's `strategy_id` equals its version's `strategy_id` (composite FK); a
  version belongs to exactly one thread; approvals are per version.
- An archived thread accepts no turn, edit, approval or run; archive is refused
  while the thread has a turn or run in flight; restore is refused above the cap.
- Review and Publish gates on the approval-origin run are unchanged.
- No door creates a strategy root except `create_sourcing_chat_thread` and the T1
  migration.

### Failure and degraded behavior

- `thread_required` (wrapper with zero or several open threads), `thread_not_found`,
  `thread_archived`, `thread_limit`, `turn_in_flight`, `run_active` (with the
  blocking thread id) and `conflict` (stale thread lock) are closed outcomes
  mapped to copy; every one leaves the tab usable.
- A workspace read that fails renders the existing unavailable card; the results
  and review-list regions keep their independent Suspense boundaries.
- A stale `?thread=` renders the default thread with a notice; a `?run=` outside
  the thread renders the existing `run_not_found` state.
- An in-flight turn or run at archive time is refused, never cancelled.

## Delivery graph

```text
T1 threads in the database and every door ─► T2 tabs on the Sourcing tab and the "Also in <chat>" overlap badge
```

| ID  | Outcome                                                                                                                                                                        | Branch                                       | Base branch/PR | Base SHA                                | Depends on | Owner | Status                        | PR  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- | -------------- | --------------------------------------- | ---------- | ----- | ----------------------------- | --- |
| T1  | Many strategies per Role: migration, thread doors, thread-scoped overloads with wrappers, floor move; the tab reads unchanged                                                  | `feat/pro-326-sourcing-chat-threads-backend` | `main`         | `9605a8f49` (planned against `b4df761`) | N/A        | TBD   | Implemented locally, unpushed | N/A |
| T2  | Browser-like chat tabs: New chat, rename, archive/restore, `?thread=`, scoped cards, one-active-search reason, concurrent turns; "Also in <chat> · decision" on duplicate rows | `feat/pro-327-sourcing-chat-tabs`            | T1's PR        | `750e4e6c2`                             | T1         | TBD   | Implemented locally, unpushed | N/A |

Sizing: T1 large (one migration, about fourteen SQL doors touched, four new,
pgTAP, four repositories, three application modules, one worker line); T2 large
(screen, strip, four actions, view model, copy, component tests, one Playwright
spec, plus the badge: one results-reader replacement, one repository field, one
badge component, pgTAP `184_…` and one more Playwright case). The owner folded
the former T3 into T2 on 2026-10-08 so the feature ships in two reviews.

### Stack rules

- A stacked pull request targets its immediate predecessor, not `main`.
- Each slice includes its own migration (T1's thread migration; T2's badge
  reader replacement), tests and documentation (README/AGENTS.md boundary
  paragraph, PRD V1-SCR-7 in T2).
- Both slices run `pnpm check`, `pnpm check:database:core` and `pnpm test:e2e`.
- One worktree and one fresh agent per slice; stop only processes you started.

## Concurrency and conflict map

| Path or resource                                                                                     | Writers/users | Conflict or side effect                                           | Coordination rule                                                                 | Owner |
| ---------------------------------------------------------------------------------------------------- | ------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----- |
| `supabase/migrations`, `schema-compatibility.ts`, provisioning head, staging bridge                  | T1, T2        | Revision ordering against other lanes landing on `main`           | Re-stamp the revision and floors before merge; floor values never decrease.       | TBD   |
| `packages/database/prisma/schema.prisma`                                                             | T1            | Projection drift                                                  | `pnpm db:drift` on a fresh local reset; hand-edit the model, never copy the pull. | TBD   |
| `packages/database/src/sourcing-*-repository.ts`, `candidate-review-repository.ts`                   | T1, T2        | Exact-key lists                                                   | T1 widens; T2 adds the results row key; rebase in order.                          | TBD   |
| `apps/web/src/features/roles/components/sourcing/*`, `sourcing-view-model.ts`, `sourcing-actions.ts` | T2            | One large slice over the whole screen                             | T2 owns them outright; no concurrent writer.                                      | TBD   |
| `apps/web/messages/en.json`                                                                          | T2            | Shared copy file                                                  | Keys under `Product.Role.sourcing.threads` and `results.alsoIn`.                  | TBD   |
| `apps/web/e2e/sourcing-fixture.ts`                                                                   | T1, T2        | Shared browser fixture                                            | T1 adds the thread parameter with a default; T2 adds helpers only.                | TBD   |
| Local Supabase, fixed ports, Docker state                                                            | All           | `pnpm check:database:core` and `pnpm check:foundation` reset data | Serialize destructive runs across worktrees; one stack at a time.                 | TBD   |

### Handoff contract

- T1 reports: migration revision and floor values, `pnpm db:drift` result,
  `pnpm check:database:core` and `pnpm test:e2e` results, and the wrapper
  outcomes (`thread_required`) the web does not yet map.
- T2 reports: the final `?thread=` contract, the copy keys added, the Playwright
  spec name and the case added to the blocking smoke list, the `alsoIn` facet
  shape and whether its reader migration needed a floor move.
- Conflicts on shared files are resolved by stack order; the fan-in owner is the
  T2 implementer.

## Slice details

### T1 — Many strategies per Role: migration, thread doors and thread-scoped overloads

**Outcome:** every Role's existing chat, versions, approvals and runs live in
thread 1 with no data loss; the database can hold several threads per Role and
every sourcing door is thread-scoped behind a wrapper that still serves today's
web and worker builds; the tab reads exactly as it does today.

**Base branch/PR:** `main`

**Base SHA:** `b4df761732c362d92a14c71c399e1399243e05b8`

**Depends on:** N/A

**Owned paths and resources:**

- `supabase/migrations/<revision>_sourcing_chat_threads.sql` — the one DDL
  change: `app.strategies` columns and constraints (D1), the turns generated
  column and index rebuild, `sourcing_runs.strategy_id` with its composite FK
  and index, the backfill with in-migration assertions, the title derivation
  function, four new doors, every overload and wrapper in D2, grants, comments,
  the revision row with the new floor.
- `supabase/tests/183_sourcing_chat_threads.test.sql` — migration backfill on
  seeded Roles (strategy with turns and runs; turns without a strategy; neither),
  every new door and refusal, every thread-scoped rule in D2, the wrappers'
  `thread_required`, the Role-row serialization of run requests across threads
  (two threads, one active run, the second request answers `run_active` with the
  blocking thread), per-thread `turn_in_flight`, archived-thread refusals, the
  activation readiness per thread.
- `packages/database/prisma/schema.prisma` — `strategies` (no `role_id
@unique`, new columns, `roles.strategies` becomes a list), `sourcing_chat_turns`
  (`active_strategy_id`), `sourcing_runs` (`strategy_id` and its relation).
- `packages/database/src/schema-compatibility.ts`, `scripts/database/provision-hosted-database.ts`,
  `.github/workflows/deploy-staging.yml` and their tests — head and floors.
- `packages/application/src/sourcing-workspace.ts`, `sourcing-chat-turn.ts`,
  `sourcing-run.ts`, `role-sourcing-activation.ts` — thread id on every command
  and the workspace snapshot's `threads`/`activeRun`; new use cases
  `createSourcingChatThread`, `renameSourcingChatThread`,
  `archiveSourcingChatThread`, `restoreSourcingChatThread`.
- `packages/database/src/sourcing-workspace-repository.ts`,
  `sourcing-chat-turn-repository.ts`, `sourcing-run-repository.ts`,
  `candidate-review-repository.ts`, `role-sourcing-activation-repository.ts` —
  call the thread overloads; widen exact-key lists.
- `apps/workflows/src/inngest/respond-sourcing-chat.ts` — concurrency key (D5).
- `apps/web/src/features/roles/sourcing-data.ts` and siblings — pass the Role's
  sole open thread (from `threads[]`) to the thread overloads so the web stops
  depending on the wrappers before T2; no visible change.
- `apps/web/e2e/sourcing-fixture.ts` — thread parameter with a default.
- `AGENTS.md`/`README.md` Sourcing paragraphs, `docs/DATABASE_ARCHITECTURE.md`
  strategy section, `docs/SUPABASE_IMPLEMENTATION.md` revision history, ADR 0009
  note that a Role may own several strategies.

**Behavior and boundaries:**

- D1, D2, D3, D5 (database and worker halves), D7 and D8 exactly as written.
- The wrapper resolution rule is "exactly one open thread"; it never guesses
  among several.
- No door creates a strategy root except `create_sourcing_chat_thread` and the
  migration.
- `request_sourcing_run_unchecked` locks the Role row `for update` before its
  active-run read and maps `unique_violation` on the run insert to `run_active`.

**Acceptance criteria:**

- [ ] A seeded Role with a strategy, three turns (one failed before a root
      existed), an approval and two runs migrates into thread 1 with the title
      derived from its earliest message, every turn and run carrying its
      `strategy_id`, and the Sourcing tab, approval, Run, review and results
      specs pass unchanged.
- [ ] `create_sourcing_chat_thread` writes a bare thread with `thread_number`
      2, null title, audit and idempotency; the eleventh open thread is refused
      `thread_limit`; restore is refused the same way; archived threads do not
      count.
- [ ] `archive_sourcing_chat_thread` is refused `turn_in_flight` while the
      thread's turn lease is live and `run_active` while its run is open, and
      succeeds otherwise; restore reopens it; rename refuses a stale lock as
      `conflict` and an invalid title as `invalid_request`.
- [ ] A turn requested on thread B while thread A's turn is processing is
      `created`; a second turn on B is `turn_in_flight`; an answer naming a
      question turn that is not B's newest turn is `question_turn_stale`.
- [ ] A run request on thread B while A's run is active is `run_active` and
      returns A's `strategy_id`; two concurrent requests from A and B serialize
      on the Role row and exactly one creates a run.
- [ ] Approval withdrawal on B while A's run is active succeeds; on A it is
      `run_active`.
- [ ] A continuation on B uses B's newest run as the parent; a tuning edit on B
      rescores B's newest completed checklist run and never A's.
- [ ] The results reader defaults to the thread's newest completed run and
      answers `run_not_found` for A's run id asked through B.
- [ ] The unfinished-review list carries `strategyId` and `threadTitle` per run.
- [ ] The wrappers answer `thread_required` on a Role with two open threads and
      on a Role with none.
- [ ] `pnpm db:drift` is clean; floors and head equal the new revision; the
      compatibility tests pass.

**Validation:**

- `pnpm --filter @provena/database test` and `pnpm --filter @provena/application test` — repositories and use cases.
- `pnpm db:test` — pgTAP including `183_sourcing_chat_threads.test.sql`.
- `pnpm test:integration` (after `pnpm local:setup`) — the provider-free sourcing scenarios still run through the real worker.
- `pnpm check` — repository gate.
- `pnpm check:database:core` — database objects and background jobs changed.
- `pnpm test:e2e` — every existing sourcing spec must pass with no spec change beyond the fixture default.

**Documentation and observability:**

- AGENTS.md/README boundary paragraph: "a Role owns one or more sourcing chat
  threads; each is an `app.strategies` row"; the wrapper rule; the floor.
- Operations runbook: rollback note (below).

**Risk, rollout, and rollback:**

- Risk: the backfill meets a Role whose turns' `strategy_id` disagree with the
  Role's strategy (impossible by the existing FK on `(base_version_id,
strategy_id)` but asserted anyway); the wider Role lock in the run request
  waits on an activation in flight (bounded to one transaction).
- Rollout: ordinary migration with the maintenance cutover the current head
  already needs; old workers are retired before the migration because the
  turns index and generated column change under them.
- Rollback: code revert plus a forward migration. The forward migration can
  restore `strategies_role_id_key` only while no Role has more than one
  `strategies` row (archived included). Because T2 is what lets a Member create
  a second thread, a rollback of T1 alone is data-safe. A rollback after T2 has
  shipped and a Role holds two threads is not data-safe: there is no merge of
  two threads into one, so it would need an owner-approved manual repair before
  the forward migration can restore the unique constraint. The floor rolls
  back only with that forward migration.

**Handoff:** revision and floor values, drift result, the gate results, and the
wrapper outcomes list.

**As built (PRO-326).** Revision, head and all three floors are `20261008000000`;
the staging bridge targets it. What differs from, or adds to, the plan above:

- A null `p_strategy_id` is not an error on the workspace read: it reads the Role's
  default thread (D6: the open thread with the most recent activity, else none), and
  returns that thread's id, so the web needs one read instead of two. On the activation
  read a null thread means "no strategy". On every write door, and on the results read,
  null is `thread_required`, which is also what the wrappers answer for zero or several
  open threads. The 3-argument readers reach their 4-argument form through the nil UUID,
  so a Role with none or several threads answers `thread_required` rather than guessing.
- `thread_number` is assigned explicitly by the create door under the Role lock, and a
  `before insert` trigger gives a direct insert (fixtures, repair scripts) the next number.
- Run requests lock the Role row `for no key update`, not `for update`: it serializes the
  creators identically but does not block foreign-key checks on the Role. The outer
  `request_sourcing_run` door takes that same mode first so a share lock is never
  upgraded. The thread door's return gains `blocking_strategy_id`; wrappers strip it. A
  `unique_violation` on the one-active-search index inside the insert block answers
  `run_active` as a backstop.
- `save_sourcing_checklist_tuning` takes the Role lock too, and refuses `run_active`
  (naming the blocking thread in its `strategy_id` column) when its own thread's search
  is in flight, and also when any search is open on the Role and the edit would request a
  rescore, because a rescore is itself a `crust_search` run. The plan said only "the
  thread's own runs"; that would have let the rescore insert trip the unique index.
- Rename, archive and restore bump the thread's `lock_version`. Archive and restore are
  state-based (archiving an archived thread, or restoring an open one, changes nothing)
  rather than idempotency-keyed; create is keyed. Archive uses the request door's lease
  rule for the turn (a stale open turn is dead-lettered, as the request door does) and
  the same in-flight rule for runs (`private.sourcing_run_in_flight`).
- An archived thread reads as `strategy_not_approved` on the activation read and door, so
  no new activation outcome crosses the closed unions in T1.
- A thread's audit events record the thread number and never the title, because the title
  is derived from a client-confidential search request.
- `sourcing_runs`' single-column version FK is replaced by the composite
  `(strategy_version_id, strategy_id)` FK rather than added beside it.
- The turn request's idempotency hash now includes the thread, so a request retried
  across the cutover within its 24 hours is an `idempotency_conflict`, not a replay.
- The web: the Role's first message opens its first thread (key `thread:<message key>`);
  results and activation loaders read the default thread from one workspace read;
  new action error codes map to the existing closed states (`thread_archived` reads as a
  conflict or not found), since no UI can reach them before T2.
- Because a thread now exists before its first turn, the existing pgTAP suites whose
  fixtures asked a Role with no strategy for a first turn now open a blank thread first,
  and the cases that read a Role with no thread through a wrapper now expect
  `thread_required` or use the 4-argument reader.
- The "two requests from A and B serialize" proof is `exerciseThreadSerialization` in the
  provider-free sourcing run integration check (real web port, six concurrent rounds),
  because pgTAP is one session.
- Backfill proof: the migration asserts its counts, and `183_…` replays its backfill
  statements over rows seeded in the pre-thread shape.

### T2 — Browser-like chat tabs on the Sourcing tab, with the "Also in <chat>" badge

**Outcome:** the tab strip, New chat, rename, archive and restore, `?thread=`,
thread-scoped cards and results, the one-active-search reason naming the other
chat, concurrent turns across tabs, keyboard and phone-width operation, dark
mode, all copy in `en.json`; and a person chat B finds whose Candidacy another
thread (or an earlier root run of the same thread) surfaced shows a badge
naming that chat (or run) and the Candidacy's decision, links there, and offers
no review action, the decision staying shared.

**Base branch/PR:** T1's PR

**Base SHA:** T1's head at branch time

**Depends on:** T1

**Owned paths and resources:**

- `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx` —
  parse `?thread=` with `parseScopedId`, resolve the default thread (D6), pass
  the thread to the workspace, results and activation loaders; drop `?run=` and
  `?results*` on a thread switch.
- `apps/web/src/features/roles/components/sourcing/sourcing-threads.tsx` (new)
  and its test — the strip, New chat, per-tab menu, Archived chats menu, rename
  popover, archive dialog, activity indicator.
- `sourcing-screen.tsx`, `sourcing-chat.tsx`, `sourcing-controls.tsx`,
  `sourcing-checklist.tsx`, `sourcing-strategy.tsx`, `sourcing-results.tsx` —
  thread id on every form, read-only archived state, the blocked reasons.
- `apps/web/src/features/roles/sourcing-view-model.ts` — `threads`,
  `selectedThread`, `activeRun`, `runBlockedReason` gains `other_thread_run_active`
  (with the blocking thread's title), `undoBlockedReason` scoped to the thread,
  `threadsBlockedReason` (`limit_reached`, `archived`).
- `apps/web/src/features/roles/sourcing-actions.ts` — `createSourcingChatThreadAction`,
  `renameSourcingChatThreadAction`, `archiveSourcingChatThreadAction`,
  `restoreSourcingChatThreadAction`; every existing action's strict form schema
  gains `threadId`.
- `apps/web/messages/en.json` — `Product.Role.sourcing.threads.*`,
  `run.blocked.otherThread`, `chat.notEditableArchived`, review-list thread label.
- `apps/web/e2e/sourcing-threads.spec.ts` (new); `sourcing-fixture.ts` helpers
  `createSourcingChatThread`, `readSourcingThreads`.
- `supabase/migrations/<revision>_sourcing_results_also_in.sql` —
  `create or replace` of `load_sourcing_run_results_filtered_page` on its
  thread signature adding `alsoIn` per D9; revision row at the current floor
  unless pgTAP proves an exact-key reader needs it.
- `supabase/tests/184_sourcing_results_also_in.test.sql` — cross-thread
  duplicate (pending, skipped, approved, rejected), same-thread duplicate across
  root runs, lineage continuation unchanged (`eligible`, no facet), suppressed
  row has no facet, a Candidacy without a surfacing row yields a null decision.
- `packages/application/src/sourcing-run.ts` (`SourcingRunResultRow.alsoIn`),
  `packages/database/src/sourcing-run-repository.ts` (row key and parser),
  `apps/web/src/features/roles/sourcing-results-view-model.ts`, the badge in
  `sourcing-results.tsx` and its test, `en.json` `results.alsoIn.*`.
- `scripts/ci-browser-smoke.sh` — one `sourcing-threads.spec.ts` case joins the
  blocking smoke list (accepted default).
- `docs/PRD.md` V1-SCR-7 amendment; AGENTS.md/README paragraph.

**Behavior and boundaries:**

- D6, D7 (copy), D10 exactly as written; archived threads render read-only with
  Restore; the composer in chat B is enabled while A's turn runs (D5).
- D9 exactly as written. The badge text is words, never colour alone:
  "Also in “Fintech SDRs” · Approved", "Also in Run 3 · Pending". No review
  control renders for a duplicate row; the review queue is unchanged.
- Run and Find N more in B read "A search is running in “<A's title>”" and link
  to A; Approve/Undo in B are governed by B's own runs only.
- The unfinished-review list labels each run with its thread title.
- The Activation card follows D4: readiness for the active thread; when another
  open thread is approved and this one is not, the card names and links it.
- Automatic refresh behaviour (the Run card's poll while a search is active)
  keys on the thread so polling in B does not stop when A's run completes.

**Acceptance criteria:**

- [ ] New chat creates thread 2, navigates to `?thread=<2>`, and shows an empty
      chat, no Checklist card, Run disabled with the approve-first reason and
      the results empty state; thread 1's chat, card and results are untouched
      and one click away.
- [ ] The first message on thread 2 names its tab; rename persists across
      reload; a stale lock on rename reads the conflict copy.
- [ ] Archive is refused with the in-flight copy while a seeded turn is
      processing or a seeded run is active; afterwards Archive moves the thread
      to the Archived chats menu, opening it renders read-only with Restore, and
      Restore returns it to the strip.
- [ ] With a seeded active run on thread 1, thread 2's Run and Find N more are
      disabled with the reason naming thread 1; sending a message on thread 2
      still works.
- [ ] `?thread=` with an unknown id shows the not-found notice on the default
      thread; Back/Forward restore the previous thread; `?run=` from another
      thread renders the existing not-found state.
- [ ] The strip is operable by keyboard alone (Tab to each chat, Enter to open,
      menus by keyboard), the selected tab carries `aria-current`, and the full
      title is in each link's accessible name; at phone width the strip scrolls
      and nothing overflows the page; the same cases pass in dark mode.
- [ ] Every existing sourcing, approval, run, scan, lineage, checklist and
      candidate-review spec passes unchanged.
- [ ] Seed thread A's settled run with a person approved from review; settle a
      run on thread B that returns the same person: B's table shows the badge
      with A's title and Approved, the link opens A's run, and the row has no
      review action; A's Candidacy and decision are unchanged in the database.
- [ ] A same-thread second root run shows "Also in Run N · <decision>".
- [ ] A continuation of A's run still lists the person as an eligible carried
      row with no badge.
- [ ] A suppressed row carries no facet; a legacy duplicate with no surfacing
      row reads "Also a candidacy on this Role" with no decision.

**Validation:**

- `pnpm --filter @provena/web test` — component, view-model and action tests,
  including the badge.
- `pnpm db:test` and `pnpm --filter @provena/database test` — pgTAP
  `184_sourcing_results_also_in.test.sql` and the row parser.
- `pnpm check` — repository gate.
- `pnpm check:database:core` — the results reader changes.
- `pnpm test:e2e` — `sourcing-threads.spec.ts` (threads and the badge case) plus
  the existing suites; inspect desktop and phone width, light and dark.

**Documentation and observability:**

- PRD V1-SCR-7: one paragraph on tabs and the badge; AGENTS.md/README boundary
  paragraph, including that the duplicate row's facet is read-only.
- One `sourcing-threads.spec.ts` case added to `scripts/ci-browser-smoke.sh`
  (accepted default; the full matrix stays nightly).

**Risk, rollout, and rollback:**

- Risk: `?thread=` interacts with the dirty-draft and Back/Forward retention
  that the Outreach tab uses; Sourcing has no such draft today, so none is
  added. Revalidation paths (`/roles/[roleId]/sourcing`) already cover the tab.
- Risk: the badge's "surfacing run" heuristic (lowest run number carrying the
  Candidacy) could mislabel a Candidacy opened by a rescore child before its
  parent's row existed; rescores carry the parent's Candidacy, so the parent's
  row is always the lower number. Pinned by pgTAP.
- Rollout: one ordinary migration (the results reader), no gate; deploys with
  T1 already applied.
- Rollback: code revert plus a forward migration re-replacing the results
  reader without the `alsoIn` key; threads created meanwhile remain in the
  database and are reachable again on redeploy (T1's wrapper would answer
  `thread_required` for a Role with several open threads, so a T2-only rollback
  on a Role with two open threads shows the unavailable card until redeploy —
  acceptable and documented).

**Handoff:** copy keys, the `?thread=` contract, the spec name and the smoke
case, the `alsoIn` facet shape and whether a floor move was needed.

**As built (PRO-327).** Branch `feat/pro-327-sourcing-chat-tabs`, from T1's head `750e4e6c2`.
Migration `20261008010000`; the head and all three floors move to it (see below). What differs
from, or adds to, the plan above:

- **The floor moved.** The plan expected `hasKeys` to accept an extra key; it is an exact-key
  check (`Object.keys(value).length === keys.length`), so a T1 web build refuses every results row
  once `alsoIn` is present. The head, effective minimum, web and worker minimums, the provisioning
  script's bridge, the staging workflow's pinned head and floor and the pgTAP head assertions all
  follow, as they did for T1.
- **The facet.** `alsoIn` is `{strategyId, threadTitle, threadNumber, runId, runNumber, decision}` on
  every `duplicate`/`existing_candidacy` row whose person has a Candidacy, else JSON null. A
  Candidacy no sourcing run opened carries all six as null ("Also a candidacy on this Role"). The
  decision is Rejected for `cpl_rejected`, Pending or Skipped for `surfaced` (Skipped when any
  eligible row of that Candidacy was skipped), Approved for every later state. It is computed for the
  selected page only, inside the `row_payload` step rather than the whole-run `base` CTE, and the
  lookup gets `sourcing_run_results_candidacy_idx` (a partial index on `candidacy_id`, projected in
  Prisma) because the table had no index to find a Candidacy's rows by. A continuation's carried rows
  are `eligible`, so they never carry the facet; `184_…` proves that invariant on the opening run's
  eligible rows rather than building a lineage.
- **Not `role="tablist"`.** The strip is `<nav aria-label="Chats">` over a list of links with
  `aria-current="page"` on the selected one, like the Role header. ARIA tabs would need arrow-key
  navigation and a tabpanel; these are links and the page below is server-rendered per chat. Rename
  is in place (the tab's title becomes a field: Enter saves, Escape cancels, check and cross buttons
  for pointer users) rather than a Popover, and Close chat sits in the same per-tab menu as Rename.
  A tab doing work is named "<title>, answering a message" or "<title>, search running" (an
  `aria-label` beside its spinner), so state is never colour or an icon alone.
- **`?thread=` contract.** Absent: the Role's open chat with the most recent activity, else none.
  Unknown UUID or a value that is not a UUID: the default chat plus a dismissible notice. Archived id:
  read-only with Restore, shown as the selected tab. Tab links carry only `thread=` (and the Role-wide
  `reviewRunsBefore`); a pinned `run=` in the results URL now pins its `thread=` too, and the results
  query signature includes `thread`. `?run=` from another chat reads the chat's own newest run
  through the existing `run_not_found` recovery in `loadSourcingResultsData` (it is not an error
  card): the plan's "existing not-found state" is that recovery, and the URL self-heals.
- **Every action names its chat.** `defaultThread` is gone from `sourcing-actions.ts`: chip removal,
  tuning, approval, answers, Run and Find N more post a required `threadId`; a message posts `""` only
  for a Role with no open chat, which opens (or joins) the first one. Create and Restore `redirect()`
  to the chat; Close redirects to the neighbour the strip chose (the viewed chat, when closing another
  tab). Thread-command refusals map to one closed vocabulary (`thread-limit`, `turn-in-flight`,
  `run-active`, `conflict`, `not-found`, `role-locked`).
- **Scoping.** The page, the workspace, activation and results loaders resolve the chat the same way
  (`readSourcingWorkspaceForThread`), and the screen keys the chat, card, controls and results by
  chat so a draft, an open editor or a feedback alert never crosses chats. An unsent draft is not kept
  when switching tabs.
- **Polling.** Controls still poll while `runActive` (Role-wide), so Run in a blocked chat re-enables
  when the other chat's search ends. The strip polls only for another chat's turn, and not while the
  viewed chat is busy itself, to avoid two refresh loops.
- **Copy.** `strategy.filtersEmptyDescription` now reads "This chat has no sourcing strategy yet." The
  review list shows "Chat: <title>" per run and its "View results" and "Show older runs" links keep the
  chat. Find N more is only rendered for a chat with a completed checklist run, as before, so its
  disabled state is proven at component level; the browser proves Run.
- **Not built.** Draft retention across tab switches, tab reordering, pinning and per-Member tab state
  (non-goals); a closed tab's focus return after a redirect (the page re-renders).
- **Tests.** pgTAP `184_…` (34); component tests for the strip, Run block, activation note, badge,
  review list, chat and strategy forms; loader and action tests; `sourcing-threads.spec.ts` (10 cases,
  one on the blocking smoke list: `opens a second chat, keeps the two apart, then closes and restores
it`). Four existing results/review-list unit tests changed their expected hrefs (`thread=` pinned).

## Rollout and recovery

| Phase    | Entry condition                                       | Action                                                       | Evidence                                                                                  | Abort/rollback condition                                                                                   |
| -------- | ----------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| T1 merge | `pnpm check`, `check:database:core`, `test:e2e` green | Merge; staging cutover with workers drained before migration | Readiness reports the new floor on web and workers                                        | Readiness failure or pgTAP backfill assertion: stop, repair by forward migration                           |
| T2 merge | T1 deployed; T2 gates green                           | Results-reader migration, then web                           | A Role shows one tab; New chat works on staging; badge on a seeded cross-thread duplicate | Any thread door answering unexpected outcomes: revert web and apply the forward migration removing the key |

Mixed versions: old web against the T1 database fails readiness by the floor (by
design); new web against the old database is never deployed. T2's web against
the T1 database plus T2's reader migration is the supported window. No backfill
runs outside T1's migration.

## Validation evidence

| Scope      | Command or evidence                                                                              | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | SHA/date   | Owner          |
| ---------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | -------------- |
| Narrow     | `pnpm db:test` (`183_…` in T1, `184_…` in T2), package tests                                     | T1: `db:test` 145 files / 7,006 tests pass; application 3,081, database 2,434, web and workflows package tests pass. T2: `db:test` 146 files / 7,040 tests pass (`184_…` 34); `pnpm db:drift` clean (the new index is projected in Prisma); database 2,438, web 3,340, application 3,081, scripts 1,833 pass                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 2026-10-08 | T1 implementer |
| Repository | `pnpm check`; `pnpm check:database:core`; `pnpm test:integration`; `pnpm test:e2e` (all configs) | T1: `pnpm check` passes. `check:database:core` passes every step but `test:slack-decision-concurrency`, which only runs in GitHub CI (outreach acceptance concurrency passed first time). `test:integration` passed twice; one run failed only in provider-reconcile cleanup (FK 23503 while the workers were being stopped, no check failed). `test:e2e`: production 298 of 299 pass, the failure being `sourcing-checklist.spec.ts` origin and safe-narrowing at phone width, an existing flake that also failed 5 of 7 runs with this slice's extra read removed; development, publish, sending-release, slack, triage and triage-reply-gate-off all pass. T2: `pnpm check` passes; `check:database:core` passes every step but `test:slack-decision-concurrency` (CI-only); `test:e2e` production 309 of 309 (the 10 new `sourcing-threads.spec.ts` cases included), development, publish, sending-release, slack (6 gated skips), triage-reply-gate-off all pass, and triage 27 of 28 with `triage-submit.spec.ts` S8 failing once and passing 3 of 3 alone (a dialog that stayed open after Submit; nothing in Sourcing). The phone-width origin-badge case that failed intermittently on T1 now reads the page's main region, which a streamed Suspense boundary's hidden copy had made ambiguous: 9 of 9 repeats pass | 2026-10-08 | T2 implementer |
| Remote CI  | `CI` and `Database` workflows on each PR head                                                    | Planned                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |            |                |

## Open decisions

None. Every question this plan raised was answered or accepted by the owner on
2026-10-08; see the decisions record under **Sources and decisions**.

| Decision | Options/tradeoff | Owner | Needed by | Status/evidence |
| -------- | ---------------- | ----- | --------- | --------------- |

## Progress log

| Date         | SHA         | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Next step                                                      |
| ------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `2026-10-08` | `b4df761`   | Plan drafted against the verified base; no code change                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Owner answers the open decisions; create T1                    |
| `2026-10-08` | `b4df761`   | Owner decided: concurrent turns per thread, ten open threads per Role, two slices (the overlap badge folded into T2), same-thread duplicates badged "Also in Run N"; accepted the defaults for activation (D4), title derivation (D3), archiving the last open thread and the blocking smoke case. Open decisions emptied; T2 absorbed the former T3's scope, tests and rollback                                                                                                                                 | Create the T1 and T2 tickets; branch T1 from the verified base |
| `2026-10-08` | `9605a8f49` | T1 (PRO-326) implemented on `feat/pro-326-sourcing-chat-threads-backend`, unpushed: migration `20261008000000` with `183_sourcing_chat_threads.test.sql`, the Prisma projection, the thread-scoped application ports and repositories, the chat worker's job-id concurrency key, the web passing the Role's default thread, the e2e fixture's optional thread, and the docs. Deviations are listed under T1 "As built".                                                                                          | Push, open the PR, then T2                                     |
| `2026-10-08` | `750e4e6c2` | T2 (PRO-327) implemented on `feat/pro-327-sourcing-chat-tabs`, unpushed: migration `20261008010000` (the `alsoIn` facet and its index; the head and every floor move because the web row reader is exact-key) with `184_sourcing_results_also_in.test.sql`, the chat strip and thread-scoped Sourcing tab, the Run block naming the other chat, the Also in status, the review-list chat label, `sourcing-threads.spec.ts` and one blocking smoke case, and the docs. Deviations are listed under T2 "As built". | Push, open the PR stacked on T1's                              |

## Completion and archive

- [ ] Outcome and acceptance criteria are evidenced.
- [ ] Every stack branch targets the recorded base and applicable CI is green.
- [ ] Shared resources are released and temporary flags/data are resolved.
- [ ] Lasting product or architecture decisions moved to their canonical docs
      (PRD V1-SCR-7, ADR 0009 note, AGENTS.md/README, DATABASE_ARCHITECTURE).
- [ ] Operational ownership, alerts, rollback, and follow-ups are recorded.
- [ ] Plan status is `Done` or `Superseded` and its successor is linked.
