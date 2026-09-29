# ADR 0010: The checklist Sourcing engine checks facts in code and spends AI only on survivors

- **Status:** Accepted
- **Date:** September 28, 2026
- **Decision owners:** Provena engineering and product

## Context

[ADR 0009](./0009-chat-driven-sourcing.md) settled who owns meaning and who owns
mechanism in chat-driven Sourcing. Its filter-and-rank spec still had a ceiling: a
request such as "SDRs in NYC who worked at Ramp or another high-growth startup, vested
some equity, not stuck too long" was either flattened into hard Crustdata filters, which
cannot express an OR across a named employer and a company class or a fact about tenure
across promotions, or left to a model that could not check it. The 2026-09-25 evidence
and the reference experiment are recorded in
[the smart sourcing search plan](../plans/smart-sourcing-search.md) (sections 4 and 5);
that plan also holds the design detail this record summarises.

S1 to S6 (PRO-300 to PRO-305) rebuilt the search around a checklist. This ADR records
the decisions that outlive any one slice. It does not replace ADR 0009: the model still
proposes meaning, code still owns the wire format, and a paid provider call is still
never retried automatically. It adds the engine those rules now govern.

## Decision

**A four-stage funnel puts every fact in the cheapest place that can decide it.**

1. The search pool is a Crustdata person search with recall-safe conditions only:
   related titles, location, seniority, function and profile freshness. A company is
   never a pool condition, because the closed predicate set below owns employers.
2. Person facts are checked in Provena from the saved profile: role and company tenure
   merged across promotions, promotion count, titles held, school, years of experience
   and "any, current or past employer is X". This costs no credit and no token.
3. Company facts are fetched once per employer and cached in PostgreSQL: a cheap
   snapshot refreshed every thirty days, and a weekly headcount history fetched only
   when it decides a pass or fail, kept permanently.
4. AI judgement is asked only about the fuzzy conditions no field, derived fact or
   company fact answers, and only for people who already passed stages 2 and 3.

**The checklist is a closed, typed contract, not free text.** A version holds a pool,
up to twelve requirements, weighted preferences and named editable definitions. A
requirement's rule is one predicate or an `and`/`or`/`not` group of them, at most three
deep; the predicate set is closed
(`packages/contracts/src/sourcing-checklist.ts`). An `employer_definition` predicate
applies an editable `company_class` definition, such as "high-growth", to whichever
employers appear on a profile, never to a company id an agent invented. A group's
decisive answer (a `1` in an OR, a `0` in an AND) wins over an unverified sibling, so a
missing fact on one branch does not demote a person another branch already proves.

**Bands and closeness are arithmetic, not judgement.** Each requirement yields a
closeness of `1`, `0` or unverified for a membership predicate and a tolerance-scaled
value in `[0, 1]` for a duration or count. A person is a Match when every requirement
passes, a Near-miss when exactly one is near its tolerance or unverified and the rest
pass, and Hidden otherwise. `evaluateSourcingChecklist` is pure and deterministic: no
clock, fetch or database, with the as-of date injected. A Hidden person opens no
Candidacy and holds a profile snapshot for thirty days at most. A tolerance (allowance)
widens what counts as near without changing what passes.

**A checklist run scans until it has enough matches, under a cap that includes every
paid source.** `execute-sourcing-scan-v1` claims, dispatches and settles one provider
page per Inngest step. The claim decides, in order, the target reached, the pool
exhausted, the ten-page backstop and the credit cap; an unknown page cost is priced at
the conservative page-size estimate, so a missing header never loosens the cap. The cap
covers people-search credits, company-facts credits and every unsettled page.
Company-facts spend is bounded to what remains of that cap: before each provider batch
the fetch reserves the batch's worst case (thirty milli-credits per snapshot id, two
thousand per history id), trims the batch to fit and stops when nothing fits.
Companies left unfetched stay unverified, which bands a person Near-miss or Hidden
rather than inventing a fact. The remaining budget is computed in SQL by the same
arithmetic as the cap check and returned by the claim, so the worker never carries its
own total.

**Continuation and rescore share one lineage, and a child carries its parent forward.**
Find N more and a zero-cost rescore write a child run linked by `parent_run_id` and
`lineage_kind` on the same `crust_search` source, copy every parent result row and
evaluation into it, and add only their own work. The newest run in a lineage therefore
holds the whole lineage, and every per-run reader, review command and the Publish gate
stays per-run. A continuation must present the parent's exact provider query, its
pinned pool date and an approved current version. A rescore pins the new unapproved
version, makes no provider call and refuses to save while a search is active.

**AI judgement is a whole requirement, staged after code.** A `judgement` predicate is a
requirement's whole rule, never nested in a group. A code survivor of a version with any
judgement criterion is staged `awaiting_judgement`, with no Candidacy, until the
existing judgement worker resolves it in bounded batches. Only a final Match or
Near-miss opens a Candidacy. A person the judge could not resolve is admitted on the
code band as "not fully scored", and a checklist run is never failed as
`sourcing_scoring_incomplete`. A person awaiting judgement counts toward a scan's target
as a provisional Match, so the final count can be lower and Find N more tops up.

**The recall-safe pool bound follows the tolerance.** A derived narrowing bound on
current role tenure is widened by the requirement's own allowance, walking only
top-level and `and`-group rules, so the pool filter stays a safe superset of everything
the evaluator would band Match or Near-miss.

**The decisions the plan recorded as D10 to D16 stand as written.** Carry a parent's rows
forward (D10); distinguish a lineage by `lineage_kind` rather than a new run source
(D11); a rescore needs no approval but Find N more does (D12); refuse a tuning save
while a search runs (D13); open a Candidacy only after judging (D14); allow a judgement
predicate only as a whole requirement (D15); count awaiting rows as provisional Matches
(D16).

## Consequences

- A new question of the form "is X true of this person or this company" is answered by
  adding a predicate and its evaluator, not by asking a model. A model is the last
  resort, and its cost is bounded by the number of survivors, not by the pool.
- The credit cap is a real bound on paid provider spend for a scan, not a check made
  after the fact. A run that would exceed it stops with company facts unverified, and the
  Run card reports the stop reason and the credits spent, split between people and
  company sources.
- A rescore and a continuation are cheap to offer because they read carried rows, the
  cached company facts and the saved profile snapshot. The cost is one copy of the
  parent's rows per child run.
- A Hidden person's profile is redacted thirty days after its newest reference, so a
  rescore over an old lineage treats a redacted row as not re-checked rather than
  re-reading it.
- The tolerance and safe-narrowing rules couple a requirement's edit to its derived pool
  bound. Every save path re-derives the bound; a stored bound that no longer matches is
  refused by the compiler.
- The model that drafts a checklist and judges its survivors was not chosen by measured
  evidence. See the next section.

## Verification and model evidence

Every rule above is proven by checked tests that use fakes: pgTAP for the claim, the
lineage and the judgement doors, application tests for the evaluator, the company-facts
use case and the scan page loop, the sourcing-run provider-free integration scenarios,
and the browser specs under `apps/web/e2e/sourcing-*.spec.ts`. The cap bound is proven
by `supabase/tests/176_sourcing_scan_pages.test.sql`,
`packages/application/test/sourcing-company-facts.test.ts` and
`packages/application/test/sourcing-run-scan.test.ts`.

The live evidence has not been gathered. As of this record, no live agent turn has drafted
a checklist, no live judge call has run, no paged scan has run against the provider, and
the guarded canary (`pnpm local:sourcing:canary`) has never completed a cohort. Its first
live attempt (2026-09-29) failed at the first case, before any model ran, on an OpenAI
strict-schema rejection that prompt v13 fixes. Its second (the `continue` phase) completed
`simple_turn` and then failed `vague_resolve` as invalid output, for a reason the evidence
did not record; later retries go through the `attempt` phase, which now records that reason.
Its third (`attempt 3`) ran the whole cohort for the first time (15 cases, about US$0.81 and
32.93 Crust credits): judgement worked, but the NYC scan found 3 matches because company facts
and history were fetched for every row (fixed: only rows a definition can still decide are
looked up, and history keeps every further page's search funded), and two turns were rejected
(an empty search pool, fixed by prompt v14 and a schema `minItems`; an answer only a zod
refinement refused, now met by one bounded repair round). None of these fixes has been run
live.
The evaluation fixture is still hand-authored. S7 (PRO-306) adds the tooling that
produces the evidence and leaves the runs to the owner: a fifteen-case canary cohort
that drives the plan's two reference requests through a real paged scan, a rescore and a
judgement pass; a recorder that can re-record the fixture from live turns; and a
comparison of `gpt-6-luna`, `gpt-6-sol` and `gpt-6-astra` at medium effort. The
shipped model, `gpt-6-sol` at medium effort, therefore stands as a default pending that
comparison, not as a measured choice. The results and the owner's confirmation belong in
[the plan](../plans/smart-sourcing-search.md), section 19, when the runs are approved and
made; changing the model is a new prompt-row migration and, if it changes the
architecture, a new ADR rather than an edit of this one.

See [Database Architecture](../DATABASE_ARCHITECTURE.md),
[Inngest and Integration Contracts](../INNGEST_AND_INTEGRATION_CONTRACTS.md) and
[the implementation plan](../plans/smart-sourcing-search.md).
