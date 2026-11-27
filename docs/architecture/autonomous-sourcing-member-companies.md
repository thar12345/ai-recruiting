# Autonomous sourcing member companies

A Member adds a company to a Role's target list by name and an optional website.
The engine confirms it with one Exa lookup in the background, and only a confirmed
company is planned or searched. The company is a `member` target company. A name
Exa does not recognise ends as not found. Exa has no exact company lookup, only a
search by meaning, so confirmation is a code rule over the provider's best matches.

## Flow

1. The Add company dialog on the Companies page calls `private.add_autonomous_sourcing_target_company`.
   One transaction writes the company in `pending_lookup`, its source row, an
   outbox event, a job run, an audit row and an idempotency record. A refusal writes
   nothing.
2. The outbox dispatcher publishes `provena/autonomous-sourcing-target-company.confirm.requested.v1`.
   The function `confirm-autonomous-sourcing-target-company-v1` runs.
3. Each round claims the job, writes the dispatching lookup, makes one Exa call
   outside any transaction, and settles the job with the answer.
4. A confirmed company becomes `queued` with the provider's id, canonical name and
   website. The size and funding the answer carried are kept in
   `app.autonomous_sourcing_company_stages`. The next cycle compares the company with
   the client and plans it like any queued company that is not above it. See
   [autonomous-sourcing-company-stage.md](autonomous-sourcing-company-stage.md).
5. The dialog stays open and reads the company's row from the list the page
   refreshes every five seconds while a Member's company is pending.

## Components

| Layer          | File                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------- |
| Domain         | `packages/domain/src/autonomous-sourcing-company-match.ts`                                        |
| Contract       | `packages/contracts/src/outbox-events.ts`                                                         |
| Application    | `packages/application/src/autonomous-sourcing-company-confirmation.ts`                            |
| Add command    | `packages/application/src/autonomous-sourcing-target-list.ts`                                     |
| Web adapter    | `packages/database/src/autonomous-sourcing-target-list-repository.ts`                             |
| Worker adapter | `packages/database/src/autonomous-sourcing-target-confirmation-repository.ts`                     |
| Migration      | `supabase/migrations/20261121004532_autonomous_sourcing_member_companies.sql`                     |
| Workflow       | `apps/workflows/src/inngest/confirm-autonomous-sourcing-target-company.ts`                        |
| Web action     | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-company-actions.ts`                |
| Web dialog     | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-add-company-dialog.tsx` |

## Data

No table is added. A Member's company reuses the target, source, lookup and job
tables.

| Object                                           | Change                                                                                                                                                                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.autonomous_sourcing_target_companies`       | `source_group` accepts `member`. `autonomous_sourcing_target_companies_member_added_check` makes a company a `member` exactly when `added_by_member_id` is set. `rank` is null.                  |
| `app.autonomous_sourcing_target_company_sources` | A `member` row holds the typed request as its reason, `name (website)`, and its place among the Role's Member companies. The provider's canonical name never replaces it.                        |
| `app.autonomous_sourcing_company_lookups`        | `cycle_id` is null for a Member company's one lookup. The composite key to cycles is `MATCH SIMPLE`, so no cycle is needed.                                                                      |
| `app.job_runs`                                   | `job_runs_autonomous_sourcing_confirmation_shape_check`: interactive lane, subject `autonomous_sourcing_target_company`, one attempt, an outbox event, a claim token exactly while `processing`. |

The group order is `mentioned`, `member`, `recommended`, `market`. It is written in
`autonomousSourcingTargetSourceGroups`, in `private.autonomous_sourcing_target_group_rank`, in
both group checks and in the stored persona's shape check.
`scripts/database/autonomous-sourcing-target-group-catalogue.test.ts` keeps them equal.

| Company state                     | Meaning                                                                |
| --------------------------------- | ---------------------------------------------------------------------- |
| `pending_lookup`                  | Waiting for its check. It is not planned or searched.                  |
| `queued`                          | Confirmed. Planned by the next cycle.                                  |
| `not_found`, `no_match`           | Exa returned no company the rule accepts.                              |
| `not_found`, `lookup_ambiguous`   | The answer was lost after the call. It is never repeated.              |
| `not_found`, `lookup_interrupted` | A crash left the lookup behind. It is charged once and never repeated. |
| `not_found`, `lookup_failed`      | The check never reached Exa or failed. The reason is on the job run.   |
| `not_found`, `query_refused`      | The name mentions a protected characteristic. It was never sent.       |
| `dropped`, `duplicate_company`    | Exa gave the Role this provider company already.                       |

## Confirmation rule

`matchConfirmedCompany` in `packages/domain/src/autonomous-sourcing-company-match.ts`
dispatches by kind. A Role Brain item keeps `matchMentionedCompany`. A Member's company
uses `matchMemberAddedCompany`:

1. The first candidate whose website is the requested one.
2. Otherwise the only candidate whose name equals the requested name word for word
   once legal words are dropped, in both directions, and for which the requested
   website or the candidate's is missing. Two such candidates match nothing.
3. Otherwise none.

"Stripe" matches "Stripe, Inc.", never "Stripe Labs". A name of fewer than two
characters never matches. A candidate whose website is a link shortener or an
aggregator reads as having none, through `providerCompanyDomainOf`.

## One shared step

`confirmAutonomousSourcingTargetCompany` in
`packages/application/src/autonomous-sourcing-company-confirmation.ts` is the step the
cycle's target stage and a Member's check both run for one company, in this order.

1. Text that mentions age or gender is never sent. The begin door skips the company.
2. The shared Exa gate admits the call, or the step reports it busy or unavailable.
3. The caller's begin door writes the dispatching lookup that fences the call.
4. One Exa call runs. A 429 records the shared cooldown before the step returns.
5. The step returns the answer to record. It persists nothing.

The cycle records it through `private.record_autonomous_sourcing_target_lookup`. A Member
check passes it to `private.settle_autonomous_sourcing_target_confirmation`, which records
and settles the job in one transaction. A record or settle that throws leaves the
lookup `dispatching`, and the next claim settles it as `interrupted`. Nothing retries a
lookup.

A company the record door confirms on a switched-on Role is also tracked as a market company, in
the same transaction. Tracking answers `invalid_request` instead of raising, so a paid answer is
never lost. See [market-signals.md](market-signals.md).

## Doors and authority

| Door                                                          | Caller           | Purpose                                                                             |
| ------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------- |
| `private.add_autonomous_sourcing_target_company`              | `provena_web`    | Add a company and queue its check.                                                  |
| `private.claim_autonomous_sourcing_target_confirmation`       | `provena_worker` | Take the 660 second lease, settle a lookup a lapsed claim left, return the company. |
| `private.begin_autonomous_sourcing_target_confirmation`       | `provena_worker` | Write the dispatching lookup after the checks below.                                |
| `private.settle_autonomous_sourcing_target_confirmation`      | `provena_worker` | Record the paid lookup, then release the job or end it with a result code.          |
| `private.dead_letter_autonomous_sourcing_target_confirmation` | `provena_worker` | End a job whose retries are spent.                                                  |
| `private.autonomous_sourcing_role_inflight_micro_usd`         | none             | What a Role holds against its cap for work not yet paid.                            |
| `private.interrupt_autonomous_sourcing_confirmation`          | none             | Settle a Member company's `dispatching` lookup as `interrupted`.                    |

The add door checks the active Member pair and validates the name and website. It then
locks the Company for share and the Role for no key update, never a cycle, so two adds
for one Role are serialized and no lock follows the Role lock with a cycle lock.
A stored request with the same key replays. It then refuses, in order: an inactive
Role or Company, a company an exclusion covers (through the one exclusion match rule),
a company already listed by name or website, and a lookup the monthly cap cannot hold.
A removed company is `target_removed` and any other listed one is `already_listed`.
A `not_found` or `dropped` company never blocks, so adding it again is how a mistyped
website is fixed. Scope is `autonomous_sourcing.target_list:<role id>`.

Closed outcomes of the add door: `requested`, `replayed`, `actor_forbidden`,
`invalid_request`, `role_not_found`, `role_inactive`, `company_excluded`,
`target_removed`, `already_listed`, `monthly_cap_reached`, `idempotency_conflict`.
The write is one audit row, `autonomous_sourcing.target_company_added`, of identifiers
and a website flag, and no company text.

The worker doors lock the job run, then the lookup, then the company, and never a
cycle. `private.begin_autonomous_sourcing_target_confirmation` answers `stale`,
`already_dispatched`, `skipped`, `target_removed`, `company_excluded`, `role_inactive`,
`monthly_cap_reached` or `admitted`. Settle ends the job with a closed result code:
`confirmed`, `not_confirmed`, `uncertain`, `refused`, `already_settled`,
`target_removed`, `company_excluded` or a failure (`provider_not_configured`,
`provider_authentication_failed`, `provider_credits_exhausted`, `provider_not_entitled`,
`provider_rate_limited`, `provider_unavailable`, `monthly_cap_reached`,
`role_inactive`). A failure is the job's `error_code`. A company never reached is
`not_found` with `lookup_failed`, so none stays pending. Each end writes one audit row
`autonomous_sourcing.target_company_checked` of identifiers and codes. No door writes
`app.company_facts`, the removal flag or an exclusion.

## Function

`confirm-autonomous-sourcing-target-company-v1` has three retries for crashes only.
Concurrency is two overall and one per Role. A busy claim throws `RetryAfterError`.
A 429 releases the job, the function sleeps through the cooldown, and up to two more
rounds run. The last round ends the job as `provider_rate_limited`. Step outputs hold
ids, codes and counts. `onFailure` waits through a live lease and dead-letters the job.

## Spend

A Member check has no cycle, so its cost is on the lookup row. `private.autonomous_sourcing_month_spend_micro_usd`
sums the Role's cycle costs and the cost of this month's lookups with no cycle. An
interrupted lookup is charged the standard price. The add door and the begin door
refuse when month spend, plus every dispatching lookup, dispatched search, drafting
persona attempt and claimed judgement batch at its reserve, plus one lookup would pass
the Role's cap. The cycle's own begin doors count their own stage only.

## Web mapping

The action accepts exactly `roleId`, `name`, `website` and `idempotencyKey`, each once.
It refuses a name with fewer than two letters or digits, a name that mentions a
protected characteristic and a website that is not a company's own host, before any
Member or database is read.

| Outcome                                                  | Result                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------ |
| `requested`, `replayed`                                  | Success with the company's id. A new request wakes the dispatcher. |
| `actor_forbidden`                                        | Redirect to `/not-authorized`.                                     |
| `already_listed`, `target_removed`, `company_excluded`   | The matching message; the page refreshes.                          |
| `monthly_cap_reached`, `role_inactive`, `role_not_found` | The matching message.                                              |
| `idempotency_conflict`                                   | `conflict`.                                                        |
| `invalid_request`, an unknown outcome, a thrown error    | `invalid` or `unavailable`, never success.                         |

The dialog keeps one idempotency key while an answer is unknown. Its one status region
says whether Exa is checking, confirmed the company, does not recognise it, or was
interrupted, and says each refusal in a sentence. A row shows the word Added by a
Member, how it was added, and a status that names the Exa check.

## Known gaps

- A Role Brain company that Exa later resolves to a Member company's provider id is
  dropped as `duplicate_company`. The surviving Member row does not gain the
  mentioned badge.
- A Member cannot pick among similar names. A name Exa matches to several companies
  by name alone is not confirmed.
- Only the companies the Companies page lists block a duplicate add. A Role Brain
  company of an earlier cycle's version does not.
- Add company has no Check again action. A Member adds the company again.
- A Member lookup is outside any cycle cap. A lookup and a search started together can
  pass the monthly cap by one lookup, because the cycle's own begin doors do not count
  a Member lookup in flight.
