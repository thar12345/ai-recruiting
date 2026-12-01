# Role talent studies

A role study answers who holds a Role's kind of job at companies like the client's, and where they came from. One paid Crustdata search samples the people who currently hold the Role's function and seniority at a set of comparison companies. The study keeps counts: the previous employers, the titles and the months in the job. It never keeps a person. The money comes from the ledger in [talent-intelligence.md](talent-intelligence.md), the Role is read through its brief, and the comparison companies and the early joiner answers come from [market-company-tracking.md](market-company-tracking.md) and [company-as-of.md](company-as-of.md).

## Flow

### Request

1. A Member calls `private.request_role_talent_study_for_member`. The hourly sweep calls `private.request_role_talent_study`. Both pass the fingerprint of the Role's brief, which exists only in TypeScript, and an idempotency key.
2. Both go through `private.queue_role_talent_study` under the Role's advisory key. It answers a replayed key first, then `already_active` when the Role has a `queued` or `sampling` study.
3. With no study of the fingerprint it requests with the reason `first`, or `brief_changed` when the Role has an older study. A completed or thin study of the fingerprint younger than `role_study_max_age_days` answers `already_current`. An older one is requested as `aged`.
4. A failed study of the fingerprint inside the age answers `recently_failed` to the sweep. A Member may retry it. A Member's request always carries the reason `member`.
5. A Member request writes the outbox event `provena/role-talent-study.requested.v1` in the same transaction. A sweep request writes none, and the function's own cron claims it.

### Sweep

1. The cron run calls `private.walk_role_talent_study_roles` for the next window of up to 100 Roles by key. The place is the row of `app.role_talent_study_cursors`, so a walk over more Roles than one run reads resumes where it stopped. A door that cannot take the row answers `busy`.
2. For each active Role without an active study, `requestDueRoleTalentStudies` loads the brief. A Role whose brief is not ready or whose function is `other` is counted and skipped. Any other Role is requested under the key `<role>:<fingerprint>:<UTC day>`.
3. A run reads at most 10 windows and stops at the end of a lap or at `busy`.

### Claim

`private.claim_role_talent_study` first ends the paid calls a crash left behind. A `sampling` study that has sampled for 15 minutes or more fails as `interrupted`, is charged its reserve and is never sent again. Then it names one `queued` study that is due, a Member's first, then the oldest, leaving out the ids the run has finished. An event run names the study the event carries.

### Comparison set

1. The step loads the brief again. A study whose Role is gone, whose brief is not ready, whose fingerprint changed or whose function has no provider label ends through `private.end_role_talent_study` with a code and no spend.
2. `private.read_role_talent_study_companies` returns the client's market company, the companies the brief names that resolve to exactly one, and up to 2000 tracked companies that share an industry label, by key. It returns no name or domain, at most 100 industry keys of at most 200 characters for each company, and whether the candidates were cut.
3. `decideRoleTalentComparisonSet` takes the named companies first, in the brief's order. Then it takes the tracked companies in the size range around the client's headcount, closest first, up to 50. When fewer than `role_study_minimum_companies` qualify and the size is known, the range widens once.
4. The client's size is the brief's stage headcount, else its own market row, else unknown. An unknown size means no range and no widening. A company without a usable Crustdata id is counted and never named.
5. A read the repository cannot use for this study ends the study with `companies_unreadable` and no spend, so the claim does not name it again. A read that fails to run raises and the retry tries again.

### Begin

`private.begin_role_talent_study` locks the Role, the study, the Crustdata pacing gate, the day and the reservation, in that order. It answers `waiting` with the time when the account's pacing says to wait, `daily_limit_reached` over `role_study_daily_limit_micro_usd`, and `cap_reached` over the ledger's cap. Otherwise it writes the reservation `role-talent-study:<study id>:<attempt>` with the purpose `role_study` and the sampling row in one transaction, and pins the policy settings to the study. It also keeps on the study whether the candidates were cut. A change of policy between claim and begin never invalidates a paid answer.

### Call and complete

1. The worker calls `createCrustRoleTalentSample`, outside any transaction. It sends one `/person/search` page with exactly three filters, the Crustdata company ids, the function label and the seniority labels. It asks for the jobs and the normalised title and nothing else.
2. `selectRoleTalentEligiblePeople` keeps a person when one current job matches the set, the function and the band. `roleTalentEarlyJoinerQuestions` asks the as of door about each match with a usable start. A failed lookup leaves the early joiner count unknown and keeps the sample, which was paid for.
3. `buildRoleTalentStudyResult` counts the sample and the worker drops it. `private.complete_role_talent_study` settles the spend at the credits reported, or at the reserve as an estimate, and stores the counts.
4. A sample below `role_study_minimum_sample` is `thin`, otherwise `completed`. A refusal releases the reservation and returns the study to `queued` with `not_before` at the later of the cooldown and 15 minutes. The third refusal fails it with `retries_exhausted`. A paid answer the door cannot read settles as a failure with `payload_refused`.

### Feeders as peers

After a study settles completed or thin, the function asks for a ranking of the Role under the key `study:<study id>`, as described in [role-target-recommendations.md](role-target-recommendations.md). The companies the brief names are resolved by `private.talent_named_market_companies`, which the study and the ranking share.

After a study settles usable, the function reads up to `role_study_peer_tracking_count` visible feeders that have a Crustdata id, a name of their own and no tracked market company. It asks the tracker for each as a peer, under the key `role-study:<study id>:<Crustdata id>`. The first `limit_reached` stops the asking.

## What a study keeps

| Count          | Meaning                                                                                              |
| -------------- | ---------------------------------------------------------------------------------------------------- |
| Feeders        | Previous employers, keyed `crust:<id>` or `name:<folded name>`, with people, share and median months |
| Titles         | The matching jobs' titles grouped under the provider's normalised title when it sent one             |
| Role tenure    | The median months in the current job and how many people it covers                                   |
| Early joiners  | Per feeder, how many people joined their current company early, and how many were known              |
| Sample figures | Rows read, rows dropped, sample size and the provider's pool estimate when it reports one            |

A person counts once for each previous employer. An employer fewer than 3 people came from is not stored and is counted in the study's omitted feeders, because its figures would describe one or two people. A feeder below `role_study_feeder_minimum_people` is stored and hidden at read, and the floor is 3 whatever the setting. A title below `role_study_title_minimum_people` is dropped.

## Components

| Layer            | File                                                                             |
| ---------------- | -------------------------------------------------------------------------------- |
| Domain           | `packages/domain/src/talent-intelligence/role-talent-study.ts`                   |
| Domain policy    | `packages/domain/src/talent-intelligence/policy.ts`                              |
| Application      | `packages/application/src/talent-intelligence/role-talent-study.ts`              |
| Database adapter | `packages/database/src/talent-intelligence/role-talent-study-repository.ts`      |
| Provider adapter | `packages/integrations/src/crust/role-talent-sample.ts`                          |
| Event contract   | `packages/contracts/src/outbox-events.ts`                                        |
| Function         | `apps/workflows/src/inngest/run-role-talent-study.ts`                            |
| Composition      | `apps/workflows/src/lib/role-talent-study.ts`                                    |
| Fake provider    | `packages/testkit/src/role-talent-sample-fake.ts`                                |
| Migration        | `supabase/migrations/20261130133905_talent_intelligence_role_talent_studies.sql` |
| Database tests   | `supabase/tests/406_talent_intelligence_role_talent_studies.test.sql`            |
| Catalogue tests  | `scripts/database/talent-intelligence-role-talent-study-catalogue.test.ts`       |

## Data

| Table                           | Purpose                                                                                                         | Status                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `app.role_talent_studies`       | One request, its fence and its figures. `role_id -> roles`, the Member, the policy version and the reservation. | `queued`, `sampling`, `completed`, `thin`, `failed` |
| `app.role_talent_study_feeders` | The counts of one previous employer for a settled study. `study_id -> role_talent_studies`, cascade delete.     | none                                                |
| `app.role_title_families`       | The count of one title for a settled study. `study_id -> role_talent_studies`, cascade delete.                  | none                                                |
| `app.role_talent_study_cursors` | The last Role key the sweep read, the laps completed and the Roles scanned. One row, `role_sweep`.              | none                                                |

A partial unique index allows one `queued` or `sampling` study per Role. No column holds a person, a profile, a URL or a provider response, and the migration's post-check fails on a column that looks like one. Row level security is on, no runtime role holds a table privilege, and the backup role can read the four tables. The backup classification marks the study, feeder and title tables `exported` and the cursor table `migration-recreated`, because the migration seeds its one row and a restore would collide with it. A restored sweep starts its lap again.

## Doors and settings

| Door                                           | Caller           | Outcomes                                                                                                                          |
| ---------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `private.request_role_talent_study_for_member` | `provena_web`    | `requested`, `already_active`, `already_current`, `role_not_found`, `idempotency_conflict`, `invalid_request`, `actor_forbidden`. |
| `private.load_role_talent_study_for_member`    | `provena_web`    | `loaded`, `role_not_found`, `actor_forbidden`.                                                                                    |
| `private.request_role_talent_study`            | `provena_worker` | `requested`, `already_active`, `already_current`, `recently_failed`, `role_not_found`, `idempotency_conflict`, `invalid_request`. |
| `private.walk_role_talent_study_roles`         | `provena_worker` | `listed`, `busy`, `invalid_request`.                                                                                              |
| `private.claim_role_talent_study`              | `provena_worker` | `claimed`, `empty`, `busy`, `not_due`, `not_found`, `invalid_request`.                                                            |
| `private.read_role_talent_study_companies`     | `provena_worker` | `read`, `not_found`, `invalid_request`.                                                                                           |
| `private.begin_role_talent_study`              | `provena_worker` | `admitted`, `waiting`, `daily_limit_reached`, `cap_reached`, `not_eligible`, `brief_changed`, `not_found`, `invalid_request`.     |
| `private.end_role_talent_study`                | `provena_worker` | `ended`, `unchanged`, `not_found`, `invalid_request`.                                                                             |
| `private.complete_role_talent_study`           | `provena_worker` | `recorded`, `released`, `unchanged`, `not_found`, `invalid_request`.                                                              |
| `private.read_role_talent_study_feeder_peers`  | `provena_worker` | `read`, `not_ready`, `not_found`, `invalid_request`.                                                                              |
| `private.load_role_talent_study`               | `provena_worker` | `loaded`, `role_not_found`.                                                                                                       |

No answer carries the cost, the reservation, the Member or the key. `packages/database/src/client.ts` serves the two Member doors to the web runtime and the nine others to the worker runtime. The adapter reads every answer with exact keys and a closed vocabulary.

| Setting                                   | Default    | Member limits    | Takes effect         |
| ----------------------------------------- | ---------- | ---------------- | -------------------- |
| `role_study_max_age_days`                 | 60         | 7 to 365         | the next request     |
| `role_study_sample_limit`                 | 300        | 30 to 500        | the next run         |
| `role_study_minimum_sample`               | 30         | 10 to 500        | the next run         |
| `role_study_feeder_minimum_people`        | 3          | 3 to 50          | the next read        |
| `role_study_title_minimum_people`         | 3          | 2 to 50          | the next run         |
| `role_study_minimum_companies`            | 10         | 1 to 50          | the next run         |
| `role_study_size_range_percent`           | 300        | 110 to 2000      | the next run         |
| `role_study_reserve_micro_usd_per_result` | 9,000      | 1,000 to 100,000 | the next reservation |
| `role_study_daily_limit_micro_usd`        | 15,000,000 | 0 to 500,000,000 | the next reservation |
| `role_study_peer_tracking_count`          | 5          | 0 to 25          | the next run         |

A study reserves the sample limit times the per result amount. The daily limit counts what studies hold and have spent in a UTC day, and 0 pauses them.

## Function

`run-role-talent-study-v1` has two triggers, the outbox event and a cron at minute 26 of every hour in UTC. Concurrency is 1 and retries are 3. There is no `onFailure`, because the next claim settles a call a crash left behind.

1. A cron run sweeps first. An event run does not.
2. Each round is one step that claims one study and runs the comparison set, begin, call and complete. A run works at most 10 studies.
3. A `waiting` answer sleeps until the pacing time and claims the same study again. A wait is not a study worked, and a run sleeps at most 10 times.
4. `cap_reached`, `daily_limit_reached` and an account-level refusal stop the run. The study stays `queued` for the next hour.

The event carries ids only, and a step's output is ids, codes and counts. See [background-functions.md](background-functions.md).

## Gates and authority

| Gate or rule                  | What it guards                                                                     | Fail-closed behaviour                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `TALENT_INTELLIGENCE_ENABLED` | `createRoleTalentSample` in `apps/workflows/src/lib/role-talent-study.ts`          | Without the gate and `CRUSTDATA_API_KEY` the function answers `configuration_unavailable` and claims nothing. |
| Active Member pair            | The two Member doors                                                               | A wrong or inactive pair answers `actor_forbidden`.                                                           |
| Spend cap and study share     | Begin                                                                              | `cap_reached` and `daily_limit_reached` write nothing.                                                        |
| Lock order                    | The Role's advisory key, the study, the pacing gate, the day, then the reservation | Complete takes the study, the gate only with a retry-after, the day, then the reservation.                    |

## Invariants

- The reservation and the sampling row are written before the paid call, in one transaction. A reservation key is unique for all time, so an attempt is sent at most once.
- A call a crash left behind is charged its reserve and never sent again.
- A call that was paid for always settles, whatever the answer.
- A Role has at most one `queued` or `sampling` study.
- No event, claim, step output, log or table holds a person, a profile, a URL or a provider response.
- A feeder of fewer than 3 people is never stored or read, and the table and the complete door refuse one.

## Known gaps

- The fields `seniority_level`, `function_category` and `normalized_title` are read from a fixture, not a recorded live answer.
- The sample is one page of at most 500 people in the provider's order, so it carries whatever bias that order has.
- A feeder keyed by name and one keyed by Crustdata id can describe one employer, and each is counted.
- A comparison set matches industries by exact label, not a taxonomy.
- The pool estimate is stored only when the provider reports one.
- A failed study blocks the sweep's automatic retry for the age window. A Member may retry it.
- The candidate scan of `private.read_role_talent_study_companies` has no index of its own.
- The as of lookup that decides an early joiner degrades to unknown when it fails.
- No screen calls the Member doors.
