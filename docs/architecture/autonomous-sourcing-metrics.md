# Autonomous sourcing metrics

The Metrics tab of a Role and the page across Roles show how well the review queue works: the
share of the results Members were shown that they approved, by cycle, judge verdict, company group
and market signal, the judge rejections a sample of Members saw, and how long Members take to
decide. Every figure is computed on read from rows that exist, as of a time, over a window and for
one split. Nothing is stored. The queue, the sample and the decisions are in
[autonomous-sourcing-review.md](autonomous-sourcing-review.md), the cycle rows the figures agree
with in [autonomous-sourcing-activity.md](autonomous-sourcing-activity.md).

## Flow

1. A Member opens `/beta/autonomous-sourcing/[roleId]/metrics` or `/beta/autonomous-sourcing/metrics`.
   The pages are `apps/web/src/app/(workspace)/beta/autonomous-sourcing/[roleId]/metrics/page.tsx`
   and `apps/web/src/app/(workspace)/beta/autonomous-sourcing/metrics/page.tsx`. `?window=` and
   `?split=` choose the window and the split, and a value that is not one of the choices reads as
   the default, which is 90 days and no split.
2. The loader `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-metrics-data.ts` calls
   `private.load_autonomous_sourcing_review_metrics` through the web runtime, as of the time of the
   request.
3. The repository decodes the answer with exact keys and closed sets and checks the sums below.
   A result that fails a check is a failed read. The page then says the figures are unavailable and
   draws no table, never a smaller number or a zero.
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

| Figure     | Rule                                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rate       | Approved of decided, shown only from 10 decided (`autonomousSourcingReviewMetricsMinDecisions`). Below that the page shows the count and the 10 needed, never a percentage.           |
| Coverage   | Decided of shown, always shown beside a rate.                                                                                                                                         |
| By cycle   | One Role: each cycle in scope, newest first. Every Role: each cycle number, oldest first, with how many Roles ran one. At most 100 rows, and the page says when it is cut.            |
| By verdict | The strong and the maybe results, two rows always.                                                                                                                                    |
| By group   | `target_companies.source_group` of the result's company, four rows always, in the domain's order.                                                                                     |
| By signal  | `searches.market_signal_kinds` of the result's search: one row for each of the ten kinds, `none` for an empty array and `untracked` for null. A search with several kinds is in each. |
| Time       | The median and the slowest tenth of the dwell time of each queue result's original decision, over those that have one. Never a mean. Shown only from 10 dwell times.                  |
| By Role    | Across Roles, each Role with a cycle in scope, with its queue and sample counts, the most decided first, at most 500. These counts are not split.                                     |

The signal rows overlap, so the page shows no total for them and says why. The company group is the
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

| Door                                              | Runtime | Purpose                                                                                                           |
| ------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------- |
| `private.load_autonomous_sourcing_review_metrics` | web     | The pages' read. `loaded`, `actor_forbidden`, `invalid_request` and `role_not_found`.                             |
| `private.autonomous_sourcing_review_metric_rows`  | none    | One row for each shown result in scope, with the attributes the figures group by. A helper that no role can call. |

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

| Layer       | File                                                                                          |
| ----------- | --------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/review-metrics.ts`                                   |
| Application | `packages/application/src/autonomous-sourcing-review-metrics.ts`                              |
| Repository  | `packages/database/src/autonomous-sourcing-review-metrics-repository.ts`                      |
| Migration   | `supabase/migrations/20261124163534_autonomous_sourcing_review_metrics.sql`                   |
| Loader      | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-metrics-data.ts`               |
| View model  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-metrics-view-model.ts`         |
| Screen      | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-metrics-screen.tsx` |
| Catalogue   | `scripts/database/autonomous-sourcing-review-metrics-catalogue.test.ts`                       |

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
- The table by Role is not split.
