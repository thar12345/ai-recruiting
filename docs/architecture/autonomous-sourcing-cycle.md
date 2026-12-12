# Autonomous sourcing cycle

A Member starts one cycle for a Role from its Beta page. The engine turns the
target companies of the Role's approved Role Brain into a list of identified
companies, looking each new one up once in Exa, and shows the list read-only.
The persona agent then writes a search persona for each planned company, see
[autonomous-sourcing-personas.md](autonomous-sourcing-personas.md), and one capped
Exa search runs for each persona, see
[autonomous-sourcing-searches.md](autonomous-sourcing-searches.md). A judge then
reads each stored profile against the Role Brain, see
[autonomous-sourcing-judgement.md](autonomous-sourcing-judgement.md), and the cycle
ends after the judging. The switch, the engine tables and the policy row are in
[autonomous-sourcing.md](autonomous-sourcing.md).
A Role in the `role_personas` mode has its rounds run by a second function, which shares the target and stage
steps of this page. See [autonomous-sourcing-persona-cycle.md](autonomous-sourcing-persona-cycle.md).

## Flow

1. The Role title on `/beta/autonomous-sourcing` links to
   `/beta/autonomous-sourcing/[roleId]`. `apps/web/src/app/(workspace)/beta/autonomous-sourcing/[roleId]/layout.tsx`
   draws the header, the cycle panel and the nav around each page.
   `.../[roleId]/page.tsx` redirects to `.../review`. The Companies tab is
   `.../companies/page.tsx`, which reads `private.load_autonomous_sourcing_target_list`.
2. The Start cycle button posts the Role id and a new idempotency key to
   `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-cycle-actions.ts`.
   The button reads Run next cycle now once a cycle has run since the switch. The action
   calls `private.request_autonomous_sourcing_cycle_v2`, which refuses with
   `too_few_decisions` or `waiting_for_learning` before it reaches
   `private.request_autonomous_sourcing_cycle`, then `scheduleCommittedOutboxWake` after the
   commit. See [autonomous-sourcing-advance.md](autonomous-sourcing-advance.md).
3. One transaction writes the outbox event, the job run, the `queued` cycle, one
   `autonomous_sourcing.cycle_requested` audit row and a 24 hour idempotency
   record. The cycle pins the current policy version and the Role Brain's
   `latest_approved_version_id`, and its `learnings_version_id` is the Role's current
   learnings version, null when there is none. The target list build's cycle door
   pins it the same way; see
   [autonomous-sourcing-learning-agent.md](autonomous-sourcing-learning-agent.md).
4. `dispatch-outbox-v1` publishes `provena/autonomous-sourcing-cycle.requested.v1`.
   `apps/workflows/src/inngest/run-autonomous-sourcing-cycle.ts` runs
   `check-persona-prompt`, `pin-judgement-prompt`, up to four
   `build-target-list-<round>` steps, up to six `write-personas-<round>` steps, up
   to 20 `run-searches-<round>` steps, up to 40 `judge-results-<round>` steps, then
   `finalize-cycle`.
5. Each round claims the cycle, looks up the companies still waiting, and releases
   the claim. `finalize-cycle` claims again and ends the cycle `completed`. With no
   active persona prompt, or no active judge prompt to pin, the job runs
   `finalize-cycle` straight after the check, with no lookup.
6. The panel calls `router.refresh()` every five seconds while the cycle is
   `queued`, `planning`, `searching`, `judging` or `reviewing`.

## Components

| Layer           | File                                                                                                                                                                                                                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain          | `packages/domain/src/autonomous-sourcing-company-match.ts`                                                                                                                                                                 |
| Contract        | `packages/contracts/src/outbox-events.ts`                                                                                                                                                                                  |
| Application     | `packages/application/src/autonomous-sourcing-cycle.ts`                                                                                                                                                                    |
| Adapter         | `packages/database/src/autonomous-sourcing-cycle-repository.ts`, web and worker runtimes separately                                                                                                                        |
| Migration       | `supabase/migrations/20261119192931_autonomous_sourcing_cycle_targets.sql`, `supabase/migrations/20261120142206_autonomous_sourcing_target_list.sql`                                                                       |
| Workflow        | `apps/workflows/src/inngest/run-autonomous-sourcing-cycle.ts`                                                                                                                                                              |
| Web loader      | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-role-data.ts`                                                                                                                                               |
| Companies read  | `packages/application/src/autonomous-sourcing-target-list.ts`, `packages/database/src/autonomous-sourcing-target-list-repository.ts` and `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-companies-data.ts` |
| Web action      | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-cycle-actions.ts`                                                                                                                                           |
| Cycle panel     | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-cycle-panel.tsx`                                                                                                                                 |
| Company list    | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-company-list.tsx`                                                                                                                                |
| Exa lookup port | `packages/application/src/sourcing-company-lookup-port.ts`, composed in `apps/workflows/src/lib/exa-sourcing-search.ts`                                                                                                    |
| Shared step     | `packages/application/src/autonomous-sourcing-company-confirmation.ts`, also run for a Member's added company                                                                                                              |

## Start blockers

`private.autonomous_sourcing_cycle_blocker` returns the first that applies. The
request door and `private.load_autonomous_sourcing_role` both call it, so the
button and the command agree. The door refuses with the code and writes nothing.

| Order | Code                      | Condition                                                                                                                                                      |
| ----- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `not_enabled`             | No settings row, or `enabled` is false.                                                                                                                        |
| 2     | `paused`                  | `pause_reason` is set.                                                                                                                                         |
| 3     | `role_inactive`           | The Role is not `active`, or the Role or its Company is archived.                                                                                              |
| 4     | `role_brain_not_approved` | `current_version_id` is null or differs from `latest_approved_version_id`.                                                                                     |
| 5     | `company_brain_missing`   | The Company Brain has no current version.                                                                                                                      |
| 6     | `client_stage_unknown`    | The Company has no recorded headcount, round or total funding. The first door reads this as `company_brain_missing` for a build that does not know the code.   |
| 7     | `seniority_band_missing`  | The approved Role Brain version has no `seniority_band_json`. The old-name doors read this as `company_brain_missing` for a build that does not know the code. |
| 8     | `cycle_active`            | A cycle of the Role is not `completed` or `failed`.                                                                                                            |
| 9     | `sourcing_search_active`  | A Crust or Exa search run of the Role is `queued`, `running`, `evaluating` or `partially_completed`.                                                           |
| 10    | `monthly_cap_reached`     | This UTC month's spend plus one lookup would pass the Role's cap.                                                                                              |
| 11    | `no_target_companies`     | The approved version has no non-blank `target_company` item, no company of another group is `queued` and not excluded, and no market company could be added.   |

The request door adds `actor_forbidden`, `invalid_request`, `role_not_found`,
`idempotency_conflict`, `replayed` and `requested`. It locks the Company, the
Role, the Role Brain and the Company Brain in the order the switch does, so a
request cannot race a switch-off. A unique violation on
`autonomous_sourcing_cycles_one_open_key` rolls back the three inserts and answers
`cycle_active`.

## Data

| Table                                            | Change                                                                                                                                                                                                                                                          |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.autonomous_sourcing_cycles`                 | `role_brain_version_id`, `job_run_id` (unique), `stop_reason`, set only on a `completed` cycle, `personas_planned_at`, and `reject_sample_drawn_at`, set once when the cycle ends and its reject sample is drawn.                                               |
| `app.autonomous_sourcing_target_companies`       | `source_text`, `source_key`, `mentioned_in_role_brain_version_id` and `status_reason`. A mentioned company has all three source columns, and no other group has any. `pinned_at`, `removed_at` and the Member who made each, set only by the target edit doors. |
| `app.autonomous_sourcing_target_company_sources` | One row per target company and group that lists it: `source_group`, the `reason` shown, the `ordinal` within the group and `last_seen_at`. A mentioned row points at its Role Brain item and no other group does.                                               |
| `app.autonomous_sourcing_company_lookups`        | One row per intent to look a company up. Status `dispatching`, `resolved`, `unresolved`, `failed`, `ambiguous`, `interrupted` or `not_sent`. Carries cost and a closed code. `cycle_id` is null for a Member company's check.                                   |
| `app.job_runs`                                   | `job_runs_autonomous_sourcing_cycle_shape_check`: bulk lane, subject `autonomous_sourcing_cycle`, one attempt, an outbox event, a claim token exactly while `processing`.                                                                                       |

`status_reason` is `no_match`, `lookup_failed`, `lookup_ambiguous`,
`lookup_interrupted`, `query_refused` or `duplicate_company`, and only a
`not_found` or `dropped` company has one. `source_key` is the sha256 of the
item text after NFKC, whitespace collapse and lower-casing. Three constraints
carry the design:

- A company that is `queued`, `searching` or `exhausted` has a provider company
  id. A company the provider did not identify is never searched.
- `autonomous_sourcing_target_companies_mentioned_key` is unique per Role and
  `source_key`, so one item text is one company per Role across cycles.
- `autonomous_sourcing_company_lookups_target_key` allows one lookup per company
  that is not `not_sent`, ever.

## Claim and target build

`private.claim_autonomous_sourcing_cycle` returns `not_found`, `stale` (the cycle
or job run ended), `busy` (a live lease, with its end) or `claimed`. The lease is
660 seconds, longer than the workflows route's `maxDuration`, so a live step
cannot outlive it.

A claim over a lapsed lease first settles every `dispatching` lookup, every
`drafting` persona attempt and every `dispatched` search of the cycle as
`interrupted`. The claim takes a cycle that is `queued`, `planning` or
`searching` or `judging`, so the final step can claim a cycle that judged. The first claim moves the cycle from `queued` to `planning`,
sets `started_at` and builds the targets. It reads only the pinned version's
`target_company` items, in `ordinal` order.

- An item is normalized and skipped when blank. Items with the same key keep the
  first. At most 50 are read.
- A key the Role already holds is reused: its row is re-pinned to this version
  and re-ranked, and it is not looked up again. The upsert changes only the
  version, the rank, the lock version and the update time, so a Member's pin or
  removal survives every later cycle.
- A new key is inserted as a `mentioned` company `pending_lookup`.
- The claim returns the pinned version's companies that are `pending_lookup`, not
  removed, not covered by an active Role exclusion, and have no lookup other than
  `not_sent`, each with the text to send, at most 200 characters. A removed or
  excluded company is never looked up.
- `private.begin_autonomous_sourcing_target_lookup` answers `not_found` for a company
  an exclusion covers and writes no lookup row, so an exclusion made after the claim
  still stops the paid call. The worker treats `not_found` as handled. See
  [autonomous-sourcing-exclusions.md](autonomous-sourcing-exclusions.md).
- When no build has read the pinned Role Brain version, the Company Brain's current version
  and the Role's current job description, the claim queues an `inputs_changed` build. The cycle
  runs on the list it has. See [autonomous-sourcing-target-list-build.md](autonomous-sourcing-target-list-build.md).
- The claim adds the market companies that fit the Role through `private.select_market_target_companies`, once, in the
  same step. Before it writes any target in that step it holds the Company for share and the Role for no key update, after
  the cycle and its job run, as the dispatch door does and a build merge does, so the two never insert targets of one Role
  together. They are `queued` targets of the `market` group, so the planner takes them through the same order and
  caps. See [market-signals.md](market-signals.md).
- The claim then calls `private.record_autonomous_sourcing_mentioned_sources`,
  which rebuilds the same item list and upserts one `mentioned` source per target
  the version lists. The reason is the item text, the ordinal is the place in the
  list, and a later version rewrites the row instead of adding one.

A newer Role Brain draft or approval never changes what a cycle reads. A company
the newer version drops stays pinned to the older version.

## Companies page

`private.load_autonomous_sourcing_target_list` returns `loaded`, `actor_forbidden`
or `role_not_found`, and writes nothing. It lists the companies in the scope the
persona planner uses: a company the Role Brain named, for the latest cycle's
version, and every company of another group. With no cycle the list is empty.

- The order is `private.autonomous_sourcing_target_order`: pinned companies first
  by `pinned_at`, oldest first, then the mentioned group, then queue-first companies
  (a strong market signal arrived after the Role listed the company and its search
  has not been dispatched since), then the best group that lists the company
  (`mentioned`, `member`, `recommended`, `market`), then the smoothed approval,
  then inside the market group the fresh openness score, then the place in that
  group, then the id. A removed or excluded company sorts after every other. A company
  with no source row sorts last among the rest and is never hidden. The persona
  planner reads the same function, so the page and the plan cannot disagree.
  A market company reads as the sentence "Same industry as this Role's companies"
  and the industries it shares.
- At most 200 companies are returned, with `truncated` when more qualify. Each
  carries its position, name, domain, status, status reason, `excluded`,
  `pinned`, `lock_version`, its sources (best group first) and its newest search
  with the cycle number.
- The page words each status in text: removed, not identified (with the reason),
  awaiting lookup, not searched, searching, searched with a profile count, or the
  last search did not finish. A `not_sent` search reads as not searched.
- The empty states are no cycle yet, autonomous sourcing off, a build in progress, a failed
  build with nothing listed, and a cycle that listed nothing. The Companies page also shows the
  latest build and Refresh; see [autonomous-sourcing-target-list-build.md](autonomous-sourcing-target-list-build.md). With the switch off and a list, a note shows above the table. A
  failed read is an alert and never an empty list, and a Role that does not exist
  or an id that is not a UUID is the not-found page.
- `private.load_autonomous_sourcing_role` still returns `targets_json`, so a build
  that reads it keeps working. The web reads the list from the new door.
- The market side of each company is a separate read, `private.load_autonomous_sourcing_target_market_signals`,
  keyed by the listed target ids. Each row holds a disclosure whose button counts the live signals and never shows the
  score, which is drawn only in the open panel beside the signals. A failed read is one alert above the list and no
  company loses its row. See [market-signal-screens.md](market-signal-screens.md).

## Lookup fence

`runAutonomousSourcingTargetStep` in `packages/application/src/autonomous-sourcing-cycle.ts`
handles each company through `confirmAutonomousSourcingTargetCompany`, the step a Member's
added company shares ([autonomous-sourcing-member-companies.md](autonomous-sourcing-member-companies.md)),
in this order.

1. Text that mentions age or gender (`textMentionsProtectedAttribute`) is never
   sent. The begin door marks the company `not_found` with `query_refused`.
2. Wait for the shared Exa gate through `database.admitExaCompanyLookup`: at most
   five tries, never waiting more than two seconds at a time. A gate that stays
   busy yields the step.
3. `private.begin_autonomous_sourcing_target_lookup` checks the claim and lease
   (`stale`), that the company is waiting with no lookup (`already_dispatched`),
   the switch and pause (`not_enabled`), the Role (`role_inactive`), the cycle cap
   (`cycle_cap_reached`) and the monthly cap (`monthly_cap_reached`). It writes
   the `dispatching` lookup. Each dispatching lookup holds the standard price
   against both caps.
4. One Exa call runs outside any transaction, with `numResults` 5 and a 30 second
   deadline.
5. `private.record_autonomous_sourcing_target_lookup` settles the lookup. It is
   not fenced by the claim, because the provider was paid.

The result decides the company.

| Result                                               | Lookup        | Company                                                                         |
| ---------------------------------------------------- | ------------- | ------------------------------------------------------------------------------- |
| Accepted, a returned company is named in the text    | `resolved`    | `queued` with provider id, name and domain, or `dropped` as `duplicate_company` |
| Accepted, none is named                              | `unresolved`  | `not_found`, `no_match`                                                         |
| Failed after it reached the provider                 | `failed`      | `not_found`, `lookup_failed`                                                    |
| Ambiguous (a lost response)                          | `ambiguous`   | `not_found`, `lookup_ambiguous`                                                 |
| Refused before the provider, or a provider-wide stop | `not_sent`    | Still `pending_lookup`, looked up by a later cycle                              |
| A crash left it `dispatching`                        | `interrupted` | `not_found`, `lookup_interrupted`                                               |

`matchMentionedCompany` names a returned company when its name, minus trailing
legal words, is a run of whole words in the text, or its domain is written in
it. Only rows with a provider id of at most 64 characters and a canonical name
are candidates. A record that throws propagates, so the lookup stays
`dispatching` and the next claim after the lease interrupts it. A company is
never sent twice.

A rate limit records an Exa cooldown and stops with `provider_rate_limited`. No
key, an unavailable or timed-out provider, or a gate that is unavailable stops
with `provider_unavailable`. A refused credential, exhausted credit or missing
entitlement calls `private.fail_autonomous_sourcing_cycle`, which fails the cycle.

A company that resolves and that no other target holds is also tracked as a market company when
its Role is switched on, as the last lock the record door takes. See
[market-signals.md](market-signals.md).

## Cost and caps

- A lookup's cost is the provider's `costDollars.total` when reported, else
  7,000 micro-dollars for an accepted or ambiguous call (`private.exa_variant_price_micro_usd`
  for five results) and zero for a call never sent. `cost_reported` says which.
- The cost is added to `autonomous_sourcing_cycles.cost_micro_usd` when the
  lookup is recorded. An interrupted lookup is charged 7,000. A late answer with a
  reported cost replaces that charge, and the cycle gets the difference.
- The cycle cap is the pinned policy's `cycle_cap_micro_usd`. The monthly cap is
  `autonomous_sourcing_settings.monthly_cap_micro_usd`, else the policy's
  `monthly_role_cap_micro_usd`. A Member sets it from the Activity page, which
  also shows what each cycle cost and how much of the cost is unknown; see
  [autonomous-sourcing-activity.md](autonomous-sourcing-activity.md).
- `private.autonomous_sourcing_month_spend_micro_usd` sums the Role's cycle costs
  by `created_at` in the current UTC month, and the cost of the lookups that belong
  to no cycle (a Member's company checks).

## Ending a cycle

| Door                                            | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.release_autonomous_sourcing_cycle`     | Returns the job run to `pending` between steps. Refused while a lookup, a search or a judgement batch is in flight.                                                                                                                                                                                                                                                                                                                                                                    |
| `private.finalize_autonomous_sourcing_cycle`    | `completed` with an optional `stop_reason`. Sets `companies_planned` to the companies with a ready persona. Records waiting personas and planned searches as not reached, and queued judgement batches as failed with `not_reached`. Succeeds the job run with the target, persona, search and judgement counts. Writes `autonomous_sourcing.cycle_completed`. Draws the cycle's reject sample. Refused while a lookup, a persona attempt, a search or a judgement batch is in flight. |
| `private.fail_autonomous_sourcing_cycle`        | `failed` with a provider refusal code. Interrupts any dispatching lookup and drafting persona attempt. Writes `autonomous_sourcing.cycle_failed`.                                                                                                                                                                                                                                                                                                                                      |
| `private.dead_letter_autonomous_sourcing_cycle` | Retries exhausted: `failed` with `workflow_retries_exhausted`, the job run `dead_lettered`, dispatched searches and claimed judgement batches interrupted. Draws the cycle's reject sample. A live lease answers `busy` with its end.                                                                                                                                                                                                                                                  |

Both doors that end a judged cycle call `private.draw_autonomous_sourcing_reject_sample`
once the cycle is `completed` or `failed` and before the job run is settled, under the
cycle lock they already hold. It marks a few of the results the cycle judged `no`
for the review queue and sets `app.autonomous_sourcing_cycles.reject_sample_drawn_at`.
A replay returns before it. See [autonomous-sourcing-review.md](autonomous-sourcing-review.md).
`private.fail_autonomous_sourcing_cycle` runs before any judging and draws nothing.

A cycle that stops because the switch went off, the Role stopped being active, a
cap was reached, the provider is limited or unavailable, four rounds ran out
(`lookup_budget_exhausted`), the persona prompt is not switched on
(`persona_prompt_unavailable`), the persona agent is not available
(`persona_agent_unavailable`), six persona rounds ran out
(`persona_budget_exhausted`), a normal search on the Role stayed active through
12 waits (`sourcing_search_active`), 20 search rounds ran out
(`search_budget_exhausted`), the judge prompt is not switched on
(`judge_prompt_unavailable`), the judge is not available (`judge_unavailable`) or
40 judge rounds ran out (`judge_budget_exhausted`) completes, not fails. The
waiting companies stay `pending_lookup`.

## Authority

No application login holds a table privilege. `private.request_autonomous_sourcing_cycle`,
`private.load_autonomous_sourcing_role` and `private.load_autonomous_sourcing_target_list`
are granted to `provena_web` only.
The seven cycle doors above are granted to `provena_worker` only. The helpers
`private.autonomous_sourcing_cycle_blocker`, `private.autonomous_sourcing_month_spend_micro_usd`,
`private.autonomous_sourcing_company_text`, `private.interrupt_autonomous_sourcing_lookups`,
`private.autonomous_sourcing_target_order`, `private.autonomous_sourcing_target_group_rank`,
`private.select_market_target_companies`, `private.autonomous_sourcing_market_room`
and `private.record_autonomous_sourcing_mentioned_sources` have no grant. Events and step
outputs carry ids, counts and codes. A company's text is reloaded inside the claim.

## Known gaps

- A company item names at most one company. An item that names several keeps the
  first returned company the text names.
- An interrupted or ambiguous lookup is never retried, and a company the provider
  could not identify is not looked up again unless its item text changes.
- The list excludes the client's own company at switch-on. A build excludes the client's
  affiliates and the Role Brain's anti-pattern companies, but only when it runs.
- A cycle's spend counts toward the month it was created in, and a lookup counts
  only once recorded or while it is `dispatching`. A target list build's agent cost counts
  toward the month it was created in, before any cycle exists.
- A cycle ends after the judging. The review queue reads the `queued` results and the
  `hidden` ones the cycle's draw marked.
- A cycle starts from the button, from the build that ends after a switch-on, or from the
  cron's visit, which retries a first start the build could not make and starts each next
  cycle. See [autonomous-sourcing-advance.md](autonomous-sourcing-advance.md).
