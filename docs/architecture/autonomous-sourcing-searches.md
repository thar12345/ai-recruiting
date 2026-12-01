# Autonomous sourcing searches

After the persona stage, a cycle runs one capped Exa people search for each
company that has a persona. Every returned profile is checked against the persona
in code, and the people who fit are stored on the shared person and profile
records. A paid search is never sent twice, and the cycle stops at its dollar cap.
The cycle is in [autonomous-sourcing-cycle.md](autonomous-sourcing-cycle.md), the
persona in [autonomous-sourcing-personas.md](autonomous-sourcing-personas.md) and
the tables in [autonomous-sourcing.md](autonomous-sourcing.md).

## Flow

1. After the persona rounds, `apps/workflows/src/inngest/run-autonomous-sourcing-cycle.ts`
   runs up to 20 `run-searches-<round>` steps. A switch, Role, cap or
   `persona_prompt_unavailable` stop skips them. A provider stop, a spent budget
   or an unavailable persona agent does not, because the ready personas can still
   be searched.
2. Each step calls `runAutonomousSourcingSearchStep` in
   `packages/application/src/autonomous-sourcing-search.ts`. It claims the stage,
   searches, and releases the claim. It never finalizes.
3. A step that yields with a time sleeps until then (`search-cooldown-<round>`). A
   step that finds a normal sourcing search active on the Role sleeps five minutes
   (`wait-for-sourcing-search-<n>`). After 12 waits the cycle ends with
   `sourcing_search_active`. Twenty rounds end it with `search_budget_exhausted`.
   A search stop replaces a softer earlier one.
4. `finalize-cycle` ends the cycle.

## Components

| Layer        | File                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------- |
| Contract     | `packages/contracts/src/autonomous-sourcing-persona.ts`                                                       |
| Query, check | `packages/application/src/autonomous-sourcing-search-query.ts`                                                |
| Application  | `packages/application/src/autonomous-sourcing-search.ts`                                                      |
| Adapter      | `packages/database/src/autonomous-sourcing-search-repository.ts`, worker runtime only                         |
| Exa search   | `packages/integrations/src/exa/people-search.ts`, composed in `apps/workflows/src/lib/exa-sourcing-search.ts` |
| Migration    | `supabase/migrations/20261120005345_autonomous_sourcing_searches.sql`                                         |
| Race proof   | `scripts/local/verify-autonomous-sourcing-search-concurrency.ts`                                              |

## Query

`compileAutonomousSourcingSearchQuery` writes one line: the titles joined by "or",
"currently at", "formerly at" or "at", the company name, its domain when known
and the places. Experience, tenure and education are never in the text. A text
over 500 characters loses its trailing titles first (one stays), then its places,
then the domain, and is refused when it is still too long. The whole text then
goes through `autonomousSourcingSearchQueryMentionsProtectedAttribute`, the one
entry point for the age and gender screen. A refusal marks the search `not_sent`
as `query_refused`, and nothing is sent. The query is stored on the search.

## Persona check

Exa cannot filter by company, so code checks each normalized row with
`matchAutonomousSourcingProfileToPersona`, in this order. Unknown data fails the
check unless the persona leaves that part open.

| Reason       | Rule                                                                                                                                           |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `employer`   | An entry with the persona's provider company id, in scope: current, former or either. A same-name company elsewhere fails.                     |
| `title`      | The best `titleCloseness` over those entries is at least 0.5.                                                                                  |
| `location`   | No places passes. Else the first part of a persona place is a whole-word run in the profile or entry place, with a small alias table (UK, US). |
| `experience` | Months from `professionalExperienceMonths` fall in `[min * 12, (max + 1) * 12)`. Unknown passes only for a range from 0 with no end.           |
| `tenure`     | The stint at the company is at least `minTenureMonths`. Unknown passes only for 0.                                                             |

Education is not enforced. Rows the normalizer quarantines are counted as
`quarantined`. The step keeps the first `numResults` survivors.

## Claim and plan

`private.claim_autonomous_sourcing_search_stage` uses the job run lease of 660
seconds. It answers `stale` unless the cycle is `planning` or `searching`, `busy`
while a lease is live, and `invalid_state` when the personas were never planned.
Otherwise it settles what a lapsed lease left in flight, records pending personas
as `not_reached`, and on the first claim plans once.

- One `planned` search is written for each `ready` persona whose company is still
  `queued`, not removed and not covered by an active Role exclusion, by persona
  rank, up to the pinned policy's `companies_per_cycle`. The cycle becomes `searching` and `searches_planned_at`
  is set.
- A Member's exclusion of a company with a `planned` search settles that search as
  `not_sent` with `company_excluded` and no cost, under its row lock, so the dispatch
  door finds it settled. A dispatched, persisted, failed or ambiguous search is left
  alone. See [autonomous-sourcing-exclusions.md](autonomous-sourcing-exclusions.md).
- It returns the planned searches with the company name, domain, provider id,
  persona and `numResults`, which is the policy's `profiles_per_company` and at
  most 100. Exa has no next page, so a call is one page.

## Search fence

1. `private.claim_autonomous_sourcing_search` is the cheap check before a gate
   slot is spent. A refused query is marked `not_sent`. A normal search in the way
   answers `waiting` and writes nothing. The switch, the Role and both caps mark
   the search `not_sent` with that reason.
2. The step admits the search through the shared Exa gate
   (`private.admit_exa_request`, endpoint `search`, ten a second) with at most five
   tries, never waiting more than two seconds at a time.
3. `private.mark_autonomous_sourcing_search_dispatched` takes the Company
   `for share` and the Role `for no key update`, which the normal search request
   also takes, then checks the caps and the wait again and marks the search
   `dispatched` with its query and count, and with `market_signal_kinds`: the sorted kinds of the company's live market signals,
   null when it is not tracked or its score is missing or stale, and an empty array when it is scored with nothing live. It reads the market
   row without a lock, and nothing reads the column back into a persona, a query or a judge input. It renews the lease.
4. One `createExaPeopleSearch` call runs outside any transaction with a 30 second
   deadline. A throw is `ambiguous`.
5. A rate limit records the gate cooldown, settles `not_sent` and stops with
   `provider_rate_limited`. A missing key, refused credential, no credit or no
   entitlement stops with `provider_unavailable`. Any other failure settles
   `failed` with its code and the next search goes on.

## Persist

`private.persist_autonomous_sourcing_results` stores the survivors and settles the
search in one transaction. It follows the Exa branch of
`private.persist_sourcing_run_chunk_bound` and fails closed.

1. Suppression for the Role's Company is resolved once for the chunk. A person
   suppressed by id, email, LinkedIn identifier or a normalized URL is counted as
   `suppressed` and nothing is written for the row. A person reached through an
   identifier the pass did not evaluate is asked inline. A row with no readable
   LinkedIn URL raises `22023` and the whole call stores nothing.
2. An identity conflict is counted. A person with a candidacy on the Role, in any
   state, is `pipeline`. A person with an earlier autonomous result on the Role is
   `duplicate`. Nothing is written for either.
3. The person, identifiers and profile snapshot are written as the source does,
   with evidence scope `exa_search`.
4. The profile is read `for share`. A redacted one is `redactedProfile` and gets no
   result.
5. One `awaiting_judgement` result is written, and the search is `persisted` with
   `returned_count`, its cost and `drop_counts_json`, which holds counts only.

An unreported cost is charged the reserve. A repeat returns `replayed` with the
stored counts. `private.settle_autonomous_sourcing_search` records `failed`,
`ambiguous` or `not_sent` for a dispatched search and is not fenced by the claim,
because the call was paid. A paid call whose people were not kept settles `failed`
as `results_not_stored`.

## Cost and caps

The reserve for a search is the Exa price for its result count
(`private.autonomous_sourcing_search_reserve_micro_usd`, 7,000 plus 1,000 for each
result over ten). `private.autonomous_sourcing_search_blocker` returns the first
that applies: `not_enabled`, `role_inactive`, `cycle_cap_reached`,
`monthly_cap_reached` or `waiting`. A cap is passed when the spend so far, the
reserve of every dispatched search and the new reserve exceed it. Search cost goes
into `autonomous_sourcing_cycles.cost_micro_usd`, so the month's spend counts it.

## Recovery and ending

`private.interrupt_autonomous_sourcing_searches` runs from the stage claim, the
cycle claim and the dead-letter door after a lapsed lease. It settles each
`dispatched` search as `ambiguous` with `search_interrupted`, charges the reserve,
and the search is never sent again. A cost the provider reports later replaces the
reserve. The release door refuses while a search is `dispatched`. Finalize
refuses too, records each `planned` search as `not_sent` with `not_reached`, and
adds the search counts to the job run summary and the completion audit row. The
cycle claim also takes a `searching` cycle, so the final step can claim it.

A Member's removal of a company settles its `planned` searches the same way, as
`not_sent` with `target_removed` and no cost. `private.edit_autonomous_sourcing_target`
locks the Role's open cycle, then the company, then each planned search, and calls
`private.not_send_autonomous_sourcing_search`, which updates only a `planned` row.
The claim and mark-dispatched doors lock the cycle first, so a worker either marked
the search `dispatched` before the removal, which then leaves it alone, or finds it
settled and answers `already_settled`. A search already `dispatched`, `persisted`,
`failed` or `ambiguous` is never changed by a removal, and the cycle's cost and search
count do not move.

## Authority

No application login holds a table privilege. The five search doors are granted to
`provena_worker` only, and the helpers have no grant. The edit doors that can settle
a planned search are granted to `provena_web` only, see
[autonomous-sourcing.md](autonomous-sourcing.md). Step outputs, events and logs
carry ids, counts and codes. A person is a number until the persist door stores
the profile.

## Known gaps

- The wait rule is one-directional. The normal request door does not read the
  engine's tables, so a normal search can start while an autonomous search is
  dispatched.
- A call returns at most 100 results whatever the policy says, and a company is
  searched once a cycle.
- The age and gender screen leans to refusing, so a company name such as "Guy
  Carpenter" is refused.
- The place match is token based with a small alias table, and education is not
  enforced.
- An interrupted search is charged the reserve, not its cost.
- A profile redacted earlier and found again is skipped, not stored.
- A result can also come from a persona search, with no target company and no row in
  `app.autonomous_sourcing_searches`. The readers of this engine are Role scoped and a
  per-company Role has no such result, so they read what they always read. See
  [autonomous-sourcing-persona-search-run.md](autonomous-sourcing-persona-search-run.md).
- The redaction race window matches the normal pipeline's.
