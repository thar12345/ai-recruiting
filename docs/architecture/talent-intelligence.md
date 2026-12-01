# Talent intelligence

The talent intelligence module has a policy a Member can change with a reason, and a daily spend ledger of its own with its own cap. A paid call reserves an amount before it is made and settles its real cost after. It reads a Role through one brief: its function, level, stage, target companies and must-haves, from the approved Role Brain. It tracks companies a Member or a job asks for and links each across providers, as described in [market-company-tracking.md](market-company-tracking.md), and pays for the one Exa lookup that needs from this ledger. It refreshes the tracker on demand and records each run, as described in [market-refresh-runs.md](market-refresh-runs.md); those runs spend through the market's own ledger, not this one. It enriches each tracked company from Crustdata once a month and pays for that call from this ledger, as described in [market-company-enrichment.md](market-company-enrichment.md). It turns each person's stored work history into dated stints linked to tracked companies, without a provider call, as described in [career-facts.md](career-facts.md). The module's code lives in a `talent-intelligence` folder of the domain, application and database packages, apart from the market tracker and autonomous sourcing. It works out how long people usually stay per company and team from the stays it holds, as described in [tenure-baselines.md](tenure-baselines.md). It looks a stored profile up again with one Crustdata call by LinkedIn URL and pays for that call from this ledger, as described in [person-profile-refresh.md](person-profile-refresh.md). It copies every decision and result of every search into one record with the employer at the time, as described in [talent-intelligence-outcomes.md](talent-intelligence-outcomes.md). It samples who holds a Role's kind of job at companies like the client's with one Crustdata search and keeps counts of where they came from, as described in [role-talent-studies.md](role-talent-studies.md). It reads how open a company is for a role on one team, and why, from the stored score and signals without storing anything, as described in [market-openness-score.md](market-openness-score.md). It ranks the companies worth sourcing from for a Role, each with its reasons, from stored rows alone, as described in [role-target-recommendations.md](role-target-recommendations.md).

## Flow

### Reserve, call and settle

1. A job calls `reserveTalentIntelligenceSpend` with its own idempotency key, a purpose and an amount. The use case is `packages/application/src/talent-intelligence/spend.ts`.
2. While `TALENT_INTELLIGENCE_ENABLED` is blank or absent, the use case answers `gate_closed` and never calls the ledger. Any other value than `1` fails workflows config parsing. Settle and release are not gated, so a cost admitted before the gate closed is still recorded.
3. The worker door `private.reserve_talent_intelligence_spend` takes the lock of today's UTC day, reads the key again under it, releases the day's stale reservations, and compares spent plus held plus the amount with the day's cap.
4. Within the cap, the door inserts the reservation with `release_after` set and adds the amount to the day's held total. Over the cap, it answers `cap_reached` and writes nothing. A job that gets `cap_reached` stops for the day. It does not fail.
5. The job makes its provider call outside any database transaction.
6. The job calls `private.settle_talent_intelligence_spend` with `settled` and the real cost, or `not_sent` when it made no call. The held amount is freed and the cost is added to the day's spent total.

### Release

1. A reservation that is still `reserved` after `release_after` is stale. It stays counted as held until something releases it.
2. The next reserve of the same day releases stale reservations itself, up to 1000.
3. `private.release_stale_talent_intelligence_reservations` releases them for a sweep, day by day in date order, each day under its lock.
4. A released reservation never admits its key again. A settle that arrives afterwards is charged to its day as `late_settled`.

### Policy save

1. A Member loads the policy through `private.load_talent_intelligence_policy` and saves a change through `private.save_talent_intelligence_policy` with the version they read and a reason.
2. The door checks the active Member pair, the request shape, and the policy's advisory lock. It answers `unchanged` when the named settings already hold those values, and `version_conflict` when the expected version is not the current one.
3. It checks the whole new document, inserts one row of `app.talent_intelligence_policy_changes`, and writes one `talent_intelligence.policy_changed` audit row.
4. An after-insert constraint trigger writes the matching row of `app.talent_intelligence_policy_versions` with the same id and version number. The current policy is the highest version number.

### Role brief

1. A job calls `loadTalentRoleBrief` with a Role id. The use case is `packages/application/src/talent-intelligence/role-brief.ts` and it reads the Role through the `TalentRoleBriefSource` port.
2. The adapter calls the worker door `private.load_talent_role_brief_inputs`. It returns the Role and its Company, a Member's function correction, the approved Role Brain version and the client's stage, or `role_not_found`.
3. `decideTalentRoleBrief` in `packages/domain/src/talent-intelligence/role-brief.ts` answers `ready` with the brief, or `not_ready` with the missing parts.
4. A ready brief gets its fingerprint from `talentRoleBriefFingerprint`.
5. A Member reads the same brief through `loadTalentRoleBriefForMember`, which also returns the function the title rules give and the correction in force with its version.

### Function correction

1. A Member calls `private.set_talent_role_function` with the Role, a function key or null to clear, and the correction version they read, 0 when the Role was never corrected.
2. The door checks the active Member pair, the request shape, and the Role's scope. It then takes the Role's advisory lock and reads the correction row for update.
3. It answers `unchanged` when the Role already has the requested state, whatever the expected version, and `version_conflict` when the expected version is not the current one.
4. Otherwise it inserts the row at version 1 or updates it, and writes one `talent_intelligence.role_function_set` or `talent_intelligence.role_function_cleared` audit row with the function and version before and after. A clear sets the function to null and raises the version like any change, so the row stays and a version is never reused.

## Components

| Layer                        | File                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------- |
| Domain policy                | `packages/domain/src/talent-intelligence/policy.ts`                          |
| Domain spend                 | `packages/domain/src/talent-intelligence/spend.ts`                           |
| Domain function              | `packages/domain/src/talent-intelligence/role-function.ts`                   |
| Domain brief                 | `packages/domain/src/talent-intelligence/role-brief.ts`                      |
| Application spend            | `packages/application/src/talent-intelligence/spend.ts`                      |
| Application policy           | `packages/application/src/talent-intelligence/policy.ts`                     |
| Application brief            | `packages/application/src/talent-intelligence/role-brief.ts`                 |
| Application company tracking | `packages/application/src/talent-intelligence/company-tracking.ts`           |
| Application enrichment       | `packages/application/src/talent-intelligence/company-enrichment.ts`         |
| Application career facts     | `packages/application/src/talent-intelligence/career-facts.ts`               |
| Application market openness  | `packages/application/src/talent-intelligence/market-openness.ts`            |
| Spend adapter                | `packages/database/src/talent-intelligence/spend-repository.ts`              |
| Policy adapter               | `packages/database/src/talent-intelligence/policy-repository.ts`             |
| Role brief adapter           | `packages/database/src/talent-intelligence/role-brief-repository.ts`         |
| Company tracking adapter     | `packages/database/src/talent-intelligence/company-tracking-repository.ts`   |
| Company enrichment adapter   | `packages/database/src/talent-intelligence/company-enrichment-repository.ts` |
| Career facts adapter         | `packages/database/src/talent-intelligence/career-facts-repository.ts`       |
| Market openness adapter      | `packages/database/src/talent-intelligence/market-openness-repository.ts`    |
| Domain company enrichment    | `packages/domain/src/talent-intelligence/company-enrichment.ts`              |
| Domain career facts          | `packages/domain/src/talent-intelligence/career-facts.ts`                    |
| Domain role openness         | `packages/domain/src/talent-intelligence/role-openness.ts`                   |
| Domain company identity      | `packages/domain/src/talent-intelligence/company-identity.ts`                |
| Domain company tracking      | `packages/domain/src/talent-intelligence/company-tracking.ts`                |
| Domain outcome stats         | `packages/domain/src/talent-intelligence/outcome-stats.ts`                   |
| Application outcome stats    | `packages/application/src/talent-intelligence/outcome-stats.ts`              |
| Outcome stats adapter        | `packages/database/src/talent-intelligence/outcome-stats-repository.ts`      |
| Domain talent pool           | `packages/domain/src/talent-intelligence/talent-pool.ts`                     |
| Application talent pool      | `packages/application/src/talent-intelligence/talent-pool.ts`                |
| Talent pool adapter          | `packages/database/src/talent-intelligence/talent-pool-repository.ts`        |
| Domain target ranking        | `packages/domain/src/talent-intelligence/target-ranking.ts`                  |
| Application target ranking   | `packages/application/src/talent-intelligence/role-target-ranking.ts`        |
| Target ranking adapter       | `packages/database/src/talent-intelligence/role-target-repository.ts`        |
| Gate helper                  | `apps/workflows/src/lib/talent-intelligence.ts`                              |
| Catalogue test               | `scripts/database/talent-intelligence-policy-catalogue.test.ts`              |
| Function test                | `scripts/database/talent-intelligence-role-function-catalogue.test.ts`       |
| Role openness test           | `scripts/database/talent-intelligence-role-openness-catalogue.test.ts`       |
| Role target test             | `scripts/database/talent-intelligence-role-target-catalogue.test.ts`         |
| Concurrency lane             | `scripts/local/verify-talent-intelligence-spend-concurrency.ts`              |

Each package exports the folder through one `export *` line in its main barrel. The domain functions are pure and take the time as an argument. The database applies the same rules under its transaction time.

## Data

| Table                                        | Purpose                                                                                                                             | Status                                        | Backup                |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | --------------------- |
| `app.talent_intelligence_policy_versions`    | One immutable row per policy version. Version 1 is the migration seed. Every other row is written by the trigger from a change row. | none                                          | `migration-recreated` |
| `app.talent_intelligence_policy_changes`     | One append-only row per Member save: the version, the complete settings, the changed keys, the reason and the Member.               | none                                          | `exported`            |
| `app.talent_intelligence_spend_days`         | One row per UTC day: the cap copied from the policy, the held total, the spent total and a lock version.                            | none                                          | `exported`            |
| `app.talent_intelligence_spend_reservations` | One row per paid call, with a key that is unique for all time, a purpose, the held amount, the settled cost and the release time.   | `reserved`, `settled`, `not_sent`, `released` | `exported`            |

| `app.talent_role_function_assignments` | One row per Role a Member corrected: the function key, null once the Member cleared it, the Member who set it and a lock version. The brief is never stored. | none | `exported` |
| `app.talent_role_kind_cursors` | One row, seeded by the migration: the place of the sweep's walk over the Roles. | none | `migration-recreated` |
| `app.talent_role_kinds` | One row per Role with a function and an approved seniority band: the function key and the seniority range. Written by the sweep. | none | `exported` |

No table holds personal data except `change_reason`, which is free text a Member types, and the id of the Member on a correction. No runtime role holds a privilege on any of them. The backup role reads them through a `backup_select` policy.

A reservation moves from `reserved` to `settled`, `not_sent` or `released`. A `released` reservation moves to `settled` when its cost arrives late, and keeps its `released_at`.

## Gates and authority

| Gate or rule                    | What it guards                                                                                               | Fail-closed behaviour                                                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `TALENT_INTELLIGENCE_ENABLED`   | `reserveTalentIntelligenceSpend` and `isTalentIntelligenceProviderAvailable`                                 | Workflows only, exact `1`. Blank or absent answers `gate_closed` and makes no database call. Any other value fails config parsing by name. |
| Provider key                    | `isTalentIntelligenceProviderAvailable`                                                                      | A provider needs the gate and its own key. Neither alone selects it.                                                                       |
| Company lookup availability     | `track-market-company-v1`, through `isTalentIntelligenceProviderAvailable(config, "exa")`                    | Without the gate and the Exa key a request ends `not_sent` with `configuration_unavailable`, before it reserves or sends.                  |
| Company enrichment availability | `refresh-market-company-enrichment-v1`, through `isTalentIntelligenceProviderAvailable(config, "crustdata")` | Without the gate and the Crustdata key the function answers `configuration_unavailable` and claims no company.                             |
| Role study availability         | `run-role-talent-study-v1`, through `isTalentIntelligenceProviderAvailable(config, "crustdata")`             | Without the gate and the Crustdata key the function answers `configuration_unavailable` and claims no study.                               |
| Profile refresh availability    | `refresh-person-profile-v1`, through `isTalentIntelligenceProviderAvailable(config, "crustdata")`            | Without the gate and the Crustdata key the function answers `configuration_unavailable`, claims no request and only ends abandoned work.   |
| Active Member pair              | Every web door                                                                                               | A wrong or inactive pair answers `actor_forbidden`.                                                                                        |

The gate is not in readiness and not in the cloud forced-off list. Jobs that only compute from stored data run with the gate off. The career facts derive run, the talent intelligence sweep, the tenure baselines run and the role target ranking are such jobs.

| Door                                                     | Caller           | Outcomes                                                                                                   |
| -------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `private.reserve_talent_intelligence_spend`              | `provena_worker` | `admitted`, `cap_reached`, `already_settled`, `released`, `idempotency_conflict`, `invalid_request`.       |
| `private.settle_talent_intelligence_spend`               | `provena_worker` | `settled`, `not_sent`, `late_settled`, `unchanged`, `not_found`, `invalid_request`.                        |
| `private.release_stale_talent_intelligence_reservations` | `provena_worker` | `released` with a count, `invalid_request`. The limit is 1 to 1000.                                        |
| `private.load_talent_intelligence_policy`                | `provena_web`    | `loaded`, `actor_forbidden`. It never returns the Member who made the version.                             |
| `private.save_talent_intelligence_policy`                | `provena_web`    | `changed`, `unchanged`, `version_conflict`, `invalid_request` with problems, `actor_forbidden`.            |
| `private.load_talent_intelligence_spend`                 | `provena_web`    | `loaded`, `actor_forbidden`.                                                                               |
| `private.load_talent_role_brief_inputs`                  | `provena_worker` | `loaded`, `role_not_found`.                                                                                |
| `private.load_talent_role_brief_inputs_for_member`       | `provena_web`    | `loaded`, `role_not_found`, `actor_forbidden`.                                                             |
| `private.set_talent_role_function`                       | `provena_web`    | `set`, `cleared`, `unchanged`, `version_conflict`, `invalid_request`, `role_not_found`, `actor_forbidden`. |
| `private.load_market_company_as_of`                      | `provena_worker` | `loaded`, `invalid_request`.                                                                               |
| `private.load_market_openness_for_function`              | `provena_worker` | `loaded`, `invalid_request`.                                                                               |
| `private.load_market_openness_for_function_for_member`   | `provena_web`    | `loaded`, `invalid_request`, `actor_forbidden`.                                                            |
| `private.load_market_openness_for_person`                | `provena_worker` | `loaded`, `invalid_request`.                                                                               |

Any active Member may save the policy or correct a Role's function. There is no role model, and the Member is audited. A business refusal is an outcome. The doors raise only for a broken invariant. `packages/database/src/client.ts` refuses a web method on the worker runtime and the reverse.

### Openness for a team

1. A caller asks for 1 to 500 market companies and a function, through `loadMarketOpennessForFunction` or, for a Member, `loadMarketOpennessForFunctionForMember`, or for 1 to 500 people through `loadMarketOpennessForPeople`. The use cases are `packages/application/src/talent-intelligence/market-openness.ts`.
2. A batch the database would refuse is `invalid_request` with no call. The door answers each company in the order asked with its stored state, score, policy version and the live signals that count for the function.
3. `marketOpennessForFunction` in `packages/domain/src/talent-intelligence/role-openness.ts` weighs the signals with the rules in force of the policy version that scored the company, orders the reasons and writes each sentence as a template key with values.
4. The read runs with the gate off, takes no lock and writes nothing. A person's answer names their employer and is never put in an event or a log.

## The spend ledger

- The day is the UTC date of the transaction. A reservation belongs to the day it was admitted on, and a settle after midnight updates that earlier day.
- The cap is copied onto the day row when the first request of the day creates it. A policy change applies from the next day.
- The caller chooses the amount, from 1 to 1e9 micro-dollars. The ledger does not price calls.
- A key is unique for all time. A replay of a reserved key answers `admitted` with `wasReplayed`, unless the reservation is past its release time: the replay locks the day, releases the stale holds and answers `released`, so a call that outlived its hold is never admitted again. A replay with another purpose or amount is `idempotency_conflict`.
- Lock order is the day row, then the reservation. A reserve, a settle and a release of one day queue behind each other, so two reservations for the last dollar admit exactly one.
- Reaching the cap exactly is admitted. A late settle can take spent over the cap, because it records money already spent, and what is left never goes below zero.
- `private.load_talent_intelligence_spend` leaves stale reservations out of today's held figure. It returns today's cap, spent, held and remaining, and the day rows from today minus 29 through today by purpose over settled reservations.

## Policy settings

| Setting                                          | Default    | Member limits            | Takes effect         |
| ------------------------------------------------ | ---------- | ------------------------ | -------------------- |
| `daily_cap_micro_usd`                            | 50,000,000 | 1,000,000 to 500,000,000 | the next UTC day     |
| `reservation_timeout_minutes`                    | 30         | 5 to 1,440               | the next reservation |
| `company_lookup_reserve_micro_usd`               | 7,000      | 1,000 to 100,000         | the next reservation |
| `peer_tracking_daily_limit`                      | 25         | 0 to 200                 | the next request     |
| `manual_refresh_daily_limit`                     | 3          | 0 to 10                  | the next request     |
| `manual_refresh_max_companies`                   | 500        | 1 to 2,000               | the next request     |
| `refresh_headcount_move_min_percent`             | 10         | 1 to 100                 | the next load        |
| `refresh_headcount_move_min_people`              | 5          | 1 to 10,000              | the next load        |
| `refresh_openness_move_min_points`               | 10         | 1 to 100                 | the next load        |
| `market_leadership_arrival_fade_months`          | 9          | 1 to 120                 | the next read        |
| `market_tender_offer_fade_months`                | 6          | 1 to 120                 | the next read        |
| `company_enrichment_reserve_micro_usd`           | 600,000    | 100,000 to 5,000,000     | the next reservation |
| `crustdata_credit_price_micro_usd`               | 300,000    | 10,000 to 2,000,000      | the next reservation |
| `company_enrichment_daily_limit_micro_usd`       | 40,000,000 | 0 to 500,000,000         | the next reservation |
| `company_enrichment_not_found_retry_days`        | 90         | 30 to 365                | the next run         |
| `market_recent_raise_months`                     | 6          | 1 to 36                  | the next read        |
| `market_recent_raise_strength_level`             | 2          | 1 to 3                   | the next read        |
| `market_function_shrinking_months`               | 6          | 3 to 24                  | the next read        |
| `market_function_shrinking_min_decline_percent`  | 15         | 1 to 100                 | the next read        |
| `market_function_shrinking_high_decline_percent` | 30         | 1 to 100                 | the next read        |
| `market_function_shrinking_min_team_headcount`   | 10         | 1 to 10,000              | the next read        |
| `market_function_shrinking_min_gap_percent`      | 5          | 1 to 100                 | the next read        |
| `market_hiring_slowdown_average_months`          | 6          | 3 to 12                  | the next read        |
| `market_hiring_slowdown_min_drop_percent`        | 50         | 1 to 100                 | the next read        |
| `market_hiring_slowdown_min_average_open_jobs`   | 10         | 1 to 100,000             | the next read        |
| `market_hiring_slowdown_strength_level`          | 1          | 1 to 3                   | the next read        |
| `market_enrichment_fresh_days`                   | 62         | 31 to 365                | the next read        |
| `company_as_of_headcount_tolerance_months`       | 3          | 1 to 12                  | the next read        |
| `company_early_joiner_headcount_under`           | 50         | 2 to 100,000             | the next read        |
| `company_early_joiner_before_stage_rank`         | 5          | 1 to 11                  | the next read        |
| `tenure_baseline_min_company_stints`             | 10         | 10 to 1000               | the next run         |
| `tenure_baseline_min_size_band_stints`           | 30         | 10 to 10,000             | the next run         |
| `tenure_baseline_max_age_years`                  | 6          | 1 to 30                  | the next run         |
| `tenure_typical_from_percent`                    | 75         | 1 to 99                  | the next read        |
| `tenure_longer_from_percent`                     | 125        | 101 to 199               | the next read        |
| `tenure_much_longer_from_percent`                | 200        | 200 to 1000              | the next read        |
| `profile_refresh_stale_after_days`               | 120        | 30 to 730                | the next run         |
| `profile_refresh_min_interval_days`              | 30         | 7 to 365                 | the next request     |
| `profile_refresh_not_found_retry_days`           | 90         | 30 to 365                | the next request     |
| `profile_refresh_reserve_micro_usd`              | 600,000    | 100,000 to 5,000,000     | the next call        |
| `profile_refresh_daily_limit_micro_usd`          | 10,000,000 | 0 to 500,000,000         | the next call        |
| `role_study_max_age_days`                        | 60         | 7 to 365                 | the next request     |
| `role_study_sample_limit`                        | 300        | 30 to 500                | the next run         |
| `role_study_minimum_sample`                      | 30         | 10 to 500                | the next run         |
| `role_study_feeder_minimum_people`               | 3          | 3 to 50                  | the next read        |
| `role_study_title_minimum_people`                | 3          | 2 to 50                  | the next run         |
| `role_study_minimum_companies`                   | 10         | 1 to 50                  | the next run         |
| `role_study_size_range_percent`                  | 300        | 110 to 2000              | the next run         |
| `role_study_reserve_micro_usd_per_result`        | 9,000      | 1,000 to 100,000         | the next reservation |
| `role_study_daily_limit_micro_usd`               | 15,000,000 | 0 to 500,000,000         | the next reservation |
| `role_study_peer_tracking_count`                 | 5          | 0 to 25                  | the next run         |
| `outcome_stats_window_months`                    | 18         | 3 to 60                  | the next read        |
| `outcome_stats_minimum_sample`                   | 10         | 10 to 1,000              | the next read        |
| `talent_pool_not_now_revisit_months`             | 6          | 1 to 36                  | the next run         |
| `talent_pool_recent_contact_days`                | 90         | 30 to 365                | the next read        |
| `talent_pool_unusable_profile_days`              | 730        | 180 to 1,825             | the next run         |

The four enrichment settings are the money one monthly Crustdata call holds, the price of a credit that turns the reported credits into money, the most enrichment may hold and spend in one UTC day (0 pauses it), and the days a company Crustdata does not know waits. A call fixes the reserve and the price on its fetch row when it is admitted. They are read as described in [market-company-enrichment.md](market-company-enrichment.md).

The twelve data rule settings are the thresholds of the market signals `recent_raise`, `function_shrinking` and `hiring_slowdown`: the months a raise counts, the team window, the declines, the smallest team and the gap to the company, the hiring average window, the drop and the smallest average, the strengths as levels (1 low, 2 medium, 3 high) and the days a stored enrichment stays fresh. They are merged into the same rules in force, so a change answers an evaluation in flight `policy_changed`.

The three as of settings are the months within which a stored point counts as a company's headcount on a day, the headcount an early joiner joined under and the stage rank an early joiner joined before. They are read as described in [company-as-of.md](company-as-of.md).

The six tenure settings are the fewest stays a company baseline and a size band baseline need (never below 10), the years a stay may have ended ago, and the percentages of the usual stay that a person's months must reach to read as typical, longer and much longer. They are read as described in [tenure-baselines.md](tenure-baselines.md).

The five profile refresh settings are the age at which a profile is stale, the days before a person may be asked about again, the days before a person Crustdata did not return may be asked about again, the amount one lookup holds, and the most refreshes may hold and spend in one UTC day (0 pauses them). A call fixes the reserve and the credit price on its refresh row when it is admitted. They are read as described in [person-profile-refresh.md](person-profile-refresh.md).

The ten role study settings are the age after which a study is old, the people one search asks for, the sample below which a study is thin, the fewest people a feeder and a title need, the fewest comparison companies before the size range widens, the range as a percentage of the client's size, the amount reserved for each person asked for, the most studies may hold and spend in one UTC day (0 pauses them) and how many feeders a settled study asks to be tracked. A study pins the settings it runs under when it begins. They are read as described in [role-talent-studies.md](role-talent-studies.md).

The three talent pool settings are the months a person who said "not now" is not offered again, the days after Provena contacted a person for any Role during which the pool does not offer them, and the days without a usable profile after which an entry is closed. They are read as described in [talent-pool.md](talent-pool.md).

The eleven role target settings are the list's length, the weights of its five parts, the openness points that count as full and the points that count as a move, how many industry companies are read, how many places make a move and how many feeders the hints carry. They are read as described in [role-target-recommendations.md](role-target-recommendations.md).

The two fade settings feed market scoring. `private.market_signal_rules_in_force` merges them into the market rules the evaluation and the news grounding read, as described in [market-openness-score.md](market-openness-score.md), so a change answers an evaluation in flight `policy_changed`.

`private.talent_intelligence_policy_limits` and `packages/domain/src/talent-intelligence/policy.ts` hold the same table. The catalogue test fails when a column, a default or a limit differs, or when a limit lies outside its column's own check. The purposes `company_enrichment`, `role_study`, `profile_refresh` and `company_lookup` are one helper, `private.talent_intelligence_spend_purpose_is_known`, which the table check and the reserve door both read. The same test checks it against the domain list.

## Role brief

The brief is computed on every read and never stored. `private.talent_role_brief_inputs` is the one place that reads the Role Brain tables for it, and the two read doors are thin wrappers over it.

### What a brief holds

| Part             | Source                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------- |
| Role and Company | `app.roles` and `app.companies`: the title as written, the Company name and primary domain.         |
| Function         | A Member's correction, else the title rules in `role-function.ts`.                                  |
| Seniority        | The approved version's band, as its minimum and maximum level. The years are not part of the brief. |
| Must-haves       | The approved version's `must_have` items, with text and stable key, in ordinal order.               |
| Target companies | The approved version's `target_company` items, as text. Nothing resolves them to a company.         |
| Location rules   | The approved version's `location_rule` items, as text.                                              |
| Client stage     | `app.client_company_stages` for the Role's Company, or null while no stage is known.                |
| Source           | The approved version's id, number and approval time.                                                |

The approved version is `app.role_brains.latest_approved_version_id` joined to its approval row. A current draft is never read. Items from any other section are not returned, so salary, selling points and nice-to-haves never leave the database through this door. No door returns a Member id.

### Not ready

A Role is in scope when it is not archived and its Company is active. Any other Role is `role_not_found`. In scope, the brief is `not_ready` and names every missing part, in this order and once each:

| Missing part          | When                                                      |
| --------------------- | --------------------------------------------------------- |
| `approved_role_brain` | The Role has no approved Role Brain version.              |
| `seniority_band`      | There is no approved version, or its band is null.        |
| `function`            | No correction exists and no title rule matches the title. |

A missing client stage is not a reason. The brief is ready with a null stage and the reader decides. Nothing guesses a missing part, and no model is called to classify a title.

### Function

The list is closed. `packages/domain/src/talent-intelligence/role-function.ts` holds the keys, the ordered title rules and the mapping to the Crustdata `function_category` labels. The title is normalised first, and the first matching rule wins. A title with the word engineer, engineering or developer is an engineering title, whatever follows it, except a sales or solutions engineer, which is sales, and a support, success, implementation or onboarding engineer, which is customer success. A rule never gives `other`. A Member's correction beats the rule, and a Member can choose `other`.

| Key                | Crustdata label              |
| ------------------ | ---------------------------- |
| `sales`            | Sales                        |
| `engineering`      | Engineering                  |
| `product`          | Product Management           |
| `marketing`        | Marketing                    |
| `customer_success` | Customer Success and Support |
| `operations`       | Operations                   |
| `finance`          | Finance                      |
| `people`           | Human Resources              |
| `design`           | Arts and Design              |
| `legal`            | Legal                        |
| `research`         | Research                     |
| `consulting`       | Consulting                   |
| `other`            | none                         |

The labels are the ones in `sourcingFunctionVocabulary` in `packages/contracts/src/sourcing-field-catalog.ts`, and a test in `packages/application/test/talent-intelligence/role-brief.test.ts` checks that each is mapped once. The keys are also listed in `private.talent_role_function_is_known`, which the correction table's check reads, and `scripts/database/talent-intelligence-role-function-catalogue.test.ts` fails when the two lists differ.

The sweep reads each Role's function this way and its approved Role Brain seniority band, and records both as the Role's kind in `app.talent_role_kinds`, archived Roles included. The outcome stats read the kind in SQL, where the title rules do not exist. See [talent-intelligence-outcomes.md](talent-intelligence-outcomes.md).

### Fingerprint

`talentRoleBriefFingerprint` is a SHA-256 over a canonical JSON array of the brief's content in a fixed field order, led by a version number. It covers the Role, the Company, the title, the function key, both levels, the three item lists as text in order, and the stage figures. It leaves out the source version, the approval time, whether the function came from a rule or a Member, the item keys, the stage's source and the band's years. The same content gives the same fingerprint, so a job can compare it with the one it stored to see whether the brief changed. Nothing stores it yet.

## Restore

The change table is exported and the version table is rebuilt. Both triggers that keep the versions whole are constraint triggers, so a snapshot restore keeps them enabled. The after-insert trigger on `app.talent_intelligence_policy_changes` writes the version rows from the exported change rows. The guard on `app.talent_intelligence_policy_versions` refuses a Member version without its change row.

## Invariants

- The held total of a day equals the sum of that day's `reserved` reservations.
- The spent total of a day equals the sum of the settled costs of its `settled` reservations, late ones included.
- An admitted reservation never takes spent plus held over the day's cap.
- Every Member version has a change row with the same id and version number. Version 1 is never written again.
- A company enrichment reserves from this ledger inside `private.begin_market_company_enrichment`, and its fetch row names the reservation. A call is admitted only when what enrichment holds and has spent that UTC day, plus its reserve, is within `company_enrichment_daily_limit_micro_usd`.
- The ledger reads and writes no `market_` or `autonomous_sourcing_` object, and the tracker's cap is separate from this one. A company lookup reserves from this ledger inside `private.begin_market_tracking_lookup`, and the request row names the reservation.
- The brief doors write nothing and never read a draft, a section the brief does not carry, or a Member id. Only `private.set_talent_role_function` writes, and only the correction row and its audit row.
- A Role has at most one correction row, and its version rises by one on each set or clear and never restarts. A writer that read an older version is always answered `version_conflict`.
- Brief text (must-haves, location rules, target companies) is never logged, put in an event or sent to Sentry.

## Known gaps

- No screen calls the web doors.
- Only the company tracking lookup, the company enrichment, the profile refresh and the role study reserve spend, and each does so in SQL inside its begin door. No job calls the worker reserve or settle doors, and nothing calls the release door on a schedule.
- The worker runtime has no read door for the policy.
- No screen calls the brief doors. The role study function reads the brief, and no other job does yet.
- Only the Beta company page reads openness for a team, through the Member door. No job calls the two worker doors by team and by person yet.
- A title no rule matches has no function until a Member corrects it. No model classifies it.
- The brief reads the current Role Brain only. A second source implements `TalentRoleBriefSource`.
- A team name in a company enrichment is mapped to the function list by its label with case and punctuation ignored. A name no label matches is stored as `other` with the name kept, and no model classifies it.
