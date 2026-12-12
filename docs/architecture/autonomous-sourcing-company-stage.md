# Autonomous sourcing company stage

People leave a company for a better one, so autonomous sourcing searches only
companies that are smaller than the client or growing more slowly. The client's
size and funding are structured data. The engine compares each target company
with the client before the company is planned, and compares the current employer
of each person a search found before the person is judged. A pin is the only
override.

## Flow

1. A Company Brain job finishes. The function `generate-company-brain-v1` runs the
   step `capture-client-stage` after the Brain is written. The step looks the Company
   up in Exa by its name and website and, for a Company with a headcount, reads its
   growth from Crustdata. A failure is logged and never fails the Brain.
2. A Member can enter the figures on the Company page. A Member's figures are never
   replaced by a provider's reading.
3. A cycle runs the step `resolve-target-stage-<round>` after the target step and
   before the personas. A target company with no recorded size is looked up in Exa,
   and a company larger than the client whose growth is missing is read from
   Crustdata. A lookup that failed, was interrupted or never left the process is tried
   again by the next cycle, up to three settled attempts for the company. A name the
   code refuses to send settles as `not_returned` at no cost. A Crustdata answer that is
   an error, not JSON or malformed settles as `failed` and charges the reserve; only a
   well-formed answer without the company is `not_returned`. The cycle waits only for
   the companies this step can still fetch for the approved Role Brain version.
4. The persona plan and the target list build's merge compare each identified company with the client. `below` goes on
   to a persona. A company above the client is dropped with its reason, and one with
   nothing to compare is held as `stage_unknown`. A pin skips the rule. When the client's
   stage is unknown at that point, as for a cycle queued before the stage was lost, the plan
   holds every unpinned company as `stage_unknown` and plans none.
5. After the searches, the step `resolve-employer-stage-<round>` looks up the current
   employer of each waiting result the same way. The judgement plan takes only people
   whose employer is clear, and the review queue hides a person whose employer is above
   the client.
6. A Role cannot request, open or start a cycle while the client's stage is unknown.
   The start blocker and the wait state are `client_stage_unknown`.

## The rule

The rule is integer arithmetic with no floor, so PostgreSQL and TypeScript cannot
round differently. Growth is in basis points, so 180 percent is 18000.

| Case                                                                      | Verdict                              |
| ------------------------------------------------------------------------- | ------------------------------------ |
| Both headcounts known, target not larger                                  | `below`                              |
| Both headcounts known, target larger, either growth unknown               | `above_client_growth_unknown`        |
| Both headcounts known, target larger, target growth at least the client's | `above_client`                       |
| Both headcounts known, target larger, target growth below the client's    | `below`                              |
| A headcount missing, rounds comparable and different                      | `above_client_by_funding` or `below` |
| A headcount missing, round equal or unknown, both total funding known     | `above_client_by_funding` or `below` |
| Nothing comparable                                                        | `stage_unknown`                      |

The client's stage is known when it has a headcount, a round or a total funding.
Rounds are ordered `pre_seed` to `series_j`. A round outside the order is read as
unknown.

The role target ranking reads the same rule through `autonomousSourcingStageVerdict`
to leave out a company above the client, as described in
[role-target-recommendations.md](role-target-recommendations.md).

## Components

| Layer                  | File                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| Domain rule            | `packages/domain/src/autonomous-sourcing/company-stage.ts`                                  |
| Shared vectors         | `packages/domain/src/autonomous-sourcing/company-stage.vectors.json`                        |
| Application            | `packages/application/src/autonomous-sourcing-company-stage.ts`                             |
| Confirmation reuse     | `packages/application/src/autonomous-sourcing-company-confirmation.ts`                      |
| Worker and web adapter | `packages/database/src/autonomous-sourcing-company-stage-repository.ts`                     |
| Migration              | `supabase/migrations/20261127011544_autonomous_sourcing_company_stage.sql`                  |
| Growth composition     | `apps/workflows/src/lib/autonomous-sourcing-company-growth.ts`                              |
| Cycle workflow         | `apps/workflows/src/inngest/run-autonomous-sourcing-cycle.ts`                               |
| Brain workflow         | `apps/workflows/src/inngest/generate-company-brain.ts`                                      |
| Company page card      | `apps/web/src/features/companies/components/company-client-stage-card.tsx`                  |
| Company page action    | `apps/web/src/features/companies/client-stage-actions.ts`                                   |
| Companies tab          | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-company-list.tsx` |

## Data

| Table                                    | Purpose                                                                                                                                           | Status                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `app.client_company_stages`              | The client Company's headcount, growth, round and total funding. `source` is `provider` or `member`. `lock_version` starts at 1.                  | none                                                                                     |
| `app.autonomous_sourcing_company_stages` | The same figures for each Exa company a Role lists, keyed by provider and Exa id, and the growth read from Crustdata.                             | `found`, `not_returned`                                                                  |
| `app.autonomous_sourcing_stage_lookups`  | One intent row per paid lookup, written before the provider is called. `scope` is `client` or `cycle`, `kind` is `exa_company` or `crust_growth`. | `dispatching`, `found`, `not_returned`, `failed`, `ambiguous`, `interrupted`, `not_sent` |

A lookup has a unique row per cycle, kind and company, and per Company Brain job and
kind, so a retried step never sends the same company twice. A lapsed lease settles a
`dispatching` row as `interrupted` and charges the reserve, which is the Exa price or
the policy's credit price for a growth read. The cost counts against the cycle cap
and the monthly cap while the lookup is in flight.

## External data sources

| Source    | Data it supplies                                    | Where it is stored                                                    | Gate                                                |
| --------- | --------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------- |
| Exa       | Headcount, total funding, latest round and its date | `app.autonomous_sourcing_company_stages`, `app.client_company_stages` | the Exa key and the shared company lookup admission |
| Crustdata | Twelve-month headcount growth of one company        | the same tables                                                       | the Crustdata key                                   |

Crustdata identify is free and the search by id costs credits. Both calls are admitted
by `private.admit_autonomous_sourcing_stage_crust_call`, which paces identify at 30 a
minute and the search at 15 a minute. A confirmation answer from Exa that already
carries the figures is kept by `private.record_autonomous_sourcing_stage_facts`, so the
lookup a target passes is not paid for twice.

## Background functions

| Function                                                                                    | Change                                                                           |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `run-autonomous-sourcing-cycle-v1`                                                          | Adds `resolve-target-stage-<round>` and `resolve-employer-stage-<round>` rounds. |
| `generate-company-brain-v1`                                                                 | Adds `capture-client-stage` after the Brain is written.                          |
| `confirm-autonomous-sourcing-target-company-v1`, `build-autonomous-sourcing-target-list-v1` | Keep the figures a confirmed company's answer carried.                           |

## Gates and authority

| Gate or rule                                 | What it guards                                             | Fail-closed behaviour                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `client_stage_unknown`                       | Cycle request, open and start, and the build's first cycle | The Role waits. A deployed older build reads it as `company_brain_missing`.                                     |
| `private.autonomous_sourcing_employer_state` | Judgement plan and the surfacing doors                     | `clear`, `above` or `wait`. Only `clear` is judged and only `above` is hidden.                                  |
| Persona claim and plan                       | A cycle whose client stage is unknown                      | Every unpinned company is held as `stage_unknown`, and nothing is searched or paid for.                         |
| Pin                                          | The persona plan and the employer rule                     | A pinned company, and a person whose employer is pinned, is clear.                                              |
| Provider call                                | Every paid lookup                                          | A call with no `dispatching` row is never made. A call that never leaves the process is recorded as `not_sent`. |

The employer is read from `profile_json.currentEmployment`, the entry with the latest
start date, with ties to the first listed. A person with no employer id, no employer
or a miss for it is clear.

## Too strong

The review pick `company_too_strong` rejects a person because the company is too
strong for the Role. A cluster of these rejects whose current employer is the
searched company moves the company off the Role's list with the reason
`too_strong_rejects`, through the same step as `low_approval`. A pin puts it back.

A deployed older build validates picks against its closed list. Five doors return picks
to it: the judgement batch, the learning attempt, the learnings, the review queue and
the Role Brain suggestions. The new build calls the doors with the suffix `_v3`, `_v2`,
`_v2`, `_v3` and `_v2`, which return the pick as stored. The old names are wrappers that
return `wrong_company_type` in its place, once per decision.

## Invariants

- The domain rule and `private.autonomous_sourcing_stage_verdict` give the same verdict for every case in `company-stage.vectors.json`. `scripts/database/autonomous-sourcing-company-stage-vectors.test.ts` runs both, and `scripts/database/autonomous-sourcing-company-stage-catalogue.test.ts` keeps the SQL literals equal to the domain tuples.
- A row of `app.client_company_stages` with `source = 'member'` is never overwritten by a provider reading.
- A stage row is the last lock a door takes. The rule reads stage rows without a lock.
- Provider calls run outside every database transaction.

## Known gaps

- A result whose employer is never looked up stays `awaiting_judgement` for the next cycle. Nothing expires it.
