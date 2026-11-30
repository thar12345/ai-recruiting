# Talent pool

The talent pool keeps the people Provena sourced who were good enough for one Role and did not get the job, and the people who said "not now", so a later Role can be offered them. It is derived from the outcome record of [talent-intelligence-outcomes.md](talent-intelligence-outcomes.md), the candidacy and the Role, and it is kept current by one cron. It reads a person's last job from the stints of [career-facts.md](career-facts.md) and asks [person-profile-refresh.md](person-profile-refresh.md) to check stale profiles before anyone is offered. It creates no candidacy and contacts nobody.

## Flow

### Who enters

One entry exists for each person and origin Role. `private.decide_talent_pool_entry` applies these rules in order and the first that matches wins. `decideTalentPoolEntry` in `packages/domain/src/talent-intelligence/talent-pool.ts` is the same table, and `packages/domain/src/talent-intelligence/talent-pool.vectors.json` holds the cases that the domain tests and the pgTAP suite both run.

1. No candidacy for the Role: no entry. A hired candidacy: no entry.
2. The CPL did not approve the person for this Role, rejected them, or the candidacy is `surfaced` or `cpl_rejected`: no entry. A rejection for another Role does not remove an entry.
3. The person was not found by a search (`autonomous_search` or `chat_search`): no entry. An import never enters.
4. A not-interested reply whose every chip is a timing chip (`bad_timing`, `happy_where_they_are`, `not_looking`): a `not_now` entry ended by `not_now_reply`. Any other chip, no chip or a decline ends the unit without an entry.
5. The candidacy is `client_passed`, `rejected_by_client` or `offer_declined`: a `second_in_line` entry ended by that state.
6. The Role is archived while the candidacy was `cpl_approved` or any state up to `offer`: a `second_in_line` entry ended by `role_closed`.
7. Anything else is in progress: no entry.

An entry records how far the person got (`cpl_approved`, `sent_to_client`, `client_approved`, `interviewed`, `reached_offer`), when and why it ended, the coded reasons of the outcome record, whether another person was hired for the origin Role, the client's training-use stamp, the origin Role's kind and the person's last known job. A not-now entry also holds `revisit_after`, the reply's UTC date plus `talent_pool_not_now_revisit_months`, clamped to the end of a shorter month.

A not-interested close suppresses the person at the origin client, so suppression wins at match time and the person is offered to that client again only after a Member lifts it.

### Keeping it current

1. `refresh-talent-pool-v1` calls `refreshTalentPoolPage` in `packages/application/src/talent-intelligence/talent-pool.ts`, which calls `private.refresh_talent_pool_entries` for a page of 500 people.
2. The door locks the one row of `app.talent_pool_refresh_state` with skip locked and answers `busy` when another run holds it.
3. It finds the next person by index, one at a time, from every person with a current CPL review or triage close and every person with an entry. For each person it reads the barring reason, the last known job, whether the profile is usable and the facts of each unit.
4. An accepted unit is inserted or brought up to date only when a stored value differs. A unit whose ending the outcome record has not projected yet is skipped and counted. Every other open entry of the person is closed.
5. A page that finds nobody left completes the pass and sets the cursor back to the start. A full page leaves the cursor at its last person.

### Leaving the pool

An entry is closed, never deleted, with one reason: `hired` (a current hired event or a hired candidacy anywhere), `complaint` (an active complaint suppression at any client), `merged`, `no_usable_profile` (no current snapshot, a redacted one, or none fresh within `talent_pool_unusable_profile_days`) or `no_longer_eligible`. It reopens as the same row when the person qualifies again.

`private.talent_pool_person_barred_reason` holds the barring rule and every reader goes through it. The erasure and objection work recreates it to add its own exclusion.

### Matches for a Role

`private.load_role_pool_matches` and `private.load_role_pool_matches_for_member` answer for a Role with a recorded kind that is not `other`, an unarchived Role and an active client. The client is the Role's own; no door takes one.

1. The read first narrows to the distinct people with an open entry whose last job is in the Role's function and within one level of its seniority band, using the entry's columns alone. It ranks them by their best entry (furthest stage, second in line before not now, latest end) and scans only the first `talentPoolMatchScanCeiling` (1,000), a constant of the function and not a policy setting. The answer's `truncatedCount` is how many people lay beyond it.
2. Candidates are the scanned people whose current snapshot is usable, who are not barred and whose entries still have the origin unit in the outcome record, and whose entries pass the opt-in rule. The barring reasons, the exclusions and freshness are each computed once for a person, never once for an entry.
3. The opt-in rule: the Role's own client always sees its entries. Another client's entry is offered only when its stored stamp is `allowed` and every current event of the origin unit was allowed when it happened by the policy read now (`private.talent_pool_origin_opted_in`).
4. Each candidate person is then counted once by the first rule that holds: `suppressed` at the Role's client, `alreadyInRole` (a candidacy or an autonomous result), `worksAtClient` (a current stint at the client's domain, name or a tracked company holding its domain), `recentlyContacted` for any Role within `talent_pool_recent_contact_days`, `beforeRevisit` (an open not-now entry of the person with a later date) and `notFound` (the latest finished profile refresh found nothing since the profile was last fresh).
5. One match for each person: the Role's own client's entry first, then the furthest stage, then the latest end.
6. Each match is `fresh`, `stale` (older than `profile_refresh_stale_after_days`) or `refresh_pending` (a refresh is open, or the entry's facts, the facts now and the current snapshot are not one snapshot).
7. A match carries the person id, the entry id, words, grouped reason codes (a Role Brain item is `role_brain_item`), the last job, the origin Role's kind, and the origin Role's id only for the Role's own client. It never carries a client id or name, a Role title or a person's name. `locationText` is for the location rule.

### In the application

`loadRolePoolMatches` reads the brief first and answers `role_not_ready` without a door call when it is not ready. When the Role's recorded kind is not the brief's function and band it answers `role_kind_pending`, because the record trails the brief. It then applies the location rule: `talentRoleLocationCountries` reads the brief's rules and `talentPoolLocationVerdict` compares them with `personLocationCountry`. Only a known mismatch drops a match. The location text is removed field by field, each match gets a `reasonKey` (`not_now` or `second_in_line.<stage>.<ending or role_filled>`, 26 keys in `talentPoolMatchReasonKeys`) and at most 100 remain. `prepareRolePoolMatches` asks the profile refresh to check at most 25 stale matches a call under the key `talent-pool:<Role>:<person>:<UTC day>` and returns only fresh matches as ready.

## Components

| Layer       | File                                                                  |
| ----------- | --------------------------------------------------------------------- |
| Domain      | `packages/domain/src/talent-intelligence/talent-pool.ts`              |
| Domain      | `packages/domain/src/person-location.ts`                              |
| Application | `packages/application/src/talent-intelligence/talent-pool.ts`         |
| Adapter     | `packages/database/src/talent-intelligence/talent-pool-repository.ts` |
| Workflow    | `apps/workflows/src/inngest/refresh-talent-pool.ts`                   |
| Catalogue   | `scripts/database/talent-intelligence-talent-pool-catalogue.test.ts`  |

## Data

| Table                           | Purpose                                                                                                                         | Backup                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `app.talent_pool_entries`       | One row for each person and origin Role, unique on that pair. Personal data. Codes and words only. Not in the training dataset. | `exported`            |
| `app.talent_pool_refresh_state` | The one row that holds where the pass resumes and how many passes finished. No personal data.                                   | `migration-recreated` |

Row level security is on and no runtime role holds a table privilege. Both tables are written only by `private.refresh_talent_pool_entries`. The four ids of an entry (person, origin Role, origin Company and origin candidacy) are plain columns with no foreign key. A foreign key would make every insert of a refresh page take a key share lock on those rows until the page commits, which blocks the doors that lock a candidacy for update and can deadlock with them, so the refresh door locks only its state row and the entry rows. Every reader treats an id whose row is gone as not offered and the pass closes such an entry as `no_longer_eligible`. Nothing cascades: the erasure and objection work deletes a person's entries itself. The migration also adds `company_suppressions_complaint_idx`, a partial index on active complaint suppressions that the barring rule reads.

## Doors

| Door                                                                               | Caller           | Outcomes                                                         |
| ---------------------------------------------------------------------------------- | ---------------- | ---------------------------------------------------------------- |
| `private.refresh_talent_pool_entries`                                              | `provena_worker` | `refreshed`, `busy`, `invalid_request`.                          |
| `private.load_role_pool_matches`                                                   | `provena_worker` | `loaded`, `role_not_found`, `role_not_ready`, `invalid_request`. |
| `private.load_talent_pool`                                                         | `provena_worker` | `loaded`, `invalid_request`.                                     |
| `private.load_role_pool_matches_for_member`, `private.load_talent_pool_for_member` | `provena_web`    | The same, and `actor_forbidden` first.                           |

A page of the pass is 1 to 1000 people, a match read 1 to 200 matches out of at most 1,000 scanned people, and a list page 1 to 200 entries. The list door shows the origin Company and Role to Members and the worker. Open entries of a person who is barred now, or whose origin unit has left the outcome record, are not listed or matched before the pass closes them.

## Function

`refresh-talent-pool-v1` has one trigger, a cron at minutes 13, 28, 43 and 58 of every hour in UTC. Concurrency is 1 and retries are 5. There is no `onFailure`, because every page resumes from the stored cursor. It takes at most 20 pages a run and answers counts and the reason it stopped: `pass_complete`, `busy`, `invalid_request` or `round_limit`. It runs without `TALENT_INTELLIGENCE_ENABLED` because it calls no provider and spends nothing. See [background-functions.md](background-functions.md).

## Policy settings

| Setting                              | Default | Member limits | Applies       |
| ------------------------------------ | ------- | ------------- | ------------- |
| `talent_pool_not_now_revisit_months` | 6       | 1 to 36       | the next run  |
| `talent_pool_recent_contact_days`    | 90      | 30 to 365     | the next read |
| `talent_pool_unusable_profile_days`  | 730     | 180 to 1,825  | the next run  |

## Invariants

- One entry for each person and origin Role. Only people a search found enter.
- A barred person is never returned, whatever the stored status says, and an entry changes only in the refresh door.
- The refresh door takes no lock on a person, Role, Company or candidacy, so it never makes a Member action wait.
- Suppression at the Role's client is read live for every match, the client's own entries included.
- Another client's entry is offered only when its stamp and the policy read now both say `allowed`.
- No match names another client, a Role title or a person, and no door takes a client.
- The two snapshot redaction rules hold the current snapshot of a person with an open entry.
- No door or use case writes a candidacy, a result, an outbox row or a message.

## Known gaps

- There is no unsubscribe signal in the product, so only an active complaint suppression bars a person at every client.
- The outcome record trails its sources by up to five minutes and a Role's kind by up to an hour, so an entry appears within one pass after that.
- A match read scans at most 1,000 people of one function and band, so for a larger part of the pool its counts cover the 1,000 best ranked and `truncatedCount` says how many were left out. Nothing can ask for the rest yet.
- A redaction that claims a snapshot in the same instant an entry opens can blank it once; the next profile refresh restores the facts.
- Readiness on a match and the erasure and objection exclusion are not part of this change.
