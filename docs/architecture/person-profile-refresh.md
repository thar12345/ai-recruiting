# Person profile refresh

A stored profile is a photograph: a search writes it and nothing looks at the person again unless a later search returns them. A profile refresh asks Crustdata for one person by LinkedIn URL, stores the answer when it changed, and records a change of current employer. It runs when the talent pool is about to match the person to a Role, when the person waits in a Role's Ready pool with a stale profile, and when a Member asks. The money comes from the ledger in [talent-intelligence.md](talent-intelligence.md), the stored profiles are those of [sourcing-runs.md](sourcing-runs.md), and the stints a new profile changes are rebuilt by [career-facts.md](career-facts.md).

## Flow

### Request

1. A caller asks for one person. A Member calls `private.request_person_profile_refresh`, optionally for a Role. The talent pool calls `private.request_person_profile_refresh_for_pool_match` and must name a Role. The hourly run calls `private.queue_ready_pool_profile_refreshes`.
2. Every request goes through `private.queue_person_profile_refresh`. It takes an advisory key for the person, so two requests for one person serialize.
3. It answers `person_not_found`, `role_not_found` or `suppressed` first. The Role must not be archived and its Company must be active, and the Company must not suppress the person.
4. It then answers `already_requested` when the person has a pending or dispatching row, `not_refreshable` with a reason, `recently_checked` or `not_found_recently` with the time the person may be asked again, or writes a `pending` row.
5. A Member request and a pool match request also write the outbox event `provena/person-profile-refresh.requested.v1` in the same transaction. A Ready pool request writes no event, and the hourly claim finds it.

### Who may be asked

A person is refreshable when they are not merged, have a current snapshot from `crust` or `exa`, and hold a LinkedIn URL identifier. The reasons otherwise are `merged`, `no_profile`, `unsupported_source` and `no_linkedin_url`. Every refreshable person is asked of Crustdata, including a person Exa found, because Exa has no lookup of one person.

A person is asked at most once in `profile_refresh_min_interval_days`, whoever asks. The next time is the latest of:

- the profile's date plus the interval, where the date is the later of the snapshot's own date and the last completed check that found a profile;
- the last failed, ambiguous or interrupted paid attempt plus the interval;
- the last check that did not find the person plus `profile_refresh_not_found_retry_days`.

`personProfileRefreshNextEligibleAt` in `packages/domain/src/talent-intelligence/profile-refresh.ts` and `private.person_profile_refresh_next_eligible_at` are the same rule. `packages/domain/src/talent-intelligence/profile-refresh.vectors.json` holds the cases and the pgTAP suite and the domain tests both run them. A profile is stale when it is as old as `profile_refresh_stale_after_days`.

### Ready pool queue

The hourly run tops up the open Ready pool requests to 25. It walks the candidacies a window at a time, by candidacy id after the cursor in `app.person_profile_refresh_queue_cursor`. The window is taken by primary key before any join or filter, so a run costs the window and never the pool. The cursor moves to the window's last id whatever the window held, and a window that comes back short starts the walk again from the lowest id. People who cannot be asked therefore never keep an eligible person out of a later window.

Within the window the door keeps the people with an approved candidacy and a Crustdata or Exa snapshot who are not merged, hold a LinkedIn URL identifier, are stale by `private.person_profile_fresh_at` and are not held by the interval, the not-found wait or a failed attempt. Each gets one Role: the one whose candidacy changed last, among Roles that are not archived, whose Company is active and does not suppress the person. The stalest profiles of the window come first, so an Exa crawl date counts as it does in the eligibility rule. The key is `ready-pool:<person>:<UTC day>`. A run that finds the pool full queues nothing and does not move the cursor.

### Claim

1. `claimPersonProfileRefreshes` runs `private.claim_person_profile_refreshes`. It ends the paid attempts a crash left behind, expires requests nobody worked in 14 days as `not_sent` with `expired`, and names up to 20 pending requests, a Member's first, then the pool match, then the Ready pool. Each origin is read in its own order through `person_profile_refreshes_claim_idx`, so the claim never sorts the pending rows.
2. A dispatching row older than 15 minutes ends `interrupted`, is charged its reserve and is never sent again.
3. The claim names no person.

### Begin

`private.begin_person_profile_refresh` locks the refresh row and checks the request again before any money moves. A row that is not pending answers `not_eligible`. A request that no longer holds ends `not_sent` with a code: `merged`, `not_refreshable`, `no_linkedin_url`, `role_unavailable`, `suppressed`, `no_longer_due` or `connection_unavailable`.

Then, in order:

1. The account's Crustdata pacing is applied through `private.admit_crust_token_rate` for the `profile` endpoint at 15 calls a minute. When it is not time, the door answers `waiting` with the time.
2. The day's refresh share is checked. What refreshes hold and have spent that UTC day, plus the reserve, over `profile_refresh_daily_limit_micro_usd` answers `daily_limit_reached`. A limit of 0 pauses refreshes.
3. The reservation `person-profile-refresh:<refresh id>:<attempt>` is written under the talent intelligence cap with the purpose `profile_refresh`. The cap answers `cap_reached`.
4. The row becomes `dispatching` with the reserve and the credit price fixed, in the same transaction, before the call.
5. A unique index on the person and the UTC day of dispatch makes a second paid attempt for one person on one day impossible. It answers `not_eligible` and rolls the reservation back.

`admitted` carries the canonical URL, the current snapshot and its career history. Provider calls run outside every transaction.

### Call and record

1. The worker calls `createCrustPersonProfileRefresh` in `packages/integrations/src/crust/person-profile-refresh.ts`. It wraps the Crustdata person enrich by URL at the `profile` projection the search stores. It never retries.
2. The answer is one of `matched`, `not_found`, `redacted`, `failed`, `ambiguous` or `refused`. A refusal before any charge carries the cooldown the answer gave.
3. A matched profile is normalised by the sourcing normaliser. `private.read_profile_career_history` reads both histories, and `detectPersonProfileMove` decides whether the employer changed.
4. `private.record_person_profile_refresh` settles the spend at the reported credits and the attempt's price, or at the reserve as an estimate when none were reported. It then stores the answer.
5. A refusal releases the reservation and returns the row to `pending` with `not_before` at the later of the cooldown and 15 minutes. The third refusal ends it `not_sent` with `retries_exhausted`.

### Storing the answer

The record door writes the identifiers, the snapshot and the person with the statements of `private.persist_sourcing_run_chunk_bound`, copied word for word between `persist-parity` markers in the migration, because that door needs a running sourcing run. `scripts/database/talent-intelligence-profile-refresh-catalogue.test.ts` fails when a copy differs from the original in `supabase/migrations/20261104233200_check_suppression_once_per_persist_chunk.sql`.

- An identifier held by another person, or a snapshot of another person, ends the row `failed` with `identity_conflict`. A merged person ends it `merged`, and a suppressed one `suppressed`. Nothing is stored.
- An identical profile adds no snapshot. The outcome is `unchanged` and only the check time moves.
- A new profile becomes the person's current snapshot, so the career facts claim names the person `snapshot_changed`.
- When both histories link to one tracked company, or compare as one employer, there is no move. Otherwise a `person_moves` row is stored and the outcome is `moved`.

### Move rule

`detectPersonProfileMove` compares the current stints of both histories, built by `buildPersonCareerFacts`. The employer is the same when the provider company id, the domain or the normalised name matches. The month is stored only when the start precision is month and `personProfileMovedMonthIsInRange` accepts it: the first of a month from 1900-01-01 to the first of next month in UTC. A profile that dates the new job outside that range keeps the move with no month, because the door refuses the whole call otherwise and a paid, valid profile would be lost. `private.person_profile_refresh_moved_month_is_valid` is the same rule, and `packages/domain/src/talent-intelligence/profile-refresh.vectors.json` holds the cases for both.

## Components

| Layer            | File                                                                         |
| ---------------- | ---------------------------------------------------------------------------- |
| Domain           | `packages/domain/src/talent-intelligence/profile-refresh.ts`                 |
| Domain policy    | `packages/domain/src/talent-intelligence/policy.ts`                          |
| Application      | `packages/application/src/talent-intelligence/profile-refresh.ts`            |
| Database adapter | `packages/database/src/talent-intelligence/profile-refresh-repository.ts`    |
| Provider adapter | `packages/integrations/src/crust/person-profile-refresh.ts`                  |
| Event contract   | `packages/contracts/src/outbox-events.ts`                                    |
| Function         | `apps/workflows/src/inngest/refresh-person-profile.ts`                       |
| Migration        | `supabase/migrations/20261130011349_talent_intelligence_profile_refresh.sql` |
| Database tests   | `supabase/tests/371_talent_intelligence_profile_refresh.test.sql`            |
| Catalogue tests  | `scripts/database/talent-intelligence-profile-refresh-catalogue.test.ts`     |
| Concurrency lane | `scripts/local/verify-talent-intelligence-spend-concurrency.ts`              |

## Data

| Table                                     | Purpose                                                                                                      | Status                                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `app.person_profile_refreshes`            | One request, its paid attempt and its answer. `person_id -> people`, the Role and the Member.                | `pending`, `dispatching`, `completed`, `failed`, `ambiguous`, `interrupted`, `not_sent` |
| `app.person_moves`                        | One change of current employer a refresh found. `refresh_id -> person_profile_refreshes`.                    | none                                                                                    |
| `app.person_profile_refresh_queue_cursor` | The one row that keeps the Ready pool queue's place between runs: the last candidacy id and the window size. | none                                                                                    |

A refresh row has an origin (`member`, `pool_match` or `ready_pool`), an outcome once completed (`changed`, `unchanged`, `moved` or `not_found`) and a result code. Partial unique indexes keep one open request per person and one paid attempt per person per UTC day. A move row holds both employers' names and tracked company ids and the month the new job started. Every foreign key of both tables restricts a delete, so a person, Role, snapshot or company that a refresh names is never removed from under it, and an erasure deletes the moves and then the refreshes. Row level security is on, no runtime role holds a table privilege, and the backup role can read all three tables. The backup classification marks the refresh and move tables `exported` and the cursor `migration-recreated`, because the migration seeds its one row.

## Doors and settings

| Door                                                    | Caller           | Outcomes                                                                                                                                                                                                         |
| ------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.request_person_profile_refresh`                | `provena_web`    | `requested`, `already_requested`, `recently_checked`, `not_found_recently`, `suppressed`, `not_refreshable`, `person_not_found`, `role_not_found`, `idempotency_conflict`, `invalid_request`, `actor_forbidden`. |
| `private.load_person_profile_refreshes`                 | `provena_web`    | `loaded`, `person_not_found`, `actor_forbidden`.                                                                                                                                                                 |
| `private.request_person_profile_refresh_for_pool_match` | `provena_worker` | The request outcomes without `actor_forbidden`.                                                                                                                                                                  |
| `private.queue_ready_pool_profile_refreshes`            | `provena_worker` | `queued`, `empty`, `invalid_request`.                                                                                                                                                                            |
| `private.claim_person_profile_refreshes`                | `provena_worker` | `claimed`, `empty`, `invalid_request`.                                                                                                                                                                           |
| `private.begin_person_profile_refresh`                  | `provena_worker` | `admitted`, `waiting`, `cap_reached`, `daily_limit_reached`, `not_eligible`, `ended`, `not_found`, `invalid_request`.                                                                                            |
| `private.read_profile_career_history`                   | `provena_worker` | `read`, `invalid_request`.                                                                                                                                                                                       |
| `private.record_person_profile_refresh`                 | `provena_worker` | `recorded`, `released`, `unchanged`, `not_found`, `invalid_request`.                                                                                                                                             |

A request answer never carries the cost, the reservation, the Member or the key. `packages/database/src/client.ts` serves the two Member doors to the web runtime and the six others to the worker runtime. The adapter reads every answer with exact keys and a closed vocabulary.

| Setting                                 | Default    | Member limits        | Takes effect     |
| --------------------------------------- | ---------- | -------------------- | ---------------- |
| `profile_refresh_stale_after_days`      | 120        | 30 to 730            | the next run     |
| `profile_refresh_min_interval_days`     | 30         | 7 to 365             | the next request |
| `profile_refresh_not_found_retry_days`  | 90         | 30 to 365            | the next request |
| `profile_refresh_reserve_micro_usd`     | 600,000    | 100,000 to 5,000,000 | the next call    |
| `profile_refresh_daily_limit_micro_usd` | 10,000,000 | 0 to 500,000,000     | the next call    |

## Function

`refresh-person-profile-v1` has two triggers, the outbox event and a cron at minute 11 of every hour in UTC. Concurrency is 1 and retries are 3. There is no `onFailure`, because the next claim settles a call a crash left behind.

1. It opens a correlation id and tops up the Ready pool requests.
2. Each round is one step that claims up to 5 requests and runs begin, call and record for each. A run ends after 20 rounds with `round_limit`.
3. A `waiting` answer sleeps until the pacing time. A `cap_reached` or `daily_limit_reached` answer stops the run, and the requests stay pending for the next hour.
4. An account-level refusal (credentials, entitlement, credits or rate limit) stops the run.

The event carries ids only. A step's output is ids, codes and counts. See [background-functions.md](background-functions.md).

## Gates and authority

| Gate or rule                      | What it guards                                                                             | Fail-closed behaviour                                                                                                                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TALENT_INTELLIGENCE_ENABLED`     | `createPersonProfileRefreshProvider` in `apps/workflows/src/lib/person-profile-refresh.ts` | Without the gate and `CRUSTDATA_API_KEY` the function answers `configuration_unavailable` and claims no request. It ends abandoned work only: crashed attempts and requests nobody worked in 14 days. |
| Active Member pair                | The two Member doors                                                                       | A wrong or inactive pair answers `actor_forbidden`.                                                                                                                                                   |
| Company suppression               | Request, begin and record, for the request's Role                                          | A suppressed person is never asked and an answer for one is never stored.                                                                                                                             |
| Spend cap and refresh daily share | Begin                                                                                      | `cap_reached` and `daily_limit_reached` write nothing.                                                                                                                                                |

## Invariants

- The reservation and the dispatching row are written before the paid call, in one transaction.
- A person has at most one open request and at most one paid attempt in a UTC day.
- A call a crash left behind is charged its reserve and never sent again.
- No event, claim or step output names a person, a URL, a title or a profile.
- An unchanged answer stores no snapshot and no move.

## Known gaps

- The Crustdata answer shape is read from a fixture, not a recorded live answer.
- No screen calls the Member doors, and no objection or erasure check runs before a request.
- A person whose profile Crustdata redacted is recorded as not found, with the code `provider_redacted`.
