# Autonomous sourcing target list build

A build proposes companies for a Role and merges the ones Exa confirms into the
Role's target list, beside the companies the Role Brain names. The target company
agent proposes. Exa confirms each recommended company. PostgreSQL holds every
proposal, cost and outcome, and a background function does the work.

## Flow

1. A build is requested in one transaction by `private.queue_autonomous_sourcing_target_list_build`.
   It pins the approved Role Brain version, the Company Brain's current version and
   the Role's current job description version, then writes an outbox event, a job
   run, the build and one audit row. A Role has one active build, so a second request
   returns it.
2. Three things request one. Switching the engine on calls it from `private.set_autonomous_sourcing`
   and asks for the first cycle when the build ends (`switch_on`). The start of a `role_personas` Role
   queues a `switch_on` build that does not ask for a cycle, see
   [autonomous-sourcing-auto-start.md](autonomous-sourcing-auto-start.md). A Member presses Refresh on the
   Companies page (`member_refresh`). A cycle claim finds that no build has read the
   current inputs (`inputs_changed`).
3. The outbox dispatcher publishes `provena/autonomous-sourcing-target-list.build.requested.v1`.
   The function `build-autonomous-sourcing-target-list-v1` runs.
4. The research step claims the build, begins the agent call and records the answer.
   The call is made outside any transaction. A proposal row exists for every name.
5. The confirmation steps run one Exa lookup per recommended proposal, three at a
   time, for up to three rounds. A lookup is written `dispatching` before it is sent.
6. The completion step merges the confirmed proposals into the list and ends the
   build as `completed`. A `switch_on` build then opens the Role's first cycle.
7. The Companies page reads the latest build and refreshes while one runs.

## Components

| Layer          | File                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------- |
| Domain         | `packages/domain/src/autonomous-sourcing/target-list-build.ts`                                          |
| Match rule     | `packages/domain/src/autonomous-sourcing-company-match.ts`                                              |
| Contract       | `packages/contracts/src/outbox-events.ts`                                                               |
| Application    | `packages/application/src/autonomous-sourcing-target-list-build.ts`                                     |
| Agent request  | `packages/application/src/autonomous-sourcing-target-companies.ts`                                      |
| Web port       | `packages/application/src/autonomous-sourcing-target-list.ts`                                           |
| Provider       | `packages/integrations/src/autonomous-sourcing/openai-target-company-agent.ts`                          |
| Worker adapter | `packages/database/src/autonomous-sourcing-target-list-build-repository.ts`                             |
| Web adapter    | `packages/database/src/autonomous-sourcing-target-list-repository.ts`                                   |
| Migration      | `supabase/migrations/20261121073846_autonomous_sourcing_target_list_builds.sql`                         |
| Migration      | `supabase/migrations/20261121160531_autonomous_sourcing_target_list_answer_detail.sql`                  |
| Migration      | `supabase/migrations/20261122023718_autonomous_sourcing_approval_learning.sql`                          |
| Workflow       | `apps/workflows/src/inngest/build-autonomous-sourcing-target-list.ts`                                   |
| Web action     | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-company-actions.ts`                      |
| Web panel      | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-target-list-build-status.tsx` |

## Data

| Table                                        | Purpose                                                                                                                                                    |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.autonomous_sourcing_target_list_builds` | One build: trigger, pinned input versions, prompt and AI run, job run, status, error code, cost, what became of the answer, and the first cycle it opened. |
| `app.autonomous_sourcing_target_proposals`   | Every name the agent gave, by kind, with its confirmation status, merge outcome and the code that says why it was dropped.                                 |

A build is `queued`, `researching`, `confirming`, `completed` or `failed`.
`autonomous_sourcing_target_list_builds_one_active_key` allows one active build per
Role. It is a unique index on the generated column `active_role_id`, which holds the Role
while the build is active and is null otherwise. The trigger kinds, statuses, error codes and proposal kinds are literals in
SQL checks and tuples in the domain. `scripts/database/autonomous-sourcing-target-list-build-catalogue.test.ts`
fails when they differ.

A proposal is `recommended`, `client_affiliate` or `anti_pattern_exclusion`. A
recommended proposal is `pending`, `confirmed`, `not_confirmed`, `uncertain` or
`not_checked`. The proposal table is the only record of a name that never became a
target.

| Object                                    | Change                                                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `app.autonomous_sourcing_company_lookups` | `cycle_id` is nullable and `proposal_id` points a lookup at a proposal, so a recommended company is no target until Exa confirms it. |
| `app.job_runs`                            | A build's job run uses the bulk lane, subject `autonomous_sourcing_target_list_build` and the claim token shape of the other jobs.   |

## Agent call

The capability is `autonomous_sourcing_target_companies`. The version 1 row is seeded
inactive and activated by its own data-only migration, which re-checks the model,
effort and both digests. `20261123132103_activate_autonomous_sourcing_feedback_prompts.sql`
then retires version 1 and activates version 2 after the same checks, so the second door
sends the keys below from that revision. `private.begin_autonomous_sourcing_target_list_research_v2`
wraps `private.begin_autonomous_sourcing_target_list_research`, which reads the
active row and, when none is active, answers `prompt_unavailable`, so the build ends
`failed` before any paid call. See [ai-platform.md](ai-platform.md).

The input is the pinned Role Brain and Company Brain text and the job description, each masked for
personal data and cut on a word boundary. Salary, selling points and the names of the
client's people never leave the database. The second door adds two keys while the
active prompt is version 2 or later, and empty lists before: `approvedCompanies`, at
most 20 companies with at least one current, non-sample approval, best received
first, as a name, a domain and an approval count (a company a Member removed or an
exclusion covers is not one), and `learnings`, the lines of the learnings version in
force, as in [autonomous-sourcing-learnings.md](autonomous-sourcing-learnings.md).
Neither carries a reviewer's note. The AI run manifest then records
`learningsVersionId` and `approvedTargetCompanyIds`. The request builder drops a
learnings line that names any protected category and masks personal data in the
rest, and the adapter sends the two keys only when they are not empty. The answer has
four lists: `recommended`, `clientAffiliates`, `antiPatternExclusions` and
`droppedAntiPatterns`.

`resolveAutonomousTargetCompanyAnswer` reads the model's reply entry by entry, so one unusable
company does not waste the paid call:

- An unusable domain becomes null and the name is kept. A domain is normalized with
  `normalizeCompanyWebsiteDomain`.
- An entry whose name, reason or relation is unusable, or that is malformed, is dropped.
  Whitespace in a name or a reason is collapsed.
- The first of a repeated company stands, by normalized name or by domain. Places are taken in a fixed order:
  the client's affiliates, then the anti-pattern exclusions, then the recommendations. So a company that is both
  excluded and recommended stays excluded, and the answer fails closed.
- A list over its limit keeps its first entries. An anti-pattern that was not sent goes to `droppedAntiPatterns`.
- The whole answer fails only when it is not an object with the three lists, or when any recommendation's
  reason mentions age or gender (`output_invalid`, `protected_attribute`).

`private.autonomous_sourcing_target_list_answer_is_valid` checks what the resolver produces. The two share a
vector file, `supabase/tests/fixtures/autonomous-sourcing-target-company-answers.json`, so the door accepts
every answer the resolver makes.

What became of the answer is written to `answer_detail_json` by
`private.note_autonomous_sourcing_target_list_answer` once the run has settled, and is logged by the research step. It
holds counts and paths only: entries received and kept per list, the count dropped for each closed reason
(`domain_cleared`, `entry_malformed`, `name_unusable`, `over_limit`, `reason_unusable`, `relation_invalid`,
`repeated_company`, `anti_pattern_ref_unknown`), and up to twenty issues, each a code and a path such as
`recommended.3.domain`. A reply that was not JSON, or whose refusal items could not be read, is an issue
with the code `output_not_json` or `refusal_unreadable`. No company name, reason or domain is stored there.

The agent's run is written `processing` with a unique key before the call. A run a
crash left behind is failed as interrupted and charged the reserve, and it is never sent again.

## Confirmation

`confirmAutonomousSourcingTargetCompany` runs the same step as the cycle and the Member's check. See
[autonomous-sourcing-member-companies.md](autonomous-sourcing-member-companies.md).
The kind `recommended` is held to the strict Member rule: a website match, or the one candidate
whose name equals the requested name once legal words are dropped.

- A lookup answer is `resolved`, `unresolved`, `failed`, `ambiguous` or `not_sent`.
- A recommended name that mentions age or gender is skipped with `query_refused`.
- A rate limit is slept through, up to a minute. A stop that would answer the same
  again ends the confirmations, and the names left are recorded `not_checked`.
- A lookup a crash left `dispatching` is settled `interrupted`, charged the standard
  price and never repeated.

## Merge

`private.merge_autonomous_sourcing_target_list_build` merges the confirmed proposals in
the order the agent gave them. It is idempotent.

| Case                                                       | Result                                                                           |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------- |
| The company is new                                         | A `recommended` target `queued`, with one source row. Merge outcome `added`.     |
| The company is listed (mentioned, member or earlier build) | One new `recommended` source row and nothing else. Merge outcome `merged`.       |
| A Member removed the company                               | Stays removed. No source row and no flag is written. Drop code `target_removed`. |
| An active exclusion covers the company                     | Drop code `company_excluded`.                                                    |
| Two proposals name one provider company                    | The later is dropped as `duplicate_in_build`.                                    |

A company that is both mentioned and recommended is one target with two source rows,
ranked as mentioned. A merge never writes an existing target's columns, so a pin
survives. Stale `recommended` sources are renumbered after the new ones.

After the loop the merge tracks the companies it merged or added as market companies, in ascending
Exa id order, for the companies a switched-on Role points at. See
[market-signals.md](market-signals.md).

Client affiliates and anti-pattern companies go to the exclusion list with origin
`agent`. The agent never overrides a Member: a company a Member's lifted exclusion
named, one the Role Brain, a Member or a pin lists, and one an exclusion covers are
recorded with a drop code and not excluded. An exclusion also settles the open cycle's
unpaid work. See [autonomous-sourcing-exclusions.md](autonomous-sourcing-exclusions.md).

## Ending a build

| Door                                                        | Result                                                                                                               |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `private.complete_autonomous_sourcing_target_list_build`    | Merges, ends `completed` with the added, merged, not confirmed and not checked counts, and opens the cycle if asked. |
| `private.fail_autonomous_sourcing_target_list_build`        | Ends `failed` with a closed error code. The list is unchanged, and the cycle still opens if asked.                   |
| `private.dead_letter_autonomous_sourcing_target_list_build` | Retries exhausted: `failed` with `workflow_retries_exhausted`. A live lease answers `busy` with its end.             |
| `private.release_autonomous_sourcing_target_list_build`     | Returns the job run to `pending` between rounds.                                                                     |

Each confirmed proposal keeps the size and funding its Exa answer carried, so the lookup a
company passes is not paid for twice. See
[autonomous-sourcing-company-stage.md](autonomous-sourcing-company-stage.md).

A `switch_on` build that asked for it opens the first cycle when it ends, whether it completed or failed.
The first round of a `role_personas` Role is opened by the sweep of its start instead.
`private.open_autonomous_sourcing_cycle` applies the cycle gate and records
`opened` or the reason: `not_enabled`, `paused`, `role_inactive`, `role_brain_not_approved`,
`company_brain_missing`, `client_stage_unknown`, `seniority_band_missing`, `cycle_active`, `sourcing_search_active`,
`monthly_cap_reached` or `no_target_companies`. The cycle's trigger is `switch_on`, attributed to the Member who switched on.
A cycle that finds stale inputs queues an `inputs_changed` build and runs on the list it has.

## Doors and authority

| Door                                                       | Caller           | Purpose                                                                                                          |
| ---------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| `private.request_autonomous_sourcing_target_list_build`    | `provena_web`    | Refresh. Outcomes `requested`, `running`, `replayed` and the refusals below.                                     |
| `private.load_autonomous_sourcing_target_list_build`       | `provena_web`    | The latest build with counts, and whether Refresh is allowed with its blocker.                                   |
| `private.claim_autonomous_sourcing_target_list_build`      | `provena_worker` | Take the 660 second lease and settle what a lapsed claim left. Outcomes `claimed`, `busy`, `stale`, `not_found`. |
| `private.begin_autonomous_sourcing_target_list_research`   | `provena_worker` | Check the gates and write the processing run.                                                                    |
| `private.record_autonomous_sourcing_target_list_proposals` | `provena_worker` | Record the answer, its cost and the proposals, and write the agent's exclusions.                                 |
| `private.note_autonomous_sourcing_target_list_answer`      | `provena_worker` | Write what became of the answer, as counts and paths, once the run has settled. The first write wins.            |
| `private.begin_autonomous_sourcing_proposal_lookup`        | `provena_worker` | Write the dispatching lookup after the gates.                                                                    |
| `private.record_autonomous_sourcing_target_lookup`         | `provena_worker` | Record a lookup. Shared with the cycle.                                                                          |
| `private.queue_autonomous_sourcing_target_list_build`      | none             | The single writer of a build event.                                                                              |

The request door refuses with `actor_forbidden`, `invalid_request`, `role_not_found`,
`role_inactive`, `not_enabled`, `paused`, `role_brain_not_approved`, `company_brain_missing`,
`seniority_band_missing`, `monthly_cap_reached` and `idempotency_conflict`, writing nothing.
The refusals from `role_inactive` to `monthly_cap_reached` are the answers of
`private.autonomous_sourcing_target_list_build_blocker`, which also tells the page whether Refresh
is allowed. It names a missing seniority band of the approved Role Brain version after a missing
Company Brain. The build read of a deployed build reads that blocker, and the outcome of a first cycle the band refused, as `company_brain_missing`; the request door answers it as it is. A request made while a build runs answers `running` whatever the cap says. The scope
is `autonomous_sourcing.target_list:<role id>`, shared with the Add company door.

Lock order for the terminal doors is Company for share, Role for no key update, build, job run,
lookup, proposal, target. A cycle lock comes before a target or search lock.

## Spend

The agent call holds a reserve against the Role's monthly cap before its cost is known. It is
charged whenever the cost is unpriced, unknown or lost to a crash. `private.autonomous_sourcing_month_spend_micro_usd`
sums the month's cycle costs, the cost of lookups that belong to no cycle (Member checks and
recommended proposals) and the agent cost of the month's builds, so a build counts before the first
cycle exists. `private.autonomous_sourcing_role_inflight_micro_usd` adds the reserve and the lookups in
flight. The request, research and lookup doors refuse when spend plus in-flight plus one more call passes the cap.

## Function

`build-autonomous-sourcing-target-list-v1` has three retries for crashes only. Concurrency is four
overall and one per Role. The research step is one `step.run`, so the claim token and the Brain text
never leave a step. Step outputs, events and logs hold identifiers, codes and counts. `onFailure` waits
through a live lease, then dead-letters the build.

## Web

The Companies page shows a List build panel with one status region and a Refresh button. The
sentence says whether the build runs, was built (with counts) or failed (with the reason in words),
and what the first cycle did. An empty list says a build is in progress or failed. A failed read is an alert
beside the list, never a hidden list. `refreshAutonomousSourcingTargetListAction` accepts `roleId` and
`idempotencyKey`, checks the active Member and wakes the dispatcher on `requested`.

## Known gaps

- A build runs the agent once. A Member's Refresh is the only retry after a provider failure.
- An entry dropped while reading the answer (an unusable name, a repeated company, one past a limit) is counted in `answer_detail_json`, not stored. The proposals table keeps only the entries that stood, and the anti-patterns that were not sent.
- A cycle that queues an `inputs_changed` build runs on the list it has. The next cycle reads the new list.
- New approvals do not queue a build. The companies a Member liked reach the agent on the next Refresh or `inputs_changed` build.
