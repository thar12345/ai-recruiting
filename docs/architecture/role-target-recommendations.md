# Role target recommendations

A Role's recommendations are a ranked list of the market companies worth sourcing from for that Role, each with the reasons it is on the list. The ranking is rules over stored rows. It calls no provider, spends nothing and uses no model, so it runs without `TALENT_INTELLIGENCE_ENABLED`. The brief comes from [roles-companies-and-brains.md](roles-companies-and-brains.md), the feeders from [role-talent-studies.md](role-talent-studies.md), the openness from [market-openness-score.md](market-openness-score.md), the outcomes from [talent-intelligence-outcomes.md](talent-intelligence-outcomes.md) and the stage and early join history from [company-as-of.md](company-as-of.md).

## Flow

### Request

1. A job calls `private.request_role_target_ranking`. A Member calls `private.request_role_target_ranking_for_member`. Both go through `private.queue_role_target_ranking_request` under the advisory key `role-target-ranking:<role id>`.
2. It answers a replayed key first, then `already_pending` when an unsettled request of the Role is younger than 60 minutes. That answer writes no row, but it counts the trigger on the pending request (`retrigger_count`, with the reason of the latest trigger and the Member of a Member's, whose reason stays). Otherwise it writes the request row and the outbox event `provena/role-target-ranking.requested.v1` in one transaction.
3. A request carries one of the reasons `first`, `brief_changed`, `study_completed`, `feeders_tracked`, `outcomes_changed`, `openness_changed` or `member`. Only a Member's request carries `member`.

### Sweep

1. The hourly sweep reads the next window of Roles through `private.walk_role_target_ranking_roles`. The place is the row of `app.role_target_ranking_cursors`, so a walk over more Roles than one run reads resumes where it stopped. Reading does not move it: the door answers the key it read from and the key to move to, and `private.advance_role_target_ranking_walk` moves the cursor only after every Role in the window was handled, by compare and set on the key it was read from. A step that fails after the read therefore reads the same window again when it is retried, and a caller that read a window another run has moved past gets `stale` and leaves the cursor alone. A door that cannot take the row answers `busy`, and the sweep reports it as busy, not as unchanged.
2. `requestDueRoleTargetRankings` skips a Role whose request is pending or whose brief is not ready. For any other active Role it picks the first reason that holds: no set, a changed brief, a newer study, a feeder that was untracked and is tracked now, outcome events newer than the last ranking, or a listed company whose openness moved by `role_target_openness_change_points` or became or stopped being current.
3. The request key is `<role>:<reason>:<UTC hour>`. A completed or thin study also requests a ranking with the key `study:<study id>`.
4. A run reads at most `roleTargetWatchRoundsPerSweep` windows and stops at the end of a lap, at `busy`, or when an advance answers `stale` or `busy`, which the sweep reports as a held cursor.

### Run

1. `rank-role-target-companies-v1` receives the event. It is debounced per Role, so a study, new peers and the sweep that arrive together are one rebuild.
2. `rankRoleTargetCompanies` reads the Role's pending requests, how many retriggers they carry, and the current set. With none pending it stops.
3. It loads the brief. A Role that is gone or whose brief is not ready settles its requests without a set.
4. It reads the latest study, then `private.read_role_target_candidates` for the brief's named texts and the study's feeders. A study counts only when it is usable and was made for this brief.
5. It reads how open each candidate is for the function, each candidate's history on today and a year before, and the outcome figures for the Role. It never reads a provider.
6. `rankRoleTargets` scores, orders and cuts the list. `roleTargetInputsFingerprint` hashes the inputs.
7. `private.publish_role_target_recommendations` validates the set against the policy version it was ranked under. It stores the next numbered set, or answers `unchanged` when the fingerprint equals the current set's, and settles every request the run read. The run gives back the retriggers its state read saw. A trigger that found a request pending after that read is not in what the run ranked, so when the requests it settles carry more, the same transaction writes a follow-up request with the reason and Member of a retrigger (a Member's first) and its event, and the Role is ranked again. The follow-up is keyed by the request it follows, goes through the same queue so a request made after the read that is still pending is not doubled, and is written for every outcome but `role_unavailable`. The counts only grow, so a retrigger the run saw is never followed up and a follow-up cannot repeat.

### Candidates

| Source     | Where it comes from                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------- |
| `named`    | The brief's target company items, up to 50, resolved by `private.talent_named_market_companies`.                 |
| `feeder`   | The study's feeders that resolve to a tracked market company, by stored id or Crustdata id, up to 100.           |
| `industry` | Tracked companies that share an industry label with the client and are open now for the function, up to a limit. |

A company can have several sources. The named rule is shared with the role study: a text resolves by a known host, else by exactly one name once trimmed and lower-cased. The industry source leaves out the client and every company the Role's exclusions cover before it cuts at the limit, so a covered company never takes a place an eligible one would have had. The door reads at most the 1000 best-scored candidates to find them and reports the list as cut when that is not enough to fill the limit.

## Ranking

Each part is a value from 0 to 10000 basis points. Its points are `floor(weight × value / 10000)` with the weight of the policy version. The score is the sum of the points of the parts a company has.

| Part            | Value                                                                      | Present when                                           |
| --------------- | -------------------------------------------------------------------------- | ------------------------------------------------------ |
| `named`         | 10000 when the brief names the company, else 0                             | always                                                 |
| `study_share`   | The feeder's share against the largest visible feeder share                | the study is used                                      |
| `openness`      | The openness score against `role_target_openness_full_points`              | the openness is current                                |
| `outcomes`      | The CPL approval rate of people from the company                           | the stats report a rate, which needs their minimum     |
| `early_joiners` | The share of the feeder's known people who joined their next company early | the study is used and at least three people were known |

A part a company lacks is listed as unavailable and is never stored as zero. A part that is present with value 0 stays present. A reason is a template key and its figures, never a sentence: `named_in_brief`, `study_share`, `openness_signal`, `outcomes_approved` and `early_joiners`.

1. The client's own company and a company the Role's exclusion list covers are left out. `private.autonomous_sourcing_exclusion_matches` is the one exclusion rule.
2. When the client's stage is known, `autonomousSourcingStageVerdict` leaves out a company above the client. A company with no stage figure to compare keeps the verdict `stage_unknown` and stays on the list.
3. A company with no reason is left out and counted.
4. The order is score descending, then the company name key by code point, then the id. The list is cut at `role_target_list_limit`.
5. A feeder counts as a source only when the study is used, so a thin or outdated study feeds the hints and is not listed for.

A set also keeps the counts of what it met and did not list, the reason the inputs were thin when they were, the outcome scope and kind basis, and the hints for the persona writer: title variants, the top feeders with the day before which joining counts as early, and the usual time in the role. `roleTargetSearchHintsSchema` in `packages/contracts/src/role-target-search-hints.ts` types the hints.

## Components

| Layer            | File                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------- |
| Domain           | `packages/domain/src/talent-intelligence/target-ranking.ts`                              |
| Domain policy    | `packages/domain/src/talent-intelligence/policy.ts`                                      |
| Contracts        | `packages/contracts/src/role-target-search-hints.ts`                                     |
| Event contract   | `packages/contracts/src/outbox-events.ts`                                                |
| Application      | `packages/application/src/talent-intelligence/role-target-ranking.ts`                    |
| Database adapter | `packages/database/src/talent-intelligence/role-target-repository.ts`                    |
| Function         | `apps/workflows/src/inngest/rank-role-target-companies.ts`                               |
| Sweep            | `apps/workflows/src/inngest/sweep-talent-intelligence.ts`                                |
| Study hand-off   | `apps/workflows/src/inngest/run-role-talent-study.ts`                                    |
| Migration        | `supabase/migrations/20261130143747_talent_intelligence_role_target_recommendations.sql` |
| Database tests   | `supabase/tests/409_talent_intelligence_role_target_recommendations.test.sql`            |
| Catalogue tests  | `scripts/database/talent-intelligence-role-target-catalogue.test.ts`                     |
| Integration test | `apps/workflows/testkit/verify-role-target-ranking-integration.ts`                       |

## Data

| Table                                 | Purpose                                                                                                                          | Status |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `app.role_target_recommendation_sets` | One immutable ranked list of a Role, numbered per Role, with its fingerprints and counts                                         | none   |
| `app.role_target_recommendations`     | One listed company of a set with its rank, score, parts, reasons and openness state                                              | none   |
| `app.role_target_ranking_requests`    | One request, settled with `stored`, `unchanged`, `brief_not_ready` or `role_unavailable`, and the triggers that found it pending | none   |
| `app.role_target_ranking_cursors`     | The last Role key the sweep read and the laps completed. One row, `role_sweep`.                                                  | none   |

A set and its entries are never updated or deleted. A set's number is per Role and never restarts. An index on `app.outcome_events` by Role and projection time lets the sweep ask whether outcomes moved. A market company id on an entry is a plain uuid with no foreign key. A publish inserts up to 500 entries, and a key share lock on each market company could deadlock with `private.settle_market_company_tracking`, which locks many market companies for update in another order. The publish door checks that the companies exist without locking them. Every reader answers the id and the name stored at build time whether or not the company is still there, and the sweep reads a listed company that is gone as no longer current, so the next run rebuilds the set.

No column holds a person, a profile, a URL or a domain. Row level security is on, no runtime role holds a table privilege and the backup role can read the four tables. The backup classification marks the set, entry and request tables `exported` and the cursor table `migration-recreated`, because the migration seeds its one row.

## Doors and settings

| Door                                                         | Caller           | Outcomes                                                                                                        |
| ------------------------------------------------------------ | ---------------- | --------------------------------------------------------------------------------------------------------------- |
| `private.request_role_target_ranking_for_member`             | `provena_web`    | `requested`, `already_pending`, `role_not_found`, `idempotency_conflict`, `invalid_request`, `actor_forbidden`. |
| `private.load_role_target_recommendations_for_member`        | `provena_web`    | `loaded`, `role_not_found`, `actor_forbidden`.                                                                  |
| `private.load_role_target_recommendation_changes_for_member` | `provena_web`    | `loaded`, `role_not_found`, `actor_forbidden`.                                                                  |
| `private.request_role_target_ranking`                        | `provena_worker` | `requested`, `already_pending`, `role_not_found`, `idempotency_conflict`, `invalid_request`.                    |
| `private.walk_role_target_ranking_roles`                     | `provena_worker` | `listed`, `busy`, `invalid_request`.                                                                            |
| `private.advance_role_target_ranking_walk`                   | `provena_worker` | `advanced`, `stale`, `busy`, `invalid_request`.                                                                 |
| `private.load_role_target_ranking_state`                     | `provena_worker` | `loaded`, `role_not_found`.                                                                                     |
| `private.read_role_target_candidates`                        | `provena_worker` | `read`, `role_not_found`, `invalid_request`.                                                                    |
| `private.publish_role_target_recommendations`                | `provena_worker` | `stored`, `unchanged`, `settled`, `role_not_found`, `invalid_request`.                                          |
| `private.load_role_target_recommendations`                   | `provena_worker` | `loaded`, `role_not_found`.                                                                                     |
| `private.load_role_target_recommendation_changes`            | `provena_worker` | `loaded`, `role_not_found`.                                                                                     |

The changes door answers which companies entered, left or moved by more than `role_target_move_places` places against the previous set. Its first set has no previous one. `packages/database/src/client.ts` serves the three Member doors to the web runtime and the eight others to the worker runtime, and the adapter reads every answer with exact keys and a closed vocabulary.

| Setting                                | Default | Member limits | Takes effect     |
| -------------------------------------- | ------- | ------------- | ---------------- |
| `role_target_list_limit`               | 50      | 5 to 200      | the next ranking |
| `role_target_named_weight`             | 3000    | 0 to 10000    | the next ranking |
| `role_target_study_share_weight`       | 3000    | 0 to 10000    | the next ranking |
| `role_target_openness_weight`          | 2000    | 0 to 10000    | the next ranking |
| `role_target_outcomes_weight`          | 1500    | 0 to 10000    | the next ranking |
| `role_target_early_joiner_weight`      | 500     | 0 to 10000    | the next ranking |
| `role_target_openness_full_points`     | 60      | 10 to 1000    | the next ranking |
| `role_target_openness_change_points`   | 10      | 1 to 1000     | the next sweep   |
| `role_target_industry_candidate_limit` | 100     | 0 to 100      | the next ranking |
| `role_target_move_places`              | 5       | 1 to 50       | the next read    |
| `role_target_hint_feeder_count`        | 10      | 0 to 25       | the next ranking |

## Function

`rank-role-target-companies-v1` triggers on the outbox event. Its debounce is keyed on the Role with a period of 2 minutes and a timeout of 10 minutes. Concurrency is 1 for each Role and retries are 3. It has one step, which returns counts only. See [background-functions.md](background-functions.md).

## Invariants

- A Role has at most one unsettled request younger than 60 minutes. One run settles every request it read.
- A trigger that found a request pending is counted on it, and the run that settles it either saw the count or leaves a follow-up request, so a trigger and a Member's refresh are never lost to a run on older inputs.
- A set is validated against the policy version it was ranked under. The publish door refuses a set that is not what the rules produce.
- An unchanged rebuild stores nothing. The fingerprint covers the brief, the study, the candidates, the openness, the outcomes, the history and the settings.
- The sweep never writes a sourcing table, and a request, an event or a step output holds ids and counts only.
- Suppression, company scope and the Member pair fail closed. A Member door answers only for an active Member and a Role in an active Company.

## Known gaps

- The early join day comes from rounds and a listing only. The headcount half of the rule cannot be dated, so a feeder may have no day.
- A feeder that is named by name only is never listed, and is counted.
- The stage rule leaves out a larger company whose growth is unknown, as sourcing does, so a larger company the history cannot date is never listed.
- Nothing renders the reasons yet. The template keys have no copy in `apps/web/messages/en.json`.
- Nothing consumes the list for sourcing yet. `private.autonomous_sourcing_exclusion_matches` is read and no sourcing table is written.
- The busy path of the walk and advance doors has no database test, because it needs a second session holding the cursor row.
