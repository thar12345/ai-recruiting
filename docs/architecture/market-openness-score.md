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

The score counts company-wide signals only. A signal that names a function is about one team: it is live and
listed, and it does not change the score, arm the queue-first stamp or count in a search's kinds. A role on that
team counts it through a separate read, described under "Openness for a team".

## Flow

1. `enqueue-market-data-refresh-v1` queues the day's lookups when the Exa refresh is on. It then evaluates
   every company due today, in pages of 25, whether or not the refresh is on. The evaluation calls no provider.
2. `refresh-market-company-v1` evaluates one company in a step of its own, after the job recorded an answer for
   it, matched or a miss. A retry of that step never repeats the paid lookup.
3. `private.read_market_signal_inputs` reads, without a lock, the day, the current policy and the rules in force
   (described below), and for each company the headcount points of the last 62 months, the latest matched snapshot's funding, the listing
   day, the signals that are open, live or within 121 months, with their function, and the stored company enrichment. It returns a
   fingerprint of everything it read.
4. `deriveMarketCompanySignals` in the domain works out the state of each of seventeen rule slots, the live signals and the score.
5. `private.apply_market_company_signals` writes the signals, the change log and the score in one transaction,
   or refuses with nothing written.

A page holds every tracked company, and every dormant company whose score is not yet zero, that was not scored
on the UTC day, by ascending id. A company that an apply refused as stale twice stays due, so the next pass
picks it up, and the function reports how many are left.

## Components

| Layer              | File                                                                                                                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain kinds       | `packages/domain/src/market-signals/signal-kinds.ts`                                                                                                                                   |
| Domain rules       | `packages/domain/src/market-signals/signal-rules.ts`                                                                                                                                   |
| Domain score       | `packages/domain/src/market-signals/openness-score.ts`                                                                                                                                 |
| Domain for a team  | `packages/domain/src/talent-intelligence/role-openness.ts`                                                                                                                             |
| Golden vectors     | `packages/domain/src/market-signals/market-signals.vectors.json`                                                                                                                       |
| Migration          | `supabase/migrations/20261123043434_market_signals.sql`                                                                                                                                |
| Kinds migration    | `supabase/migrations/20261130133856_talent_intelligence_news_signal_kinds.sql`                                                                                                         |
| Data rules         | `supabase/migrations/20261130133859_talent_intelligence_data_signal_kinds.sql`                                                                                                         |
| Database tests     | `supabase/tests/343_market_signals.test.sql`, `supabase/tests/397_talent_intelligence_news_signal_kinds.test.sql`, `supabase/tests/400_talent_intelligence_data_signal_kinds.test.sql` |
| Catalogue test     | `scripts/database/market-signals-catalogue.test.ts`                                                                                                                                    |
| Concurrency lane   | `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts`                                                                                                                  |
| Use cases          | `packages/application/src/market-signal-recompute.ts`                                                                                                                                  |
| Repository         | `packages/database/src/market-signal-repository.ts`                                                                                                                                    |
| Team use cases     | `packages/application/src/talent-intelligence/market-openness.ts`                                                                                                                      |
| Team repository    | `packages/database/src/talent-intelligence/market-openness-repository.ts`                                                                                                              |
| Team migration     | `supabase/migrations/20261130133904_talent_intelligence_role_openness.sql`                                                                                                             |
| Team database test | `supabase/tests/405_talent_intelligence_role_openness.test.sql`                                                                                                                        |
| Team catalogue     | `scripts/database/talent-intelligence-role-openness-catalogue.test.ts`                                                                                                                 |
| Provider-free port | `packages/testkit/src/market-signal-fake.ts`                                                                                                                                           |

The catalogue test fails when a literal in a migration differs from a list, a range or the default rules
in the domain.

## Kinds

There are fifteen kinds. Six are data rules over stored figures. Nine come from news research, which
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
| `recent_raise`        | data rule     | while the rule is true           |
| `function_shrinking`  | data rule     | while the rule is true           |
| `hiring_slowdown`     | data rule     | while the rule is true           |

A leadership arrival stores a role and, for a new head of a function, that function in `market_signals.function_key`. A
`function_shrinking` signal always has a function, one of the twelve role functions without `other`
(`market_signals_function_required_check`). A signal with a function is a team signal and does not count in the company's score.
A tender offer is company-wide and is found only when the press reports it.

A strength is `low`, `medium` or `high`, with the weights 10, 20 and 30. An `acquired` signal builds up from
half its weight at month 0 to the full weight at month 12 and fades back toward half by month 24.

## Liveness and the score

A signal is live on a day when its event day is not later, no rule ended it on or before the day, and, for a
kind that fades, fewer whole months have passed since the event than the policy's fade for the kind. The
score is the sum of the weights of the live company-wide signals, each at least 1, capped at 10,000. A dormant company
scores 0 and holds no live signal. A company whose only live signals are team signals scores 0.

- `market_signals.is_live` and `market_companies.openness_score` are a projection, as of
  `openness_scored_on`. Every evaluation rewrites both, so the signals shown always add up to the score shown.
  It also stamps `openness_evaluated_at` from the clock while it holds the company row, which the company page
  compares with `listed_on_set_at` to say whether a Member's listing day is already in the score.
- Nothing reads `is_live` or the score as an input to a rule. The dormancy pass reads `openness_score > 0` as
  "has a live signal".
- A longer fade takes effect at the next evaluation: the signal returns as `fade_extended` with its event day
  untouched.

## The rules in force

The rules are three sources, merged into one document of fifteen fades and four groups.

- `market_signal_rules_json` on the autonomous sourcing policy version holds the weights, every data rule number and the
  fades of the first ten kinds. It keeps ten fades, so every stored version and every change snapshot a restore replays
  stays valid.
- `market_leadership_arrival_fade_months` and `market_tender_offer_fade_months` on the talent intelligence policy version hold
  the other two fades. They are Member settings of 1 to 120 whole months, applied at the next read.
- Twelve more settings of the talent intelligence policy hold the thresholds of `recent_raise`, `function_shrinking` and
  `hiring_slowdown` and the days a stored enrichment stays fresh, described under the data rules below. The merged document holds
  them as the groups `recentRaise`, `functionShrinking`, `hiringSlowdown` and `enrichment`, and a null fade for each of the
  three kinds.
- `private.market_signal_rules_in_force` merges the three. The read door returns the merged document, the news begin door sends
  it to grounding, and the apply door compares the worker's rules with it. `parseMarketSignalRules` reads the merged document
  and refuses the stored one, and `parseMarketSignalRulesDocument` reads the stored one.
- A Member's change of any of these settings therefore answers an apply in flight `policy_changed`, and the next evaluation and
  the next grounding use the new value. `openness_policy_version_id` names the autonomous sourcing version only.

## Data rules

The numbers of the first three rules are keys in `market_signal_rules_json` on the policy version, and those of the other three are
talent intelligence settings. Arithmetic is in integers, a change is `floor((a - b) * 10000 / b)` in basis points, and every
threshold is inclusive.

| Rule                  | True when                                                                                                                                                                                                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `headcount_shrinking` | The headcount now is at least 10% below that of 6 or 12 months ago, from a base of at least 20 people. High at 20%, else medium.                                                                                |
| `stalled_funding`     | The last round was a private venture round 24 to 60 months ago and the company grew at least 20% after it. A listed or acquired company, and any other kind of round, make it false. Medium.                    |
| `vesting_cohort`      | The headcount grew at least 30% between 54 and 42 months ago, from a base of at least 20 people. Medium at 60%, else low. History that does not reach back that far is unknown.                                 |
| `recent_raise`        | The newest stored funding round announced by today is fewer than 6 whole months old. Any round type counts. Medium, a setting.                                                                                  |
| `function_shrinking`  | For one function: its headcount is at least 15% below that of 6 months before the newest stored month, from at least 10 people, and at least 5 points further below than the company. High at 30%, else medium. |
| `hiring_slowdown`     | Open jobs in the newest stored month are at least 50% below the average of the 6 months before, and that average is at least 10. Low, a setting. False while a company-wide `hiring_freeze` is live.            |

- A rule answers `true`, `false` or `unknown`. An `unknown` never gains a signal and never ends one until the
  grace days have passed since the signal was last confirmed. It then ends as `data_stale`.
- A comparison across providers needs a scale factor: the median of Exa over Crustdata, in basis points, over
  the 4 most recent days both observed the company. No pair, or a factor outside 7,500 to 13,333, makes the
  comparison unknown. The factor is never clamped.
- A signal's event day is the first day its rule held, for stalled funding the round day plus 24 months, and for a recent
  raise the round day. Its dedupe key is the kind and that day, and for a team signal the kind, the function and that day, so a new
  round gives stalled funding or a recent raise a new key and ends the old signal.
- The last three rules read what the monthly company enrichment stored, as described in
  [market-company-enrichment.md](market-company-enrichment.md), and not the headcount points. A series last stored more than
  `market_enrichment_fresh_days` (62) before the day is `unknown`, so its open signal survives the grace days and then ends as
  `data_stale`. A rule whose series has not been stored yet is `unknown` too, which is every company until a stored answer
  carries the series.
- `function_shrinking` is evaluated for each of the twelve functions. A function's labels are summed over those with a point in
  both months. The company figure is the sum of every label of the same series, `other` included, so no scale between providers is
  needed. A function with no point in the newest month is `unknown`. The comparison is `market_function_shrinking_months`
  months before the newest stored month, from a base of at least `market_function_shrinking_min_team_headcount` people. A
  high threshold set below the minimum makes every team signal high.
- The settings are `market_recent_raise_months` and `market_recent_raise_strength_level`, the five `market_function_shrinking_*`
  settings, the four `market_hiring_slowdown_*` settings and `market_enrichment_fresh_days`. A strength is a level, 1 low, 2
  medium or 3 high.

## Tables

| Table                                 | Purpose                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `app.market_signals`                  | One row per dated signal. Event day, end day for a data rule, strength, source link for news, evidence, `is_live`. |
| `app.market_signal_changes`           | The append-only change log. One `gained` or `lost` row for every change in liveness, with its reason and day.      |
| `app.market_company_openness_changes` | A company's score before and after. One row each time the apply door changes the score, including its first score. |

- At most one data rule signal of a kind and function is open for a company (`market_signals_one_open_rule_key`, over the
  company, kind and function with a missing function counted as one value), so two teams can be open at once.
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

- A derivation is schema 2 with exactly seventeen slots: the five company-wide data rules and `function_shrinking` once for each of
  the twelve functions, each with its `functionKey` (null for a company-wide rule). A slot twice, a function on the wrong kind or
  a dedupe key that does not name the function is `invalid_request`.
- A rule found true restates an open signal with the same key and function, ends one with another key and inserts or
  reopens the new one. One found false ends its signal as `no_longer_true`, one found stale as `data_stale`.
- A score above zero is consistent exactly when a company-wide signal is live, so a company with only team signals live is
  applied with a score of 0. A signal that names a function never arms the queue-first stamp.
- A dormant company ends every open data signal as `company_dormant`.
- A changed score also appends one openness change row with the score it replaced, null for a first score. A dormant company that
  goes to zero writes one too, and a score that does not change writes none.
- Every flip writes one change row: `faded` for a news signal whose fade passed, `fade_extended` for one that
  came back, `recorded` for a news signal counted for the first time.
- The fingerprint covers the company's lock version, status, listing day and the origin of that day, its points, its
  latest observed snapshot, its signals, its newest completed enrichment and the count of the observations enrichment stored, so two
  applies from one read cannot both land, an apply that read its inputs before a Member set the listing day answers `stale`, and so
  does one that read them before a new enrichment was stored.

## Openness for a team

A role on one team has its own answer: how open the company is for it, and why. The read is never stored. It
changes no stored score, no signal and no `is_live`.

- The input is 1 to 500 distinct market company ids and one function, or 1 to 500 distinct person ids. The function is one of the role
  functions, or none. None and `other` count company-wide signals only. A person is read for the function of the current job their career
  facts name, and a person with no built facts is `no_facts`, with no current job `no_current_employer`, and with an employer that is
  not a tracked company `untracked`.
- Each company is answered in the order asked with one state. The state is the tracker's own rule, `private.market_signal_score_state`.
  A dormant company is `unscored`, an id with no company is `untracked`, and neither is a score of zero. A `stale` company carries its day
  and nothing else. Only a `current` company carries a score, its stored score, the policy version that scored it and its reasons.
- The score is `marketOpennessScoreForFunction`: the weights of the live company-wide signals and of the live signals that name the
  function, capped at 10,000. `marketOpennessScore` is its case with no function. The weights and the curve of an `acquired` signal come
  from the rules in force of the policy version that scored the company, as of the day it was scored, so a company with no signal for the
  team scores exactly its stored score.
- SQL selects the stored live rows and the state. It never evaluates a weight or a fade.
- A reason is one live signal: kind, strength, weight, event day, scope (`company` or `team`), function, the stored figures of a data rule,
  the page and publisher of a news signal, and a sentence. Reasons run by weight, then newest event, then kind, function and id.
- `fadesOn` is the first day the signal stops counting, from `marketSignalFadesOn`. A data rule has none and counts while it is true.
- A sentence is a closed template key with values: one for each data rule and one for each closed news detail. `marketOpennessSentenceFor` in
  `packages/domain/src/talent-intelligence/role-openness.ts` writes it, and the web renders English from `Product.MarketSignals.reasons` in
  `apps/web/messages/en.json`. Figures that are not exactly the keys and kinds the rule writes give no figures and no sentence, and the
  screen shows the kind instead. A raise's round type is never in a sentence.

| Door                                                   | Runtime | Outcomes                                       |
| ------------------------------------------------------ | ------- | ---------------------------------------------- |
| `private.load_market_openness_for_function`            | worker  | `loaded`, `invalid_request`                    |
| `private.load_market_openness_for_function_for_member` | web     | `loaded`, `invalid_request`, `actor_forbidden` |
| `private.load_market_openness_for_person`              | worker  | `loaded`, `invalid_request`                    |

The doors take no lock and write nothing, and each is one stable function, so a company's state, score and signals come from one snapshot.
A data rule's stored figures leave through these doors, and a news signal gives only its closed detail, its page and its publisher. The
task, scope, schema version and leader role of its evidence never leave. The door by person returns no name, title, employer name or
domain, but its answer names a person's employer, so it never goes into an event, a log or an error report.

## Who reads the score

The score and the signals feed the target list. `private.autonomous_sourcing_target_order` orders the market group by the
score when it is at most two days old, and a company the apply door counted a `high` signal for as gained is stamped so
the order puts it first on each Role that listed it earlier. A search keeps the kinds of the live company-wide signals when it is dispatched.
The willingness read's signals door reads the score and the live signals of a person's current employer, once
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
- A signal that names a function is excluded from the company's score, the queue-first stamp and the search kinds. Openness for a
  team scores it for a role on that team. Only the Beta company page calls that read, and no job calls the two worker doors.
- A score for a team reaches 10,000 like the company score, and the `/v2` chat mock caps a score at 100. Nothing rescales it.
- The shapes of the stored team headcount and open jobs series have not been seen in a recorded answer, so those series may be
  `unrecognized` and `function_shrinking` and `hiring_slowdown` stay `unknown` until a stored answer carries them. Only
  `recent_raise` can fire from the series proven so far.
- The read door keeps the newest 100 rounds of the last 37 months and the points of the last 38 months, so a series stored more than
  a year ago, with a longest comparison window, may lack its anchor and read as `unknown`.
