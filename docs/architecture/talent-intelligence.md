# Talent intelligence

The talent intelligence module has a policy a Member can change with a reason, and a daily spend ledger of its own with its own cap. A paid call reserves an amount before it is made and settles its real cost after. The module's code lives in a `talent-intelligence` folder of the domain, application and database packages, apart from the market tracker and autonomous sourcing.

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

## Components

| Layer              | File                                                             |
| ------------------ | ---------------------------------------------------------------- |
| Domain policy      | `packages/domain/src/talent-intelligence/policy.ts`              |
| Domain spend       | `packages/domain/src/talent-intelligence/spend.ts`               |
| Application spend  | `packages/application/src/talent-intelligence/spend.ts`          |
| Application policy | `packages/application/src/talent-intelligence/policy.ts`         |
| Spend adapter      | `packages/database/src/talent-intelligence/spend-repository.ts`  |
| Policy adapter     | `packages/database/src/talent-intelligence/policy-repository.ts` |
| Gate helper        | `apps/workflows/src/lib/talent-intelligence.ts`                  |
| Catalogue test     | `scripts/database/talent-intelligence-policy-catalogue.test.ts`  |
| Concurrency lane   | `scripts/local/verify-talent-intelligence-spend-concurrency.ts`  |

Each package exports the folder through one `export *` line in its main barrel. The domain functions are pure and take the time as an argument. The database applies the same rules under its transaction time.

## Data

| Table                                        | Purpose                                                                                                                             | Status                                        | Backup                |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | --------------------- |
| `app.talent_intelligence_policy_versions`    | One immutable row per policy version. Version 1 is the migration seed. Every other row is written by the trigger from a change row. | none                                          | `migration-recreated` |
| `app.talent_intelligence_policy_changes`     | One append-only row per Member save: the version, the complete settings, the changed keys, the reason and the Member.               | none                                          | `exported`            |
| `app.talent_intelligence_spend_days`         | One row per UTC day: the cap copied from the policy, the held total, the spent total and a lock version.                            | none                                          | `exported`            |
| `app.talent_intelligence_spend_reservations` | One row per paid call, with a key that is unique for all time, a purpose, the held amount, the settled cost and the release time.   | `reserved`, `settled`, `not_sent`, `released` | `exported`            |

No table holds personal data except `change_reason`, which is free text a Member types. No runtime role holds a privilege on any of them. The backup role reads them through a `backup_select` policy.

A reservation moves from `reserved` to `settled`, `not_sent` or `released`. A `released` reservation moves to `settled` when its cost arrives late, and keeps its `released_at`.

## Gates and authority

| Gate or rule                  | What it guards                                                               | Fail-closed behaviour                                                                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `TALENT_INTELLIGENCE_ENABLED` | `reserveTalentIntelligenceSpend` and `isTalentIntelligenceProviderAvailable` | Workflows only, exact `1`. Blank or absent answers `gate_closed` and makes no database call. Any other value fails config parsing by name. |
| Provider key                  | `isTalentIntelligenceProviderAvailable`                                      | A provider needs the gate and its own key. Neither alone selects it.                                                                       |
| Active Member pair            | The three web doors                                                          | A wrong or inactive pair answers `actor_forbidden`.                                                                                        |

The gate is not in readiness and not in the cloud forced-off list. Jobs that only compute from stored data run with the gate off.

| Door                                                     | Caller           | Outcomes                                                                                             |
| -------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------- |
| `private.reserve_talent_intelligence_spend`              | `provena_worker` | `admitted`, `cap_reached`, `already_settled`, `released`, `idempotency_conflict`, `invalid_request`. |
| `private.settle_talent_intelligence_spend`               | `provena_worker` | `settled`, `not_sent`, `late_settled`, `unchanged`, `not_found`, `invalid_request`.                  |
| `private.release_stale_talent_intelligence_reservations` | `provena_worker` | `released` with a count, `invalid_request`. The limit is 1 to 1000.                                  |
| `private.load_talent_intelligence_policy`                | `provena_web`    | `loaded`, `actor_forbidden`. It never returns the Member who made the version.                       |
| `private.save_talent_intelligence_policy`                | `provena_web`    | `changed`, `unchanged`, `version_conflict`, `invalid_request` with problems, `actor_forbidden`.      |
| `private.load_talent_intelligence_spend`                 | `provena_web`    | `loaded`, `actor_forbidden`.                                                                         |

Any active Member may save the policy. There is no role model, and the Member and the reason are audited. A business refusal is an outcome. The doors raise only for a broken invariant. `packages/database/src/client.ts` refuses a web method on the worker runtime and the reverse.

## The spend ledger

- The day is the UTC date of the transaction. A reservation belongs to the day it was admitted on, and a settle after midnight updates that earlier day.
- The cap is copied onto the day row when the first request of the day creates it. A policy change applies from the next day.
- The caller chooses the amount, from 1 to 1e9 micro-dollars. The ledger does not price calls.
- A key is unique for all time. A replay of a reserved key answers `admitted` with `wasReplayed`, unless the reservation is past its release time: the replay locks the day, releases the stale holds and answers `released`, so a call that outlived its hold is never admitted again. A replay with another purpose or amount is `idempotency_conflict`.
- Lock order is the day row, then the reservation. A reserve, a settle and a release of one day queue behind each other, so two reservations for the last dollar admit exactly one.
- Reaching the cap exactly is admitted. A late settle can take spent over the cap, because it records money already spent, and what is left never goes below zero.
- `private.load_talent_intelligence_spend` leaves stale reservations out of today's held figure. It returns today's cap, spent, held and remaining, and the day rows from today minus 29 through today by purpose over settled reservations.

## Policy settings

| Setting                       | Default    | Member limits            | Takes effect         |
| ----------------------------- | ---------- | ------------------------ | -------------------- |
| `daily_cap_micro_usd`         | 50,000,000 | 1,000,000 to 500,000,000 | the next UTC day     |
| `reservation_timeout_minutes` | 30         | 5 to 1,440               | the next reservation |

`private.talent_intelligence_policy_limits` and `packages/domain/src/talent-intelligence/policy.ts` hold the same table. The catalogue test fails when a column, a default or a limit differs, or when a limit lies outside its column's own check. The purposes `company_enrichment`, `role_study` and `profile_refresh` are one helper, `private.talent_intelligence_spend_purpose_is_known`, which the table check and the reserve door both read. The same test checks it against the domain list.

## Restore

The change table is exported and the version table is rebuilt. Both triggers that keep the versions whole are constraint triggers, so a snapshot restore keeps them enabled. The after-insert trigger on `app.talent_intelligence_policy_changes` writes the version rows from the exported change rows. The guard on `app.talent_intelligence_policy_versions` refuses a Member version without its change row.

## Invariants

- The held total of a day equals the sum of that day's `reserved` reservations.
- The spent total of a day equals the sum of the settled costs of its `settled` reservations, late ones included.
- An admitted reservation never takes spent plus held over the day's cap.
- Every Member version has a change row with the same id and version number. Version 1 is never written again.
- The ledger reads and writes no `market_` or `autonomous_sourcing_` object, and the tracker's cap is separate from this one.

## Known gaps

- No screen calls the web doors.
- No job calls the worker doors, and nothing calls the release door on a schedule.
- The worker runtime has no read door for the policy.
