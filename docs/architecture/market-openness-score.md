# Market openness score

A market company is more open to hiring away its people when something has gone wrong for it. A market
signal is one dated fact of that kind. A company's openness score is the sum of the weights of its live
signals. The tracked companies, the dormancy pass and the spend ledger are in
[market-signals.md](market-signals.md). The headcount points and the funding the rules read come from
[market-headcount-backfill.md](market-headcount-backfill.md) and
[market-company-snapshots.md](market-company-snapshots.md).

Which signals are live and what the score is are worked out in one place, the TypeScript domain. SQL
stores the event day, the day a data rule stopped holding, and the result of the last evaluation. SQL never
evaluates a fade or a rule, and no fade day is stored.

## Flow

1. `enqueue-market-data-refresh-v1` queues the day's lookups when the Exa refresh is on. It then evaluates
   every company due today, in pages of 25, whether or not the refresh is on. The evaluation calls no provider.
2. `refresh-market-company-v1` evaluates one company in a step of its own, after the job recorded an answer for
   it, matched or a miss. A retry of that step never repeats the paid lookup.
3. `private.read_market_signal_inputs` reads, without a lock, the day, the current policy and the rules in force
   (described below), and for each company the headcount points of the last 62 months, the latest matched snapshot's funding, the listing
   day and the signals that are open, live or within 121 months. It returns a fingerprint of everything it read.
4. `deriveMarketCompanySignals` in the domain works out each data rule's state, the live signals and the score.
5. `private.apply_market_company_signals` writes the signals, the change log and the score in one transaction,
   or refuses with nothing written.

A page holds every tracked company, and every dormant company whose score is not yet zero, that was not scored
on the UTC day, by ascending id. A company that an apply refused as stale twice stays due, so the next pass
picks it up, and the function reports how many are left.

## Components

| Layer              | File                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Domain kinds       | `packages/domain/src/market-signals/signal-kinds.ts`                                                              |
| Domain rules       | `packages/domain/src/market-signals/signal-rules.ts`                                                              |
| Domain score       | `packages/domain/src/market-signals/openness-score.ts`                                                            |
| Golden vectors     | `packages/domain/src/market-signals/market-signals.vectors.json`                                                  |
| Migration          | `supabase/migrations/20261123043434_market_signals.sql`                                                           |
| Kinds migration    | `supabase/migrations/20261130133856_talent_intelligence_news_signal_kinds.sql`                                    |
| Database tests     | `supabase/tests/343_market_signals.test.sql`, `supabase/tests/397_talent_intelligence_news_signal_kinds.test.sql` |
| Catalogue test     | `scripts/database/market-signals-catalogue.test.ts`                                                               |
| Concurrency lane   | `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts`                                             |
| Use cases          | `packages/application/src/market-signal-recompute.ts`                                                             |
| Repository         | `packages/database/src/market-signal-repository.ts`                                                               |
| Provider-free port | `packages/testkit/src/market-signal-fake.ts`                                                                      |

The catalogue test fails when a literal in a migration differs from a list, a range or the default rules
in the domain.

## Kinds

There are twelve kinds. Three are data rules over stored figures. Nine come from news research, which
[market-news-research.md](market-news-research.md) writes, and each fades.

| Kind                  | Origin        | Default fade in months           |
| --------------------- | ------------- | -------------------------------- |
| `layoffs`             | news research | 9                                |
| `stalled_funding`     | data rule     | while the rule is true           |
| `headcount_shrinking` | data rule     | while the rule is true           |
| `hiring_freeze`       | news research | 6                                |
| `down_round`          | news research | 12                               |
| `leadership_exits`    | news research | 6                                |
| `acquired`            | news research | 24, with its peak at 12          |
| `rto_mandate`         | news research | 9                                |
| `vesting_cohort`      | data rule     | while the rule is true           |
| `strategy_change`     | news research | 6                                |
| `leadership_arrival`  | news research | 9, a talent intelligence setting |
| `tender_offer`        | news research | 6, a talent intelligence setting |

A leadership arrival stores a role and, for a new head of a function, that function in `market_signals.function_key`. It
counts in the company's score like any other signal. A tender offer is company-wide and is found only when the press reports it.

A strength is `low`, `medium` or `high`, with the weights 10, 20 and 30. An `acquired` signal builds up from
half its weight at month 0 to the full weight at month 12 and fades back toward half by month 24.

## Liveness and the score

A signal is live on a day when its event day is not later, no rule ended it on or before the day, and, for a
kind that fades, fewer whole months have passed since the event than the policy's fade for the kind. The
score is the sum of the weights of the live signals, each at least 1, capped at 10,000. A dormant company
scores 0 and holds no live signal.

- `market_signals.is_live` and `market_companies.openness_score` are a projection, as of
  `openness_scored_on`. Every evaluation rewrites both, so the signals shown always add up to the score shown.
  It also stamps `openness_evaluated_at` from the clock while it holds the company row, which the company page
  compares with `listed_on_set_at` to say whether a Member's listing day is already in the score.
- Nothing reads `is_live` or the score as an input to a rule. The dormancy pass reads `openness_score > 0` as
  "has a live signal".
- A longer fade takes effect at the next evaluation: the signal returns as `fade_extended` with its event day
  untouched.

## The rules in force

The rules are two sources, merged into one document of twelve fades.

- `market_signal_rules_json` on the autonomous sourcing policy version holds the weights, every data rule number and the
  fades of the first ten kinds. It keeps ten fades, so every stored version and every change snapshot a restore replays
  stays valid.
- `market_leadership_arrival_fade_months` and `market_tender_offer_fade_months` on the talent intelligence policy version hold
  the other two fades. They are Member settings of 1 to 120 whole months, applied at the next read.
- `private.market_signal_rules_in_force` merges the two. The read door returns the merged document, the news begin door sends
  it to grounding, and the apply door compares the worker's rules with it. `parseMarketSignalRules` reads the merged document
  and refuses the stored one, and `parseMarketSignalRulesDocument` reads the stored one.
- A Member's change of either fade therefore answers an apply in flight `policy_changed`, and the next evaluation and the next
  grounding use the new fade. `openness_policy_version_id` names the autonomous sourcing version only.

## Data rules

Every number is a key in `market_signal_rules_json` on the policy version. Arithmetic is in integers, a
change is `floor((a - b) * 10000 / b)` in basis points, and every threshold is inclusive.

| Rule                  | True when                                                                                                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `headcount_shrinking` | The headcount now is at least 10% below that of 6 or 12 months ago, from a base of at least 20 people. High at 20%, else medium.                                                             |
| `stalled_funding`     | The last round was a private venture round 24 to 60 months ago and the company grew at least 20% after it. A listed or acquired company, and any other kind of round, make it false. Medium. |
| `vesting_cohort`      | The headcount grew at least 30% between 54 and 42 months ago, from a base of at least 20 people. Medium at 60%, else low. History that does not reach back that far is unknown.              |

- A rule answers `true`, `false` or `unknown`. An `unknown` never gains a signal and never ends one until the
  grace days have passed since the signal was last confirmed. It then ends as `data_stale`.
- A comparison across providers needs a scale factor: the median of Exa over Crustdata, in basis points, over
  the 4 most recent days both observed the company. No pair, or a factor outside 7,500 to 13,333, makes the
  comparison unknown. The factor is never clamped.
- A signal's event day is the first day its rule held, or for stalled funding the round day plus 24 months.
  Its dedupe key is the kind and that day, so a new round gives stalled funding a new key and ends the old
  signal.

## Tables

| Table                                 | Purpose                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `app.market_signals`                  | One row per dated signal. Event day, end day for a data rule, strength, source link for news, evidence, `is_live`. |
| `app.market_signal_changes`           | The append-only change log. One `gained` or `lost` row for every change in liveness, with its reason and day.      |
| `app.market_company_openness_changes` | A company's score before and after. One row each time the apply door changes the score, including its first score. |

- At most one data rule signal of a kind is open for a company.
- A signal's changes alternate, starting with `gained`, and its latest change is `gained` exactly when it is live.
- `market_companies` gains `openness_policy_version_id`, `openness_rule_version` and `listed_on`. The score,
  its day and the two versions are null together. The listing day has an origin, described in
  [market-signal-screens.md](market-signal-screens.md).
- The openness log has no immutable trigger, and its rows are deleted with their company. A market refresh run reads its window of
  it, as described in [market-refresh-runs.md](market-refresh-runs.md).
- All three tables are exported and no login holds a table privilege.

## The apply door

`private.apply_market_company_signals` locks the company's market row, then that company's signals, and takes
no other lock. It answers `expired` when the day is not the UTC day, `stale` when the fingerprint changed,
`policy_changed` when the rules or the policy version are no longer current, and `invalid_request` for a
derivation that is not consistent. Closed outcomes: `applied`, `stale`, `policy_changed`, `expired`,
`not_found`, `invalid_request`.

- A rule found true restates an open signal with the same key, ends one with another key and inserts or
  reopens the new one. One found false ends its signal as `no_longer_true`, one found stale as `data_stale`.
- A dormant company ends every open data signal as `company_dormant`.
- A changed score also appends one openness change row with the score it replaced, null for a first score. A dormant company that
  goes to zero writes one too, and a score that does not change writes none.
- Every flip writes one change row: `faded` for a news signal whose fade passed, `fade_extended` for one that
  came back, `recorded` for a news signal counted for the first time.
- The fingerprint covers the company's lock version, status, listing day and the origin of that day, its points, its
  latest observed snapshot and its signals, so two applies from one read cannot both land, and an apply that read
  its inputs before a Member set the listing day answers `stale`.

## Who reads the score

The score and the signals feed the target list. `private.autonomous_sourcing_target_order` orders the market group by the
score when it is at most two days old, and a company the apply door counted a `high` signal for as gained is stamped so
the order puts it first on each Role that listed it earlier. A search keeps the kinds of the live signals when it is
dispatched. The willingness read's signals door reads the score and the live signals of a person's current employer, once
the score is at most two days old. A rule and the fit judge never read them. See [market-signals.md](market-signals.md)
and [autonomous-sourcing-move-read.md](autonomous-sourcing-move-read.md).

## Locks

The apply door takes one market row and its signals. Every other door that touches a market row takes it
last, in ascending Exa id order, after the run row or the job run. The apply door takes neither, so no order
reverses. `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts` proves two applies from one
read, an apply against the dormancy pass and an apply against the record of an answer, each with
`pg_blocking_pids` and without a deadlock.

## Known gaps

- A news signal is written only by the news research record door, and none exists until the research has run: the
  prompt is active, and the daily function queues tasks only while `MARKET_REFRESH_ENABLED` is `1`.
- `listed_on` is written by the news research record door, once, and by a Member through the listing door, who may
  change or clear it, so stalled funding sees a listed company only after news names its listing day or a Member
  marks it. A company that listed without either can still read as stalled, and a Member's decision reaches the score at
  the next daily evaluation.
- The vesting rule needs about 4.5 years of Crustdata history. A company with less comes out unknown, and the
  daily function reports how many.
- A fade change reaches the signals at the next daily evaluation, up to a day later.
- The score names the autonomous sourcing policy version it was worked out under and not the talent intelligence version whose fades it used.
- A leadership arrival of a function counts in the company's score, the queue-first stamp and the search kinds like a company-wide signal.
  The function is stored and nothing reads it yet.
