# Autonomous sourcing persona searches

A Role in the `role_personas` mode searches with a few personas, each a kind of
person across companies. Before any search is paid for, the cycle saves a plan:
one Exa search for each persona and source company, then a few across the wider
market. The domain builds the plan, and the database re-checks every safety rule
and saves it all or nothing, once per cycle. Nothing calls the plan doors yet and
nothing here calls a provider. Sending the searches is in
[autonomous-sourcing-persona-search-run.md](autonomous-sourcing-persona-search-run.md). The personas are in
[autonomous-sourcing-role-personas.md](autonomous-sourcing-role-personas.md), the
per-company engine's searches in
[autonomous-sourcing-searches.md](autonomous-sourcing-searches.md) and the tables
in [autonomous-sourcing.md](autonomous-sourcing.md).

## Flow

1. `planAutonomousSourcingPersonaSearches` in
   `packages/application/src/autonomous-sourcing/persona-search-plan.ts` loads the
   inputs of a `planning` cycle through
   `private.load_autonomous_sourcing_persona_search_plan_inputs`. A cycle already
   planned answers `replayed` with its stored summary and no save.
2. For each active persona at its current version, and for each source company that
   is not skipped, the domain words the variants, screens each text and
   fingerprints it. A company that is skipped is not worded.
3. `buildAutonomousSourcingPersonaSearchPlan` orders the personas and companies and
   caps the plan. The application saves it through
   `private.plan_autonomous_sourcing_persona_searches`.
4. A plan the database refuses is built again once from freshly loaded inputs, then
   the refusal is returned. A refusal writes nothing.
5. The door writes one row for each persona served and one for each search, and sets
   `persona_searches_planned_at` on the cycle. It does not move the cycle on; the
   stages belong to the round job that will call it.

## Components

| Layer       | File                                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/persona-search-plan.ts`                                     |
| Domain      | `packages/domain/src/autonomous-sourcing/search-query-text.ts`, shared with the per-company compiler |
| Vectors     | `packages/domain/src/autonomous-sourcing/persona-search-plan.vectors.json`                           |
| Application | `packages/application/src/autonomous-sourcing/persona-search-plan.ts`                                |
| Adapter     | `packages/database/src/autonomous-sourcing/persona-search-plan-repository.ts`, worker runtime only   |
| Migration   | `supabase/migrations/20261129162814_autonomous_sourcing_persona_search_plan.sql`                     |
| Catalogue   | `scripts/database/autonomous-sourcing-persona-search-catalogue.test.ts`                              |
| Race proof  | `scripts/local/verify-autonomous-sourcing-persona-search-plan-concurrency.ts`                        |

## Query and variants

`composeAutonomousSourcingSearchText` writes the sentence both engines send: the
titles joined by "or", "currently at", "formerly at" or "at", the company, its
domain when known and the places. With no company it writes the titles and places
only. Experience, tenure, education and past employers are never in the text. A
text over 500 characters loses its trailing titles first (one stays), then its
places, then the domain.

`compileAutonomousSourcingPersonaSearchVariants` returns the ordered variants of a
persona version at one company, or at none for the market: all titles together,
each title alone with every place, then every title with one place. A variant whose
normalised text repeats an earlier one is dropped. The protected attribute screen is
a predicate the composition root passes in, because the domain cannot import the
contracts package. A flagged text stays as a refused variant.

The fingerprint is the SHA-256 in lower case hex of the text after NFKC, lower
casing and white space collapse. SQL checks its form and never computes it.

## Ordering and caps

- Personas come in search order: those with no Member decision first, oldest first,
  then by approval rate (compared without floats), more decisions, age and id.
  Companies follow the target order.
- Company searches come first, persona by persona, one search for each pair: the
  first variant that is not exhausted, not already in the plan and not refused. A
  refused variant is stored `not_sent` as `query_refused`, with no text, and the
  next variant is tried. A fingerprint appears once in a plan.
- The market comes second, only while nothing has stopped the plan. Each persona gets
  up to the policy's market searches, and the market's share of the plan's searches
  stays within the policy percent. The first search that would break the share ends
  the market.
- The plan stops adding at the policy's search limit, or when the reserve of one more
  search passes the cycle's headroom or the month's. The stop is recorded as
  `search_limit`, `cycle_cap_reached` or `monthly_cap_reached`, and a stopped plan
  only works out which pairs are exhausted. A refused row is stored only before a stop.
- A pair is exhausted when every variant is exhausted or refused. A persona is
  `planned` with any search, `exhausted` when every pair it considered is exhausted
  (a persona with no considered pair included) and `not_reached` otherwise.
  The summary lists the exhausted personas. A persona that the persona upkeep marked exhausted at its
  current version is read from the load door's `exhausted` key, gets no wording and no search, and is
  saved `exhausted` with zero counts, see
  [autonomous-sourcing-persona-upkeep.md](autonomous-sourcing-persona-upkeep.md).
- Every number comes from the policy version the cycle pinned.

## Skipped companies

`private.autonomous_sourcing_persona_search_company_skip` names the first rule that
applies, in this order: `removed` (a Member removed it), `excluded` (an exclusion of
the Role covers it), `client` (it matches the Role's Company by name or website),
`stage_dropped`, `dropped` and `not_searchable` (not looked up, not found or no
provider id). It calls
`private.autonomous_sourcing_role_persona_company_is_skipped`. The client rule is
applied here because a Role in this mode never passes through the switch that
records the client's exclusion.

## Data

| Table                                         | Purpose                                                                                     | Status                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `app.autonomous_sourcing_cycle_role_personas` | One immutable row for each persona a plan served: pinned version, rank, status and counts.  | `planned`, `exhausted`, `not_reached`                                   |
| `app.autonomous_sourcing_persona_searches`    | One row for each search: scope, company, variant, fingerprint, text, result count, reserve. | `planned`, `dispatched`, `persisted`, `failed`, `ambiguous`, `not_sent` |
| `app.autonomous_sourcing_search_yields`       | For each Role and fingerprint, what the last send found. The persist door writes it.        | none                                                                    |

`app.autonomous_sourcing_cycles` gains `persona_searches_planned_at` and
`persona_search_plan_stop`. A check ties both to `role_personas` mode.

A search row keeps the version its cycle pinned, so a later edit or retirement of a
persona does not change a plan. Its plan columns never change, and its status only
moves `planned` to `dispatched` or `not_sent`, and `dispatched` to `persisted`,
`failed` or `ambiguous`. A trigger enforces both. A fingerprint is unique in a cycle
whatever its status, and one sendable search exists for each cycle, persona version
and company. Failure reasons are the per-company search's list, `persona_retired` and
`company_dropped`. `private.not_send_autonomous_sourcing_persona_search` settles a
planned search as `not_sent` at no cost. The lease columns and counts a send writes
are in [autonomous-sourcing-persona-search-run.md](autonomous-sourcing-persona-search-run.md).

The persona round saves the plan under its claim, moves the cycle from `planning` to `searching` when the plan
holds a search, and settles the searches it never sent as `not_sent` with `not_reached` when it moves to `judging`
and when it closes. See [autonomous-sourcing-persona-cycle.md](autonomous-sourcing-persona-cycle.md).

A yield is exhausted when its `last_new_percent` is below the pinned policy's
minimum and it was sent less than the policy's cool-down ago. It is read at plan time,
so a change of policy applies from the next round.

## Doors and authority

| Door                                                          | Runtime | Purpose                                                                                                 |
| ------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------- |
| `private.load_autonomous_sourcing_persona_search_plan_inputs` | worker  | Policy numbers, reserve, headroom, fingerprints to skip, personas with their companies and `exhausted`. |
| `private.plan_autonomous_sourcing_persona_searches`           | worker  | Saves the plan all or nothing, once. Refuses a rule break with its code.                                |

The save door checks the shape first. It then takes the Company and the Role for
share and the cycle for update, the order of the persona writer, and answers
`replayed` for a planned cycle, `not_role_personas` or `stale`. It refuses with
`persona_not_current`, `company_not_in_persona`, `company_not_plannable`,
`fingerprint_duplicate`, `fingerprint_exhausted`, `pair_duplicate`, `search_limit`,
`market_per_persona`, `market_share`, `market_before_company`, `cycle_cap` or
`monthly_cap`. An empty plan is saved whatever the headroom. The reserve and result
count are computed from the policy, never taken from the caller. No audit or outbox
row is written. A Member's removal takes the cycle first and never the Role, so a
removal and a save meet on the cycle row. A removal after the save leaves a planned
search that the dispatch must settle.

`private.refuse_exhausted_autonomous_sourcing_persona_search` is a before-insert trigger on the searches. It
refuses a `planned` search for a persona version the upkeep marked exhausted with `55000`, whatever the plan
holds, and allows a refused query stored `not_sent`.

No application login holds a table privilege. The helpers and the triggers have no
grant. Query text holds persona criteria and a company name only, and a refused
query keeps no text. Logs carry ids and counts.

## Spend

`private.autonomous_sourcing_persona_search_headroom` is the cycle's cap less its
cost and the reserve of its dispatched searches in both search tables, and the month's
cap less its spend and everything the Role has in flight. A dispatched persona search
counts in `private.autonomous_sourcing_role_inflight_micro_usd`.

## Known gaps

- Nothing calls the plan doors or the doors that send a planned search.
- The Member removal and exclusion doors settle only the per-company engine's
  planned searches. The dispatch settles the planned search of a removed or excluded
  company.
- Exa's behaviour for a search with no company is untested.
- The market only runs when company searches leave room under the search limit.
