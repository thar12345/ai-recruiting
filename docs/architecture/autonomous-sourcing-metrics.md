# Autonomous sourcing metrics

The Metrics tab of a Role and the page across Roles show three things: how well the review queue
works, what an approved candidate cost, and what came of the approved candidates. Review quality is
the share of the results Members were shown that they approved, by cycle, judge verdict, company
group and market signal, the judge rejections a sample of Members saw, and how long Members take to
decide. Every figure is computed on read from rows that exist, as of a time, over a window and, for
review quality, for one split. Nothing is stored. The queue, the sample and the decisions are in
[autonomous-sourcing-review.md](autonomous-sourcing-review.md), the cycle rows the figures agree
with in [autonomous-sourcing-activity.md](autonomous-sourcing-activity.md).

## Flow

1. A Member opens `/beta/autonomous-sourcing/[roleId]/metrics` or `/beta/autonomous-sourcing/metrics`.
   The pages are `apps/web/src/app/(workspace)/beta/autonomous-sourcing/[roleId]/metrics/page.tsx`
   and `apps/web/src/app/(workspace)/beta/autonomous-sourcing/metrics/page.tsx`. `?window=` and
   `?split=` choose the window and the split, and a value that is not one of the choices reads as
   the default, which is 90 days and no split.
2. The loader `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-metrics-data.ts` calls
   `private.load_autonomous_sourcing_review_metrics` and `private.load_autonomous_sourcing_outcome_metrics`
   side by side through the web runtime, as of the same time. Each read fails on its own.
3. Each repository decodes its answer with exact keys and closed sets and checks the sums below.
   A result that fails a check is a failed read. The page then says that section is unavailable and
   draws no table, never a smaller number or a zero. A failed outcome read leaves the review
   figures, and a failed review read leaves the cost and outcome sections.
4. Across Roles the loader also reads the Role titles from the Beta home read. That read fails
   on its own: the figures stay and the table by Role says its names are unavailable. A Role the
   home does not list, because it is inactive or past the cut of that list, is shown as a Role not
   listed and has no link.

## Definitions

A scope is a Role or every Role, an as-of time T and a window of 30, 90 or 365 days or all of
them. All of the figures below follow from these rules.

| Term             | Definition                                                                                                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cycles in scope  | Cycles made at or before T and, with a window, after T minus the window's days of 24 hours. The cycle is the one of the result's latest judged judgement made at or before T.             |
| Queue-shown      | A result whose latest judged judgement is strong or maybe.                                                                                                                                |
| Sample-shown     | A result with `reject_sample` whose latest judged judgement is no and whose cycle drew its sample at or before T (`reject_sample_drawn_at`).                                              |
| Current decision | The result's decision made at or before T that no decision made at or before T supersedes. A replaced decision counts once, as its replacement, and as the first one when T is before it. |
| shown            | The results in the set.                                                                                                                                                                   |
| decided          | The shown results that have a current decision.                                                                                                                                           |
| approved         | The decided results whose current decision is an approval.                                                                                                                                |

The queue and the sample are never added together. The sample is reported on its own and never
enters the cycle, verdict, group, signal or time figures.

| Figure     | Rule                                                                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rate       | Approved of decided, shown only from 10 decided (`autonomousSourcingReviewMetricsMinDecisions`). Below that the page shows the count and the 10 needed, never a percentage.                             |
| Coverage   | Decided of shown, always shown beside a rate.                                                                                                                                                           |
| By cycle   | One Role: each cycle in scope, newest first. Every Role: each cycle number, oldest first, with how many Roles ran one. At most 100 rows, and the page says when it is cut.                              |
| By verdict | The strong and the maybe results, two rows always.                                                                                                                                                      |
| By group   | `target_companies.source_group` of the result's company, four rows always, in the domain's order.                                                                                                       |
| By signal  | `searches.market_signal_kinds` of the result's search: one row for each of the fourteen company-wide kinds, `none` for an empty array and `untracked` for null. A search with several kinds is in each. |
| Time       | The median and the slowest tenth of the dwell time of each queue result's original decision, over those that have one. Never a mean. Shown only from 10 dwell times.                                    |
| By Role    | Across Roles, each Role with a cycle in scope, with its queue and sample counts, the most decided first, at most 500. These counts are not split.                                                       |

The signal rows overlap, so the page shows no total for them and says why. There are sixteen rows. `function_shrinking` has none,
because a signal that names a function is never recorded on a search, so a company whose only live signal names a team is
recorded with no kinds and counts as `none`. The same holds for a leadership arrival of a function, so the `leadership_arrival` row
counts chief executive arrivals only. `recent_raise` and `hiring_slowdown` have rows that count only searches dispatched after they existed. The company group is the
group the company was added under: nothing updates it afterwards, it equals the persona's
`sourceGroup`, and a source added later does not change it.

A drawn result that the redaction pass releases leaves the sample, so the sample's shown count can
fall. A decided result is never released.

## Splits

One dimension at a time, chosen with `split`. Each group holds the figures above for its own cycles,
and the groups' queues and samples add up to the totals, which the repository checks across Roles.
A cycle judges only after it pins its judge prompt, so every shown result is in a judge prompt group.
When a judge prompt split has no group, because no cycle in scope pinned a prompt, the page says
there is nothing to split instead of drawing a table of zeros. Every cycle has a settings version,
so the repository refuses a settings split of cycles in scope that has no group.

| Split          | Group key                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------- |
| `none`         | One group.                                                                                                |
| `judge_prompt` | `cycles.judgement_prompt_version_id` with its `version_number`. A cycle that judged nothing has no group. |
| `policy`       | `cycles.policy_version_id` with its `version_number`. A change to the settings makes a new version.       |

Every operator change to the settings writes a new immutable policy version and each cycle pins one
(see [autonomous-sourcing-policy.md](autonomous-sourcing-policy.md)), so the settings version alone
names the settings a cycle ran under and there is no override key. Groups are listed newest version
first.

## Doors and authority

| Door                                               | Runtime | Purpose                                                                                                           |
| -------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------- |
| `private.load_autonomous_sourcing_review_metrics`  | web     | The pages' read. `loaded`, `actor_forbidden`, `invalid_request` and `role_not_found`.                             |
| `private.autonomous_sourcing_review_metric_rows`   | none    | One row for each shown result in scope, with the attributes the figures group by. A helper that no role can call. |
| `private.load_autonomous_sourcing_outcome_metrics` | web     | The cost and outcome read. The same four outcomes and no split. Described under Cost per approved.                |

The door is `stable`, takes no lock and reads one snapshot, so it waits for nothing and nothing waits
for it. It writes no audit, outbox or idempotency row. An active Member may read any Role's figures,
as any may switch any Role. The door checks the actor first, then the request (a window of 30, 90
or 365 days or none, one of the three splits, a time), then that the Role exists.

## Privacy

The document holds counts, version identifiers and numbers, cycle and Role identifiers and
millisecond amounts. It holds no person, result, decision, judgement or snapshot identifier, no name,
note, quick pick, judge reason or evidence. The helper selects none of those columns, and the
pgTAP suite `supabase/tests/353_autonomous_sourcing_review_metrics.test.sql` searches every document
for seeded names, notes, reasons and identifiers.

## Components

| Layer       | File                                                                                                                                      |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/review-metrics.ts`                                                                               |
| Application | `packages/application/src/autonomous-sourcing-review-metrics.ts`                                                                          |
| Repository  | `packages/database/src/autonomous-sourcing-review-metrics-repository.ts`                                                                  |
| Migration   | `supabase/migrations/20261124163534_autonomous_sourcing_review_metrics.sql`                                                               |
| Domain      | `packages/domain/src/autonomous-sourcing/outcome-metrics.ts`                                                                              |
| Application | `packages/application/src/autonomous-sourcing-outcome-metrics.ts`                                                                         |
| Repository  | `packages/database/src/autonomous-sourcing-outcome-metrics-repository.ts`                                                                 |
| Migration   | `supabase/migrations/20261125001916_autonomous_sourcing_outcome_metrics.sql`                                                              |
| View model  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-outcome-metrics-view-model.ts`                                             |
| Sections    | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-cost-per-approved.tsx`, `autonomous-sourcing-outcome-rates.tsx` |
| Catalogue   | `scripts/database/autonomous-sourcing-outcome-metrics-catalogue.test.ts`                                                                  |
| Loader      | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-metrics-data.ts`                                                           |
| View model  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-metrics-view-model.ts`                                                     |
| Screen      | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-metrics-screen.tsx`                                             |
| Catalogue   | `scripts/database/autonomous-sourcing-review-metrics-catalogue.test.ts`                                                                   |

## Cost per approved

Both pages carry a section that compares the engine with chat-driven sourcing on the same Roles.
It reads `private.load_autonomous_sourcing_outcome_metrics`, which takes a Role or every Role, a time
and a window of 30, 90 or 365 days or none, and no split. Across Roles the Roles are those with a
cycle in the window; for one Role the Role itself, whether or not it ran a cycle. Costs and labels
are read as they are now, not as of T.

Every cost has three numbers: charged (what the monthly cap counted), known (the cost the provider
reported or the application calculated) and unknown (the paid calls whose cost is not known). A
headline figure divides the known cost, so it is a floor and never a bill. The count of unknown
costs is shown beside every amount, a cost with nothing known reads Unknown and never nothing,
and approvals under 10 add a note but keep the figure.

| Side   | Figure                 | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------ | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engine | Search and judging     | The sum of `private.autonomous_sourcing_cycle_spend` over the cycles in the window, divided by the current approvals of `private.autonomous_sourcing_review_metric_rows`, the reject sample included. A call in flight is unknown.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Engine | Including set-up       | The same plus the Role's spend outside cycles in the window: target list builds with their proposals' lookups, Member company checks and learning runs, from `private.autonomous_sourcing_spend_parts_between`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Engine | Replay                 | `private.autonomous_sourcing_replay_spend_between`, a line of its own that is part of neither figure. It counts the judge replays that have a batch of the Role, by the time each was requested, with the charged, known and unknown parts of their cost, a learning replay's learning attempts and a fit replay's calls included, and answers one row of zeros when there are none. The all-Roles total counts a replay that spans Roles once, through `private.autonomous_sourcing_replay_count_between`, and adds the cost parts. See [autonomous-sourcing-judge-replay.md](autonomous-sourcing-judge-replay.md) and [autonomous-sourcing-fit-judge-replay.md](autonomous-sourcing-fit-judge-replay.md). |
| Chat   | Search and judging     | The stored `sourcing_runs.cost_micro_usd` of the Exa runs in the window, plus the calculated AI runs of their judgement batches, per distinct approved candidacy of origin `sourcing` on a result of those runs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Chat   | Including conversation | Added for a Role that ran Exa only: legacy chat turns and agent chat turns whose Role at turn start is the Role, with their company lookups, per approval on that Role's Exa runs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

`private.autonomous_sourcing_spend_parts_between` has the rules and the columns of
`private.autonomous_sourcing_month_spend_parts` for its three sources and a start that is exclusive,
so over the current UTC month it equals them. A search run of the Role is a `crust_search` or an
`exa_search` run (`private.is_search_run_source`). A Crustdata run has no dollar cost, so a Role is
`exa_only`, `partly_crustdata`, `crustdata_only` or has `no_chat_runs`. A Role that ran Crustdata
only reads Not comparable on both chat figures. A Role that ran both compares the Exa runs and reads
Not comparable for the conversation. An approval is current when no review action made at or before T
supersedes it, so an approval switched to a rejection before T is not counted. Approvals on Crustdata
runs are returned for context and divided by nothing.

A judge attempt is found through its AI run key `<evaluation job>:<batch index>:<attempt>`, so an
attempt whose run is missing, still processing, unpriced, unknown or from before costs were recorded
is unknown. An agent turn has no Role of its own. Its Role is the one of the latest
`agent.conversation_focus_set` audit at or before the turn's start, or the conversation's own Role
when it never changed focus. A turn whose focus cannot be rebuilt is counted as unattributed and is
in no cost.

Across Roles the chat figures add the numerators and the approvals of the Roles that have them. The
conversation figure adds only the Exa-only Roles, and the document carries those Roles' own approvals
and search figures beside it. A row for each Role, the most approved first and at most 500, repeats
the same document for that Role. The repository checks that the Roles add up to the totals, that a
known cost is no more than the cost counted for it, that nothing is costed or approved on a run that
does not exist and that a Role's comparability agrees with its runs.

## After approval

For each candidacy origin (`sourcing`, which includes imports, and `autonomous_sourcing`) the section
counts the candidacies of the Roles in scope approved in the window and not rejected since: the first
`cpl_approved` state event at or before T falls in the window and the latest state event at or before
T is not `cpl_rejected`.

| Count      | Rule                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contacted  | The candidacy has a campaign membership whose `first_sent_at` is at or before T. That column is email only.                                             |
| Replied    | Contacted, with a `replied` state event at or before T.                                                                                                 |
| Interested | Replied, and the candidacy's latest matched triage conversation is labelled interested. The latest is the one with the greatest `last_inbound_at`.      |
| Label      | The source of the label is `replies.current_label_source` of that conversation's latest reply: the classifier (`ai`) or a Member. Otherwise unlabelled. |

The label split of the replied candidacies and of the interested ones always adds up. Contacted of
approved is shown as a rate from 10 approved, and replied and interested of contacted from 10
contacted (`autonomousSourcingOutcomeMetricsMinSample`); below that the page shows the counts and the
10 needed. Labels depend on whether the reply classifier is switched on; without it only Members
label. The helper `private.candidacy_outcome_metric_rows` returns no candidacy, person or
conversation identifier.

The document holds counts, micro-dollar amounts, Role identifiers and closed codes. The pgTAP suite
`supabase/tests/354_autonomous_sourcing_outcome_metrics.test.sql` proves every figure against seeded
rows, parity with the cycle spend, the month parts and the approvals of the cycle rows, and that no
seeded identifier, name or text is in any document.

## Agreement with the cycle rows

For every cycle, as of a time after its last decision, the queue-shown results are
`cycles.queued_count`, the sample-shown results are what `private.autonomous_sourcing_cycle_decision_counts`
calls `reject_samples`, and the queue and the sample together have the approvals and the decisions
that helper counts. The queue's decided and approved counts are `decided_non_sample` and
`approved_non_sample` of `private.autonomous_sourcing_cycle_review_counts`, which the low approval
pause reads. A decision is attributed to the cycle of its judgement and a result is judged once, so
the cycle of the result's latest judged judgement is the cycle of each of its decisions. The pgTAP
suite proves each equality per cycle.

## Known gaps

- The dwell time is measured in the browser while a card is open and stops at one hour, so a tab left
  open raises it. A decision changed from the decided list sends no dwell time.
- A cycle's status is its current status, not its status at T.
- Cross-Role figures mix Roles with different briefs.
- The helper reads every result of the Role, or of every Role, whatever the window, and filters by
  the cycle of each result's latest judged judgement afterwards, so a short window does not narrow
  the scan. The read adds no index for it.
- The table by Role is not split, and neither are the cost and outcome sections.
- The search cost of chat-driven sourcing is the stored amount, which may include the list price of a
  page the provider reported no cost for, and nothing separates the two.
- AI cost is recorded from 13 November 2026 and a failed call is recorded with no amount, so earlier
  chat attempts and failed calls are unknown or missing.
- A reply whose pipeline transition was illegal writes no `replied` event and is not counted as
  replied. Contact is email only, so a candidate reached only on LinkedIn is not contacted.
- Labels are the current ones, not those at T.
- Persona drafting is in the engine's search and judging, and chat drafting is in the conversation.
- A conversation that changed focus after a turn started can leave that turn unattributed.
