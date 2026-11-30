# Career facts

A person's stored work history becomes rows that can be queried: one summary per person and one dated stint per job, each stint linked to a tracked market company when the provider's company id or the employer's domain says so exactly. Everything is derived from profile snapshots that are already held, so the module calls no provider and spends nothing. The tracked companies and their identifiers are in [market-company-tracking.md](market-company-tracking.md). The module sits in [talent-intelligence.md](talent-intelligence.md). The completed spans of the stints are the input of the tenure baselines in [tenure-baselines.md](tenure-baselines.md).

## Flow

### Who is due

1. `derive-person-career-facts-v1` runs every quarter hour. It first reads where the walk stopped from `private.read_career_facts_walk`. A round is one step. `runPersonCareerFactsBatch` in `packages/application/src/talent-intelligence/career-facts.ts` calls `private.claim_people_for_career_facts` with that cursor. The claim takes a window of the next 10000 people after the cursor by primary key, in person id order, and names at most a hundred of the window who are due. The round then calls `private.advance_career_facts_walk` to move the cursor to where the claim stopped. A run is at most a hundred rounds.
2. The claim is a predicate over `app.people`, not a queue. It takes no lock and holds no lease, and every write compares against current state, so a run that stops or a step that is retried finds again whatever is still due. The window is taken before anything else is read, so a call reads at most its scan limit of people however many are already built, and its cost does not grow with the table. The cursor it answers only moves forward: the last person named when the limit was reached, else the last person looked at. A person the database refuses is met once in a lap.
3. A person is `delete` when they have facts and are merged, or have facts and no usable current snapshot. A person is `build` when they are not merged, their current snapshot is usable and their facts are missing, name another snapshot, were built by an older rule version or count figures to an earlier month.
4. A snapshot is usable when it is unredacted and is a Crustdata profile of schema 3 or 4 or an Exa profile of schema 5. Imports and the oldest Crustdata schemas get no facts.
5. The claim answers `claimed`, `none_due` when the people it looked at are not due, or `done` when nobody is left after the cursor. The backlog of everyone already stored and the people a new snapshot adds are the same walk. The cursor is kept in `app.career_facts_walks`, so a run that ends at its round limit, or fails, is resumed by the next run where it stopped, and the whole table is covered over successive runs. When a window finds nobody left the cursor goes back to the start and the next run begins a new lap, where people already built are no longer due.

### The walk cursors

1. `app.career_facts_walks` holds one row per walk, `career_facts_derive` over `app.people` and `stint_relink` over `app.person_employment_stints`, with the id the next window starts after and when it moved. A missing row is the start of the walk. No runtime role reads or writes it except through the two doors.
2. `private.advance_career_facts_walk` is a compare-and-set. It moves the cursor from the one the step started at to the id the claim or relink answered, or back to null when the walk found nothing left. It changes nothing when the stored cursor is no longer the one the step started from and answers `stale` with the cursor the database holds, and it refuses a target that does not sort after the start, so the cursor never moves backward.
3. A retried round, or a second run, therefore finds its advance stale and the next round starts from what the database holds. A claim and a write that were already done are repeated at worst and stay idempotent. The cursor is persisted in PostgreSQL and never held in a function's memory or step output.

A profile refresh that stores a new current snapshot makes the person `snapshot_changed` here, so the facts are rebuilt by this job and not by the refresh. See [person-profile-refresh.md](person-profile-refresh.md).

The stints are also read by the outcome record, which stamps each event with the stint that covers its month and stamps again an event projected before the person had facts. See [talent-intelligence-outcomes.md](talent-intelligence-outcomes.md).

### What the claim sends

1. `private.career_history_of_snapshot` builds the history of a `build` person: the provider, the schema version, the collection evidence of a Crustdata profile, and the current and past jobs.
2. A job carries the provider company id as text, the employer domain of a version 4 profile when it is canonical, the employer name, the title and the two dates, each date rebuilt from its own precision and value.
3. A name, first name, headline, location, link, photo, school, profile text, Exa person id and observation time are never read. A job's own location is never read. A list that is not an array reads as empty, an entry that is not an object is skipped, and at most 21 entries of a list are read.
4. `readCareerHistory` in `packages/domain/src/talent-intelligence/career-facts.ts` reads that object with exact keys. A history that is not that shape is unreadable, and the person is stored as unreadable instead of failing the batch.

### How a history is built

`buildPersonCareerFacts` is pure. Its input type has no field for education, a name or a location.

1. A day is reduced to its month and a year stays a year. A missing date stays missing, and a date after the year the columns hold reads as missing.
2. A job's function is the first title rule that matches in `role-function.ts`, else `other`. Its seniority is the range of Role Brain levels the title states, else `unknown`.
3. Jobs at one employer share a span, keyed by the provider company id, else the lower-cased employer name. A job with neither is its own span and is not counted as an employer. A span starts at its earliest start and ends only when it is not current and every job in it has an end.
4. A job is current only when it is in the profile's current employment. A past job with no end date is not current, and its end stays empty.
5. Spans are ordered by earliest start with undated spans last. Jobs inside a span are ordered by start, then undated jobs by their place in the profile. The ordinals run from one, so stints keep their title changes in order.
6. The current stint is the latest-started current job, an exact tie keeping the earlier place, else the first current job.
7. Month figures are whole-month floors from a start to the first day of the UTC month the run counts to, from the day the profile gave when it gave one. A figure is empty when there is no start, the start is later, or the figure is above 1200.
8. A title change is two neighbouring dated jobs of the span whose normalised titles differ. `monthsInCurrentTitle` counts from the start of the run of jobs that share the current title, and `monthsSinceLastTitleChange` is that figure when the span has a title change.
9. The two promotion figures end in `_heuristic`. They apply the title ladder in `packages/domain/src/title-seniority-ladder.ts` to neighbouring dated jobs. A title-pattern heuristic is not a fact the provider states.
10. A history the provider cut short is flagged. A version 4 profile carries its flag, a version 3 profile is read from its omitted counts, and a version 5 profile is complete.

### The write

1. The worker sends the built facts to `private.write_person_career_facts` with the person, the snapshot, the rule version and the month.
2. The door checks the scalars, locks the snapshot for share and answers `not_found` for a snapshot that is missing or another person's, and `snapshot_redacted` for a redacted one. It then answers `merged`, `stale_snapshot` for a snapshot that is not the person's current one, and `invalid_request` for a snapshot that is not usable or a payload that fails `private.person_career_facts_payload_is_valid`.
3. The payload check takes exact keys at both levels, the ranges of every column, ordinals that run from one, one set of span values per span, a current ordinal that names a current stint and the figure rules of the table.
4. It locks the person's facts row for update. A stored higher rule version answers `older_rule`. The same snapshot, rule and a month at or after this one answers `unchanged`.
5. Otherwise it upserts the facts row, replaces the stints and links each one through `private.person_employment_stint_link`. A value the table checks refuse that the payload check missed answers `invalid_request` and writes nothing, so one malformed person never fails a batch.
6. A throwing door fails the step and the retry starts from the cursor it was given. The cursor is moved only after the round's people were handled, so a failed round is read again.

### Redaction and deletion

1. The trigger `person_profile_snapshots_career_facts_redaction` runs after any update that sets `profile_redacted_at`. It deletes the facts of that snapshot, and the facts of its person when it is their current snapshot. The stints go with them. It runs in the redaction's own transaction, for every door that redacts, so a door added later is covered.
2. A redaction door takes a snapshot for update and skips one that is locked. A write that holds the snapshot for share makes the redaction leave it until its next run. A redaction that holds it first makes the write wait and answer `snapshot_redacted`. `scripts/local/verify-autonomous-reject-redaction-concurrency.ts` proves both orders.
3. A merged person, or a person whose current snapshot is no longer usable, loses their facts at the next derive run through `private.delete_person_career_facts`. The door deletes only when the person cannot be built and answers `kept` otherwise.
4. Nothing writes `app.people.merged_into_person_id` yet. A survivor's facts come only from the survivor's own current snapshot.

### Linking and the unlinked count

1. `private.person_employment_stint_link` reads identifiers only. A Crustdata stint matches a `crust_id` identifier and an Exa stint an `exa_id` identifier. A stint with a domain also matches a `domain` identifier. A name never links.
2. One company, however many identifiers named it, is `linked`, by the provider id when it matched. Two or more companies are a `conflict` and the stint links to neither. None is `unlinked`.
3. `sweep-talent-intelligence-v1` runs hourly. It reads the `stint_relink` cursor, then each round calls `private.relink_person_employment_stints` with it. The door takes a window of the next 10000 stints after the cursor by primary key, in stint id order, before it reads any identifier. Inside the window a stint is a candidate when it is linked or in conflict, or an identifier of its provider company id or domain now exists, and the link function runs for the candidates and no others. It updates the ones whose link would change, locking them skipping locked rows, and answers the last stint of the window, the number it updated and the number it skipped because another transaction held them. The round then moves the cursor. A run is at most a hundred rounds, and the next run resumes where it stopped. When a window is empty the cursor goes back to the start. A skipped stint is read again by the next lap. `relinkComplete` is true only when the run reached the end of the stints and skipped none.
4. The sweep then calls `private.read_unlinked_employer_counts`. It groups the unlinked stints of people who are not merged by provider and company id, else domain, else name, and counts distinct people. The sweep logs how many groups at least ten people list. No person is named.

## Components

| Layer                 | File                                                                   |
| --------------------- | ---------------------------------------------------------------------- |
| Domain facts          | `packages/domain/src/talent-intelligence/career-facts.ts`              |
| Domain title ladder   | `packages/domain/src/title-seniority-ladder.ts`                        |
| Application           | `packages/application/src/talent-intelligence/career-facts.ts`         |
| Adapter               | `packages/database/src/talent-intelligence/career-facts-repository.ts` |
| Derive function       | `apps/workflows/src/inngest/derive-person-career-facts.ts`             |
| Sweep function        | `apps/workflows/src/inngest/sweep-talent-intelligence.ts`              |
| Catalogue test        | `scripts/database/talent-intelligence-career-facts-catalogue.test.ts`  |
| Redaction concurrency | `scripts/local/verify-autonomous-reject-redaction-concurrency.ts`      |

The catalogue test reads the migration and fails when a vocabulary, a bound, a key of the claim's projection or a key of the write payload differs from the domain.

## Data

| Table                          | Purpose                                                                                                                                                            | Status                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| `app.person_career_facts`      | One row per person: the snapshot and rule version it was built from, the month figures count to, the current job's figures and the counts of stints and employers. | `built`, `unreadable`                 |
| `app.person_employment_stints` | One row per job: employer, provider id, domain, the linked company, title, function, seniority range, start and end month and precision, and its employer span.    | link `linked`, `unlinked`, `conflict` |
| `app.career_facts_walks`       | One row per walk, `career_facts_derive` or `stint_relink`: the id the next window starts after, null at the start, and when it moved. A cursor, not personal data. | none                                  |

The facts and stints tables are personal data: they describe a named person's employment, although neither holds the name. Neither has a column for a name, a school, a location, text or a link. All three tables are exported with the backup and are not in the training dataset. No runtime role holds a privilege on them. The backup role reads them through a `backup_select` policy.

## Gates and authority

| Door                                      | Caller           | Outcomes                                                                                                               |
| ----------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `private.claim_people_for_career_facts`   | `provena_worker` | `claimed`, `none_due`, `done`, `invalid_request`.                                                                      |
| `private.write_person_career_facts`       | `provena_worker` | `written`, `unchanged`, `stale_snapshot`, `merged`, `snapshot_redacted`, `older_rule`, `not_found`, `invalid_request`. |
| `private.delete_person_career_facts`      | `provena_worker` | `deleted`, `kept`, `not_found`.                                                                                        |
| `private.relink_person_employment_stints` | `provena_worker` | `relinked`, `unchanged`, `empty`, `invalid_request`.                                                                   |
| `private.read_career_facts_walk`          | `provena_worker` | `read`, `invalid_request`.                                                                                             |
| `private.advance_career_facts_walk`       | `provena_worker` | `advanced`, `finished`, `stale`, `invalid_request`.                                                                    |
| `private.read_unlinked_employer_counts`   | `provena_worker` | Rows, or none for a limit or minimum outside its bounds.                                                               |

No web door and no screen read the facts yet. A business refusal is an outcome and the doors raise only for a broken invariant. `packages/database/src/client.ts` refuses each method on the web runtime.

Both functions compute from stored data, so they run without `TALENT_INTELLIGENCE_ENABLED`. They reserve no spend and call no provider. A function step's output and log hold ids, codes and counts.

## Invariants

- A facts row exists only for a person who is not merged and whose current snapshot is usable, and it names that snapshot or an older one of the same person until the next derive run replaces it. It never names a redacted snapshot.
- Stints exist only with their person's facts row. Their ordinals run from one, and the stints of one span carry the same span values.
- A stint is `linked` exactly when it has a company and a link kind. Only `private.person_employment_stint_link` sets a link.
- A write never lowers the rule version of a row and never writes for a snapshot that is not the person's current one.
- A start that the profile does not give is empty. Nothing is estimated, and no total years of experience or career span is computed.
- Lock order is the snapshot for share, then the facts row, then the stints. A redaction takes the snapshot for update and the trigger then takes the facts row. A relink takes only stints. A cursor advance takes only its own row.

## Known gaps

- Profiles of schema 1 and 2 and imports get no facts.
- Every person is rebuilt once a month, because the figures count to the first of the UTC month.
- A run covers at most a million people or stints, so a table larger than that takes several runs to cover, and a stale fact or an unlinked stint past the first million waits for the run that reaches it. A stint another transaction held waits for the next lap.
- No door returns one person's facts, and nothing yet reads them by company, function or date.
