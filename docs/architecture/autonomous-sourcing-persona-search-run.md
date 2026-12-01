# Autonomous sourcing persona search run

A `role_personas` cycle in `searching` sends the searches its plan saved, one Exa call
each, and stores the people who fit the persona that asked for them. Every returned
profile is checked in code, then four worker doors dispatch, store and settle. The plan
is in [autonomous-sourcing-persona-searches.md](autonomous-sourcing-persona-searches.md),
the personas in [autonomous-sourcing-role-personas.md](autonomous-sourcing-role-personas.md)
and the per-company engine's own run in
[autonomous-sourcing-searches.md](autonomous-sourcing-searches.md).

## Flow

1. `runAutonomousSourcingPersonaSearchStep` in
   `packages/application/src/autonomous-sourcing/persona-search-run.ts` takes the
   worker's gate value for the mode. Off, it returns `not_enabled` before any door.
2. `private.claim_autonomous_sourcing_persona_search` returns the next `planned`
   search in plan order, with the stored text, result count, reserve and the criteria
   its profiles are checked against. It first settles every dispatched search whose
   lease has lapsed as `ambiguous` and `search_interrupted`, charged its reserve.
3. The step takes a slot at the shared Exa gate, then calls
   `private.mark_autonomous_sourcing_persona_search_dispatched` with the claimed text.
   That door moves the search to `dispatched` and returns a claim token and a lease
   of 660 seconds.
4. The step makes one `ExaSourcingRunSearchPort.search` call with the stored text and a
   30 second deadline. No call runs inside a database transaction.
5. A thrown or `ambiguous` call is settled `ambiguous` at the reported cost or the
   reserve. A failed call is settled `failed` with its provider code. The rate limit
   records a cooldown and stops the round; a refusal of the engine stops it too.
6. An accepted call is normalised. `matchAutonomousSourcingProfileToRolePersona` checks
   each profile, and `private.persist_autonomous_sourcing_persona_results` stores the
   survivors and settles the search in one transaction.
7. The loop ends when no search is left, a cap or refusal stops it, a normal sourcing
   search must be waited for, or the 200 second budget is spent. The step result holds
   counts and codes only. The claim token never leaves the step.

## Components

| Layer       | File                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/persona-search-run.ts`, the door and drop count lists    |
| Domain      | `packages/domain/src/autonomous-sourcing/education-level.ts`, degree text to level                |
| Application | `packages/application/src/autonomous-sourcing/role-persona-match.ts`, the code check              |
| Application | `packages/application/src/autonomous-sourcing/persona-search-run.ts`, the step and its port       |
| Vectors     | `packages/application/test/autonomous-sourcing-role-persona-match.vectors.json`                   |
| Adapter     | `packages/database/src/autonomous-sourcing/persona-search-run-repository.ts`, worker runtime only |
| Migration   | `supabase/migrations/20261129175350_autonomous_sourcing_persona_search_run.sql`                   |
| Catalogue   | `scripts/database/autonomous-sourcing-persona-search-catalogue.test.ts`                           |
| Race proof  | `scripts/local/verify-autonomous-sourcing-persona-search-plan-concurrency.ts`                     |

## The code check

The check runs in this order and the first failure is the one counted.

| Reason             | Passes when                                                                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `employer`         | Company search: a dated job at a source company, by provider company id, in the persona's employment state. Market search: a dated current job with a company id. |
| `excludedEmployer` | The current employer is not the client and not covered by an active exclusion of the Role.                                                                        |
| `title`            | A dated job at a company that passed has a title with closeness of at least 0.5 to a persona title.                                                               |
| `location`         | A persona place's first part is a run of words in the profile's place or in a job's place at a company that passed. No place set passes.                          |
| `experience`       | Professional experience months fall in the range. Unknown fails unless the range is open from zero.                                                               |
| `tenure`           | A stint at a company that passed has a known length of at least the minimum. A minimum of zero passes.                                                            |
| `pastEmployer`     | A named past employer has a job with both dates. A named employer no lookup resolved fails.                                                                       |
| `education`        | A degree names the required level or a higher one. `none` passes.                                                                                                 |

Unknown fails the check it belongs to: a job with no start date is not a job at a
company, and a degree text no word list names has no level. The current employer is the
entry of `currentEmployment` that started latest, ties to the first listed, as
`private.autonomous_sourcing_profile_current_employer` picks it. A market search reads
employment as current. A company search stores the profile for the searched company
when it fits, else for the first source company of the persona that it fits; a market
find has no company. A source company a Member removed or excluded after the plan is
left out of the match. The place, title and experience helpers are those of the
per-company check in `packages/application/src/autonomous-sourcing-search-query.ts`.

## Doors

| Door                                                         | Runtime | Purpose                                                                  |
| ------------------------------------------------------------ | ------- | ------------------------------------------------------------------------ |
| `private.claim_autonomous_sourcing_persona_search`           | worker  | The next planned search with its criteria; interrupts lapsed dispatches. |
| `private.mark_autonomous_sourcing_persona_search_dispatched` | worker  | The one door before the call: fences it with a token and a lease.        |
| `private.persist_autonomous_sourcing_persona_results`        | worker  | Stores the survivors and settles the search, fenced by the token.        |
| `private.settle_autonomous_sourcing_persona_search`          | worker  | Settles a dispatched call that stored nothing, not fenced by the claim.  |

Each door takes the Company for share, the Role for no key update, the cycle for update
and then the search for update. A normal sourcing search request takes the Role first,
so a dispatch and a normal search serialise on it.

- A search is sent at most once. Only the mark door moves `planned` to `dispatched`,
  with a fresh token and lease. A second mark answers `already_dispatched` and no token.
- The mark door and the claim door re-check the persona (`persona_retired`), the company
  (`target_removed`, `company_excluded`, `company_dropped`) and both caps against
  `private.autonomous_sourcing_persona_search_headroom`. A refused search is settled
  `not_sent` at no cost. A normal sourcing search in the way answers `waiting` and
  writes nothing.
- A persist with another token stores nothing (`stale`). A lapsed lease stores nothing
  (`lease_expired`). A search an interrupt settled answers `already_settled`. A second
  persist replays the stored counts.
- A dispatched search cannot become `not_sent`, so a call refused before any request is
  settled `failed` with its provider code at the reported cost or none.
- `private.interrupt_autonomous_sourcing_persona_searches` settles dispatched searches
  as `ambiguous`; with its lapsed-only flag set it takes only those past their lease.

## Persist

`private.persist_autonomous_sourcing_persona_results` checks the row shapes and the link
of every row before it writes anything. A company row names a source company of the
persona version whose provider id appears in a job of the profile. A market row names no
company and has a current employer with a company id. Then, row by row:

1. A current employer covered by `private.autonomous_sourcing_role_blocked_employers`
   (the client, then each active exclusion) is `excludedEmployer`. Nothing is written.
2. A link `private.normalize_linkedin_url` cannot read raises `22023` and the whole call
   writes nothing, so suppression fails closed.
3. A person suppressed by person, link or email, an identity conflict, a candidacy on
   the Role (`pipeline`), an earlier result (`duplicate`) and a redacted snapshot
   (`redactedProfile`) are counted. The snapshot is read for share, where the redaction
   job meets the persist.
4. A survivor becomes an `awaiting_judgement` result with `search_id` null,
   `persona_search_id`, `role_persona_version_id` and the matched company or none.

The search is then `persisted` with every drop count, its cost (reported or the
reserve), `returned_count` and `profiles_found`. The cycle's cost, search count and
profile count rise. The persona's `found_count` rises by the people returned and its
`code_passed_count` by the people stored. `app.autonomous_sourcing_search_yields` gets
the fingerprint's `last_new_count` over `last_returned_count`, so a query whose people
mostly fail or are already known counts as unproductive. A failed or ambiguous search
writes no yield.

## Data

`app.autonomous_sourcing_persona_searches` gains `claim_token` and `lease_expires_at`,
present exactly while the status is `dispatched`, and `returned_count`,
`drop_counts_json` and `profiles_found`, set when the status is `persisted`. Its failure
reasons gain `company_dropped`. `drop_counts_json` holds counts only: `quarantined`,
each code check reason, `suppressed`, `pipeline`, `duplicate`, `identityConflict` and
`redactedProfile`.

`app.autonomous_sourcing_results` gains `persona_search_id` and `role_persona_version_id`.
`search_id` and `target_company_id` are nullable. A result links exactly one kind of
search, a persona result links its version, and a result of a per-company search keeps
its target company. Personal data stays in the person and snapshot rows.
`private.autonomous_sourcing_cycle_spend` adds the persona searches' charge and calls.

## Known gaps

- Nothing calls the step or the interrupt for a whole round, so no cycle reaches
  `searching` in this mode, no planned search is settled `not_reached` at a round's end
  and a dead letter leaves a dispatched search to the next claim.
- The per-company readers that join results to `app.autonomous_sourcing_searches` or
  group by target company leave persona results out. The stage rule is not applied to
  persona results before judging.
- Exa's behaviour for a search with no company is untested.
