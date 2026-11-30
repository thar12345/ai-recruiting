# Talent intelligence outcome record

Every decision and result of a search is already recorded, but in nine tables and two review paths, and none of it says where the person worked or how they were found. The outcome record copies each one into a single shape in `app.outcome_events`, with the employer at the time, the way the person was found and the client's training-use flag on that day. It reads the existing tables and changes none of them. The employer comes from the stints of [career-facts.md](career-facts.md), and the sources are described in [sourcing-runs.md](sourcing-runs.md), [autonomous-sourcing-review.md](autonomous-sourcing-review.md), [triage.md](triage.md) and [outreach-and-sending.md](outreach-and-sending.md).

The talent pool of [talent-pool.md](talent-pool.md) is the second reader across Roles: it derives who to offer for a later Role from current events here. This is the first store in the product that holds decisions across Roles and Companies. No runtime role reads the table. Only the doors in "Reading the record" read it, and they apply the client data-use rule themselves. Every older table keeps the rule that a Role never reads another Role's decision, and these doors read this table only.

## Flow

### A walk

1. `project-outcome-events-v1` calls `private.project_outcome_events` for one source at a time. The use case is `projectOutcomeSourceWindow` in `packages/application/src/talent-intelligence/outcome-events.ts`.
2. The door takes the walk's row in `app.outcome_projection_cursors` with skip locked. A walk another run holds answers `busy` and does nothing. It then takes one transaction advisory lock shared by every walk, so two windows of different sources never insert and link at the same time.
3. The window is the next rows of the source table after the cursor, by primary key, taken before anything else is read. A call looks at that many rows however many are already projected.
4. A source helper turns the window's rows into event rows and leaves out the rows that are not eligible and the rows that already have an event. Eligibility is fully decided by the helper, so an eligible row always yields one event.
5. The door adds the employer, how the person was found and the training-use flag to each row and inserts it. A conflict on `(source_kind, source_id)` is skipped, so a row is never projected twice.
6. The cursor moves to the last key read. A window shorter than the one asked for reaches the end of the table, which completes a lap and returns the cursor to the start.

A lap is also the reconciliation. A row that became eligible late, such as a reply linked to a candidacy afterwards, or one that committed behind the cursor, is projected when the next lap reaches it. The first laps are the backfill. A new decision appears when the lap reaches it. No index is added to a source table, so the time depends on the size of the tables and on how many windows a run takes.

### Corrections

A source row that replaces another names it, and the event names the same row in `supersedes_source_kind` and `supersedes_source_id`. After the insert, the door sets `superseded_by_event_id` and `superseded_at` in both directions for the events it inserted: on an existing event the new one names, and on a new event an existing one names. Each statement takes its rows in id order and sets the link only while it is empty, so the order of projection does not change the result. A count uses the events nothing supersedes.

### Stamps

- The employer is the stint of the person that certainly covers the month of the event. A start known only to its year counts from December, and an end known only to its year counts to January. The current stint comes first, then the latest start. The status is `known`, `no_covering_stint` or `no_career_facts`.
- The flag is the data-use policy in force at the time of the event, as `allowed`, `denied` or `unknown`. It is chosen by the rule of `private.company_training_use_allowed_at`, and `allowed` equals that helper's answer.
- How the person was found is `autonomous_search` with the result, search, target company, its source group, the persona version and the market signals, `chat_search` or `chat_import` with the run result, run and strategy version, or `unknown`. A later stage finds it through the candidacy's origin.

### Restamps

`private.restamp_outcome_events` walks events the same way, with its own cursors. `employer_restamp` gives the employer to events stamped `no_career_facts` once their person has facts, and never rewrites a `known` stamp. `training_use_restamp` rewrites the flag where the policy in force now differs, because a policy can be recorded with an earlier effective date. The rows to change are taken with skip locked, and a row another transaction holds is counted as skipped and not as unchanged. The change reaches an event when the lap reaches it.

### Erasure

`private.detach_person_from_outcome_events` sets `person_id` to null and `person_detached_at` on every event of a person, and the counts stay. It has no grant. The erasure of a person from talent intelligence calls it in its own transaction.

The door first takes the cursor rows of the nine sources for update, in key order. A window that is projecting the person finishes and commits before the detach reads their events, so the detach sees what the window wrote. A window that starts after answers `busy` until the erasure transaction ends. The lane `scripts/local/verify-talent-intelligence-outcome-events-concurrency.ts` proves both orders.

The caller must also keep the projection from linking the person again to a source row it has not projected yet, for example with a marker the source helpers check. Until it does, a later window projects that row with the person's id.

## What each source gives

| Source kind                      | Source rows                                                                | Stage and outcome                                                                             | Codes and their list                                                               | Supersedes                                  |
| -------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------- |
| `autonomous_judgement`           | Judgements with status judged.                                             | `judged`: `strong`, `maybe`, `no`.                                                            | None.                                                                              | The previous judged one of the result.      |
| `chat_run_result`                | Results with a band and a finished judgement, of a run that has completed. | `judged`: `match`, `near_miss`, `hidden`.                                                     | None.                                                                              | None.                                       |
| `autonomous_review_decision`     | Every decision.                                                            | `cpl_reviewed`: `approved`, `rejected`.                                                       | The quick picks, in `autonomous_review_quick_picks`.                               | The decision it switched.                   |
| `chat_review_action`             | Approve and reject actions.                                                | `cpl_reviewed`: `approved`, `rejected`.                                                       | Tags, or the picks of a rejection, in `candidate_review_approval` or `_rejection`. | The action it switched.                     |
| `candidate_state_event`          | Ten pipeline states.                                                       | `contacted` for `published` and `in_sequence`, otherwise the state name as stage and outcome. | None.                                                                              | None.                                       |
| `reply_label_event`              | Labels of a reply whose message has a candidacy.                           | `replied`: `interested`, `not_interested`, `other`.                                           | None.                                                                              | The previous label of the reply.            |
| `triage_close_feedback`          | Decline and not-interested feedback with a candidacy.                      | `triage_closed`: `declined`, `not_interested`.                                                | The chips, in `triage_decline_chips` or `triage_not_interested_chips`.             | The previous close of the candidacy.        |
| `submission_decision`            | Client approvals and passes.                                               | `client_decided`: `approved`, `passed`.                                                       | The pass reasons, in `slack_client_pass_reasons`.                                  | None.                                       |
| `submission_decision_correction` | Every correction.                                                          | `client_decided`: `approved`, `passed`.                                                       | None.                                                                              | The previous correction, else the decision. |

The six pipeline states with a better source are `surfaced`, `cpl_approved`, `cpl_rejected`, `replied`, `client_approved` and `client_passed`. A rejection's picks are the standard code, or `role_brain_anti_pattern` for a Role Brain pick, and a custom reason is the one code `custom` in both snapshot versions. A code is kept only when it matches the pattern `^[A-Za-z0-9_:.-]{1,100}$`, at most 50, and a value that is not a code is dropped and counted. No note, reply body, label, model reason, correction note or state-event reason is read.

## Reading the record

Four questions are answered from the record, each by one door in a worker and an active-Member variant, over one kind of role. Nothing returns an event row, a person, a client or a Role's title.

| Question        | Door (worker)                            | Answer                                                                                                                |
| --------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Funnel          | `private.load_outcome_funnel_for_role`   | Nine steps in total or grouped by employer, employer background, source group, market signal, target company or Role. |
| Companies       | `private.load_company_outcomes_for_role` | The nine steps for each of 1 to 500 tracked companies, in the order asked.                                            |
| Reasons         | `private.load_reject_reasons_for_role`   | The CPL reject reasons and client pass reasons with counts and shares, 20 of each at most.                            |
| Said versus did | `private.load_client_said_versus_did`    | How people found through a company the brief named fared against the others, for the Role's client only.              |

The Member variants append `_for_member` and check the active Member pair before anything else. No door takes a client: the client is the Role's.

### The rules

All of them live in `private.outcome_stats_units`, which every door reads. It returns one row for each person and Role, a unit.

1. Only current events count: nothing supersedes them and the person is still attached. A person whose events were detached is left out.
2. Only Roles of the asked Role's kind count. The kind is the function and the seniority range in `app.talent_role_kinds`, and two Roles are of one kind when the function is equal and the ranges share a level. A Role with no recorded kind, or with function `other`, has only its own events and answers `pooled_unavailable` for the pooled scope.
3. The scope is `this_client` or `pooled`. The client's own events always count. Under `pooled`, an event of another client counts only when its stamp is `allowed` and the policy in force at its time, read now from `app.company_data_use_policies`, is `allowed` too. A policy recorded later with an earlier date therefore takes an event out before the restamp walk has run, and unknown is no. The policy is read as the spans between effective dates, which gives the answer of `private.company_training_use_allowed_at` at every instant.
4. A unit is in the window when its earliest counted event is inside `outcome_stats_window_months`, and then all its counted events are used. A unit with an event shown as a reject sample is left out.
5. A step counts units, not events. A rate is the units that reached a step and the one before, over the units that reached the one before, in basis points rounded down. It is withheld, and the counts are returned, when fewer than `outcome_stats_minimum_sample` units reached the step before.

The two settings are read at the time of every read. The column floor of the minimum sample is 10 in every version.

### The funnel

| Step                 | A unit has it when a counted event is                      |
| -------------------- | ---------------------------------------------------------- |
| `reviewed`           | `cpl_reviewed`.                                            |
| `cpl_approved`       | `cpl_reviewed` with outcome `approved`.                    |
| `contacted`          | `contacted`.                                               |
| `replied`            | `replied`.                                                 |
| `replied_interested` | `replied` with outcome `interested`.                       |
| `sent_to_client`     | `submitted`, `client_decided` or `introduced`.             |
| `client_approved`    | `client_decided` with outcome `approved`, or `introduced`. |
| `interviewed`        | `interviewing`, `offer`, `offer_declined` or `hired`.      |
| `hired`              | `hired`.                                                   |

An answer holds, for each step, `reached`, `continued` (reached this step and the one before) and `rateBasisPoints`. A group is a key and its nine steps, at most 100, the most people reviewed first and then by the key's text. The rest are counted in `hiddenGroupCount`. The attributes of a unit come from its first counted event that has one, by time and then id.

| Grouping              | Scopes      | Key                                                                                                                                        |
| --------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `none`                | both        | None: totals only.                                                                                                                         |
| `employer`            | both        | `tracked` with the market company id, `untracked` (known, not linked) or `unknown`.                                                        |
| `employer_background` | both        | The function and seniority range of the employer stint, all null when unknown.                                                             |
| `source_group`        | both        | `mentioned`, `member`, `recommended`, `market`, `autonomous_untargeted`, `chat_search`, `chat_import` or `unknown`.                        |
| `market_signal`       | both        | Each signal kind live when the person was found, `none` when there were none, `untracked` when not known. A person counts once under each. |
| `target_company`      | this client | The newest name of the target company, merging Roles' rows with the same name key.                                                         |
| `role`                | this client | The client's own Role id.                                                                                                                  |

Employers are tracked company ids and never names. A pooled answer refuses the last two groupings and names no client, no other client's Role and no count of the clients that contributed.

### Reasons and said versus did

A reason is counted once for each person, by list and code. The codes that name one Role Brain item, `brain:<id>` and a bare uuid, are counted as `role_brain_item`. The share is the count over the people rejected or passed, withheld below the minimum sample.

Said versus did uses the client's own events only. A person found through a target company of the `mentioned` source group is named, one found through the other autonomous groups is not named, and a person found through chat or by no known path is `unknown` and left out of the named share. It shows four steps for each group and the named share of the people approved by the CPL and by the client. Each shown step continues from the step shown before it (`cpl_approved` from `reviewed`, `sent_to_client` from `cpl_approved`, `client_approved` from `sent_to_client`), not from the funnel's own previous step, which is `replied_interested` and is not shown. So every rate on the page is the people who reached the step and the one beside it over the people who reached the one beside it, including for people sent to the client who carry no reply label, and the adapter checks each rate exactly against its counts.

### The kind of role

`app.talent_role_kinds` has one row for each Role that has a function and an approved Role Brain seniority band, archived Roles included. The function is the Member's correction, else the title rule of `packages/domain/src/talent-intelligence/role-function.ts`, which only TypeScript has. `sweep-talent-intelligence-v1` reads a page of Roles with `private.load_talent_role_kind_inputs`, decides each with `decideTalentRoleKind` and writes the page with `private.record_talent_role_kinds`. A Role whose function or band is missing has its row removed.

The walk over the Roles spans runs. The door takes the one row of `app.talent_role_kind_cursors` with skip locked (another run holding it answers `busy`), reads the next Roles after its key, by primary key and before any join, moves the cursor to the last key read in the same call, and wraps it to null when a page is shorter than asked, which completes a lap. A run stops after 20 pages of 500 or at the end of a lap, and the next run continues from the stored cursor, so a table of more than 10,000 Roles is reached whole over several hourly runs. A page whose write fails is already behind the cursor and is read again one lap later. A new Role or a corrected function reaches the stats when the walk next reaches it.

### The ranking's port

`CompanyOutcomeStats` in `packages/application/src/talent-intelligence/outcome-stats.ts` gives a Role and a list of tracked companies the counts and rates of each company. `createCompanyOutcomeStats` asks for the pooled scope first and falls back to this client's own when the Role has no kind, and the answer says which scope it is. A rate that is null is missing, not zero.

## Components

| Layer                    | File                                                                        |
| ------------------------ | --------------------------------------------------------------------------- |
| Domain                   | `packages/domain/src/talent-intelligence/outcome-events.ts`                 |
| Domain (stats)           | `packages/domain/src/talent-intelligence/outcome-stats.ts`                  |
| Application              | `packages/application/src/talent-intelligence/outcome-events.ts`            |
| Application (stats)      | `packages/application/src/talent-intelligence/outcome-stats.ts`             |
| Database adapter         | `packages/database/src/talent-intelligence/outcome-events-repository.ts`    |
| Database adapter (stats) | `packages/database/src/talent-intelligence/outcome-stats-repository.ts`     |
| Function                 | `apps/workflows/src/inngest/project-outcome-events.ts`                      |
| Function (kinds)         | `apps/workflows/src/inngest/sweep-talent-intelligence.ts`                   |
| Migration                | `supabase/migrations/20261130041821_talent_intelligence_outcome_events.sql` |
| Migration (stats)        | `supabase/migrations/20261130111654_talent_intelligence_outcome_stats.sql`  |
| Database tests           | `supabase/tests/372_talent_intelligence_outcome_events.test.sql`            |
| Database tests (stats)   | `supabase/tests/375_talent_intelligence_outcome_stats.test.sql`             |
| Catalogue tests          | `scripts/database/talent-intelligence-outcome-events-catalogue.test.ts`     |
| Catalogue tests (stats)  | `scripts/database/talent-intelligence-outcome-stats-catalogue.test.ts`      |
| Concurrency lane         | `scripts/local/verify-talent-intelligence-outcome-events-concurrency.ts`    |

## Data

| Table                            | Purpose                                                                                                                                              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.outcome_events`             | One event per source row, unique on `(source_kind, source_id)`. Only `superseded_by_event_id` is a foreign key. Personal data.                       |
| `app.outcome_projection_cursors` | One row per walk: the nine sources, `employer_restamp` and `training_use_restamp`, with the last key read and the laps completed.                    |
| `app.talent_role_kinds`          | One row for each Role with a function and an approved seniority band: `role_id`, `function_key`, `seniority_min`, `seniority_max`. No personal data. |
| `app.talent_role_kind_cursors`   | One row, seeded by the migration: the walk over the Roles, with the last Role key read and the laps completed. No personal data.                     |

Two partial indexes serve the reads: `outcome_events_role_unit_idx` on `(role_id, person_id, occurred_at)` for current attached events, and `outcome_events_company_policy_idx` on `(company_id, occurred_at)` for current events stamped `allowed`. The ids of an event, the person, Role, Company, source row, candidacy, market company and search, are plain uuids, so the projection takes no lock on those rows and never blocks or orders against a write or a restore of one. A reader must tolerate an id whose row is gone, and `private.detach_person_from_outcome_events` is the erasure path. The guard `private.protect_outcome_event` refuses a delete and any change after insert except the supersede link once, the person detach once, the employer stamp from `no_career_facts` and the flag. Row level security is on, no runtime role holds a table privilege, and the backup role can read the tables. The backup classification marks `app.outcome_events` and `app.talent_role_kinds` `exported`, and `app.outcome_projection_cursors` and `app.talent_role_kind_cursors` `migration-recreated`, because the migration seeds the cursor rows and a restore would collide with them. After a restore the cursors start at the beginning of their tables and the walks start again. A source row that already has an event is skipped, so a re-walk repeats work and writes nothing. No table is in the training dataset. `app.talent_role_kinds` is written only by `private.record_talent_role_kinds`.

## Doors

| Door                                                                                                                     | Caller           | Outcomes                                                             |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------- | -------------------------------------------------------------------- |
| `private.project_outcome_events`                                                                                         | `provena_worker` | `projected`, `busy`, `invalid_request`.                              |
| `private.restamp_outcome_events`                                                                                         | `provena_worker` | `restamped`, `busy`, `invalid_request`.                              |
| `private.detach_person_from_outcome_events`                                                                              | none             | A count.                                                             |
| `private.load_outcome_funnel_for_role`, `private.load_company_outcomes_for_role`, `private.load_reject_reasons_for_role` | `provena_worker` | `loaded`, `pooled_unavailable`, `invalid_request`, `role_not_found`. |
| `private.load_client_said_versus_did`                                                                                    | `provena_worker` | `loaded`, `invalid_request`, `role_not_found`.                       |
| The same four with `_for_member`                                                                                         | `provena_web`    | The same, and `actor_forbidden` first.                               |
| `private.load_talent_role_kind_inputs`                                                                                   | `provena_worker` | `loaded`, `busy`, `invalid_request`.                                 |
| `private.record_talent_role_kinds`                                                                                       | `provena_worker` | `recorded` with four counts, `invalid_request`.                      |

A window is 1 to 2000 rows for a source and 1 to 5000 for a restamp. The adapter reads every answer with exact keys and refuses a count the request could not have produced. The helpers and the guard have no grant, and no function that existed before this change reads the new table.

## Function

`project-outcome-events-v1` has one trigger, a cron at minutes 4, 9, 14 and so on to 59 of every hour in UTC. Concurrency is 1 and retries are 5. There is no `onFailure`, because every window resumes from its stored cursor.

1. For each source in order, each round is one step that projects one window of 1000 rows. A walk ends at the end of its table, when another run holds it, or after 20 rounds.
2. The two restamp walks follow, with windows of 2000 rows and at most 10 rounds.
3. The result carries counts for each walk and the reason it stopped. A step's output and log are counts and a reason, and no person.

The function runs without `TALENT_INTELLIGENCE_ENABLED` because it calls no provider and spends nothing. See [background-functions.md](background-functions.md).

## Invariants

- One event per eligible source row, whatever order the rows are projected in and however often.
- A correction supersedes its predecessor once. Because a walk's insert and links run under one advisory lock, a correction and the row it corrects never miss each other, whichever walk projects first.
- Exactly one event of a chain of reply labels or triage closes is current, except when an event with an earlier time commits after a later one was projected. Labels and closes are stamped with `transaction_timestamp()`, so a long transaction can commit late. The later event then names the earlier row it saw, and the late one stays current beside it. Nothing repairs it.
- After insert only the supersede link, the person detach, the employer stamp and the flag change.
- `person_id` is null exactly when `person_detached_at` is set.
- Nothing the projection copies is free text.
- No source table, person, Role or Company row is locked or written by the projection. A door of this record waits only on another door of this record.
- A client's own events always count for its Roles. An event of another client counts only under the pooled scope and only when the stamp and the policy in force at its time both say `allowed`.
- No door takes a client, and no answer names a client, a person, a Role's title or another client's Role.
- A rate is returned only when at least the minimum sample of people reached the step before it, and the minimum is never below 10.
- The read doors take no lock and write nothing. `private.load_talent_role_kind_inputs` takes the cursor row and skips it when held. `private.record_talent_role_kinds` locks the rows of `app.talent_role_kinds` it changes in Role order, and reads `app.roles` without a lock. `app.talent_role_kinds` has no foreign key to `app.roles`: a page writes up to 1000 kinds in one transaction, and a key would hold `FOR KEY SHARE` on each Role until it commits, which waits for and blocks the doors that lock a Role `FOR UPDATE`. Roles are never deleted, and readers join `app.roles`, so a kind whose Role is gone is never read.

## Known gaps

- Runs of the chat search before bands existed, and results left awaiting judgement in a stopped run, produce no judged event.
- A person reached only through LinkedIn has the `published` event and no `in_sequence` one, because no state records a LinkedIn send.
- The employer and how the person was found are as known when the event was projected. A `known` employer is not rewritten when career facts are rebuilt.
- A result a continuation carries from its parent run is a result of the new run and has its own event.
- A change of the training-use flag by a policy with an earlier effective date reaches an event when the restamp lap reaches it. A reader must re-apply `private.company_training_use_allowed_at` for the event's Company and time and not trust the `training_use` stamp, which can lag by one restamp lap.
- The previous close of a triage close is found through the feedback table's Role index, which holds every kind of feedback of the Role, so the cost is the triage rows times the Role's feedback size. It is paid mostly during the backfill, and no index is added to a source table.
- The Sourcing Loop columns that name a persona and a market search are not on the base and are not recorded.
- A Role's kind is recorded by the hourly sweep, so a new Role or a corrected function is read as having no kind until the next run. The sweep reads at most 10,000 Roles a run and continues from the cursor next run, so a table of more Roles is reached whole over several runs.
- A read goes through every event of the Roles of one kind, because a unit with an old event is left out whole. The cost follows the history of those Roles, not the window.
- A company first listed as `recommended` and named by the brief later stays `recommended` on its target row, so said versus did counts fewer people as named. People found through chat have no target and are `unknown`.
- Merged people keep their events under the old person id, so a merged pair can count as two units for one Role.
- The erasure door of talent intelligence does not exist yet, so nothing calls the detach door or keeps a detached person from being linked again to a source row the projection has not reached.
