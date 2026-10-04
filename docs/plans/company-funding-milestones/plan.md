# Sourcing Search: company funding milestones in a timeframe implementation plan

| Field                    | Value                                                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active`                                                                                                                           |
| Owner                    | Shivam Suri                                                                                                                        |
| Tracking                 | [PRO-315](https://linear.app/provena-os/issue/PRO-315) to [PRO-322](https://linear.app/provena-os/issue/PRO-322), project P-PRO-16 |
| Target                   | Checklist sourcing: "raised a round within the last N months", and run caps of 250 credits/40 pages                                |
| Target branch            | `main`                                                                                                                             |
| Verified repository base | `5e73c7bdacf47c5fae60786c72d7e2083559a8fb`                                                                                         |
| Last verified            | 2026-10-03                                                                                                                         |
| Review cadence           | Re-verify when a prompt version, the evidence schema or a `company_class` predicate field changes                                  |

## Outcome

A recruiter can say "SDRs in NYC working at companies that raised Series C in
the past year", "a company that hit Series A in the last year", "a Series C
company that raised in the last 2 years" or "went public in the last 18 months"
to the Sourcing chat agent and get a code-checked requirement on the Checklist
card. The Why chip shows the round and its date. One run can scan up to 4,000
people inside a 250-credit cap.

Today the agent drafts such a request as "reached Series C while they worked
there" and says it cannot verify the timeframe: the stage check
([People & Company Attributes](../people-company-attributes/plan.md), T4)
answers which stage a company held, not when a round happened.

### Success measures

- A1 The owner's sentence produces a Checklist card that reads "raised Series C
  in the last 12 months", through the real worker in the local app.
- A2 In that run, at least one Match shows a Series C round dated inside the
  window and no Match shows a round outside it.
- A3 An employer with no funding record reads **Not known**, never "not met",
  and plans no history fetch.
- A4 A spec that does not set the new field evaluates exactly as before.
- A5 A checklist run asked for 100 matches at a 5% sample rate starts without
  the over-cap dialog and can claim an eleventh page.
- A6 `pnpm check` is green at every commit and `CI` and `Database` are green on
  each pull request head.

## Current evidence

| Claim                                                                                                                      | Evidence or reproduction                                                                                                                       | Source/path                                                  | Verified at             |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------- |
| The company snapshot already stores the last round's type and date                                                         | `lastRoundType`, `lastFundraiseOn` on `CompanyFactsView`                                                                                       | `packages/application/src/sourcing-company-facts.ts`         | `5e73c7bda`, 2026-10-03 |
| Nothing reads a round date as a condition                                                                                  | `stageOperand` reads held stages per stint only                                                                                                | same file                                                    | `5e73c7bda`, 2026-10-03 |
| The person search has no employer-funding filter                                                                           | A probe filter on a current-employer funding path was refused: 162 valid paths, none for funding                                               | Crustdata `/person/search`, via the vendor's MCP wrapper     | 2026-10-03              |
| The company search can filter on round type and date                                                                       | `funding.last_round_type = series_c` and `funding.last_fundraise_date => 2025-10-03`: 533 companies                                            | Crustdata `/company/search`, via the vendor's MCP wrapper    | 2026-10-03              |
| The recall-safe company superset is large                                                                                  | Last round in the window, typed Series C or later or untyped: 12,141 companies; any round in the past year: 35,353                             | same                                                         | 2026-10-03              |
| Most companies have no dated round on record                                                                               | 32,656 of 257,904 US companies with 50 or more staff have a `last_fundraise_date`                                                              | same                                                         | 2026-10-03              |
| The round-type vocabulary is wider than the closed stage set                                                               | Autocomplete lists `series_i`, `series_j`, `angel`, `private_equity`, `corporate_round`, `undisclosed`, `series_unknown`, crowdfunding and ICO | Crustdata `/company/search/autocomplete` (free)              | 2026-10-03              |
| The run cap is one constant; SQL accepts 1,000 to 1,000,000 milli-credits                                                  | `sourcingRunDefaultCreditCapMilli = 30_000`; `p_credit_cap_milli not between 1000 and 1000000`                                                 | `packages/contracts/src/sourcing-run.ts`, lineage migration  | `5e73c7bda`, 2026-10-03 |
| The page cap is ten, in TypeScript and SQL                                                                                 | `sourcingScanPageCap = 10`; `p_page_ordinal > 10`                                                                                              | `sourcing-company-facts.ts`, `20261001000000` migration      | `5e73c7bda`, 2026-10-03 |
| A stage requirement was decided for about one kept person in twenty, because six in ten snapshots carry no last-round type | Live check of 2026-10-03                                                                                                                       | [attributes plan](../people-company-attributes/plan.md), FU2 | 2026-10-03              |

The probes spent about 0.4 Crustdata credits.

### Known gaps and assumptions

- The probes went through the vendor's MCP wrapper, not this repository's
  adapters. M4's live check is the proof through our own code.
- A snapshot is refreshed every 30 days, so a round announced in the last month
  can be missed. Stated in the docs and in the agent's reply; not fixed here.
- Near-misses will be large for these requests (M-D2). The live check reports
  the split.
- Round history keeps the 20 newest rounds and is cached permanently. The
  20-round limit does not bite for a window ending today, but staleness does: a
  cache that predates the snapshot's last round cannot support a "no wanted
  round" fail, so that company stays "Not known" (M2 R11, follow-up F1).

## Scope

### In scope

- A "raised a round within the last N months" condition on the `company_class`
  definition, for funding rounds and IPO.
- Its evaluation from cached company facts, its Checklist card and Why chip
  rendering, and the chat prompt, corpus and docs that teach it.
- Raising the checklist run's credit cap to 100 and its page cap to 20.

### Non-goals

- Company-first pool narrowing (M-D4).
- Headcount milestones such as "crossed 100 employees" (M-D1).
- "Was employed there when the round happened".
- Widening the stage normaliser (attributes plan T4 FU2) and releasing the
  history reserve on an exhausted pool (T4 FU1).

### Constraints

- No new flag, table or provider endpoint. The scan's page budget, history
  reserve, 25-companies-per-page and 100-per-run history limits keep their rules.
- A stage or a round is never guessed: an untyped round is unknown.
- Stored specs and stored evidence must keep loading.
- Paid live runs stay inside the recorder's cap (120 credits through PRO-319, 200 since PRO-321) and one scan's cap.

## Sources and decisions

Owner decisions, asked on 2026-10-03:

| ID   | Decision                                                                                                                                                                                                                                                                                      |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M-D1 | Scope is funding rounds and IPO. Headcount milestones are out.                                                                                                                                                                                                                                |
| M-D2 | An employer with no funding record reads **Not known** (Near-miss), the same rule as the stage check. Never "not met".                                                                                                                                                                        |
| M-D3 | A wanted round up to 3 months outside the window is a Near-miss (a fixed grace, like `minMonths`).                                                                                                                                                                                            |
| M-D4 | No pool narrowing in this plan. Company-first narrowing is a recorded follow-up.                                                                                                                                                                                                              |
| M-D5 | The checklist run's credit cap goes from 30 to 100 and its page cap from 10 to 20 pages, so one run can reach about 100 matches at a 5% match rate.                                                                                                                                           |
| M-D6 | The checklist run's credit cap goes from 100 to 250 and its page cap from 20 to 40 pages (owner, 2026-10-04), so a run with no company requirement can reach 200 matches at a 5% match rate. Accepted: a run with a company requirement still stops early on company-lookup cost until M2 F4. |

Defaults taken by the planner and accepted with the plan:

- The window is calendar time before the run's pool as-of date. It does not
  depend on when the person joined; the `employer_definition` quantifier
  (`current` for "works at") picks the employer.
- "Series C company that raised in the last 2 years" is drafted as "raised a
  Series C round in the last 24 months".
- With no stage named, any equity round counts, including an untyped one
  (`series_unknown`, `private_equity`, `corporate_round` and the like). Debt,
  grants, secondaries and convertible notes do not.

## Architecture and contract impact

| Surface                  | Current behavior                                                    | Intended change                                                                                                                      | Compatibility or failure concern                                                              |
| ------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Product/domain           | A definition names stages held while there or today                 | `raisedWithinMonths` (1 to 120, nullable, default null) on the `company_class` predicate                                             | Null keeps today's behavior; stored specs parse                                               |
| Data/migrations          | Checklist evidence v4; ten-page cap in `claim_sourcing_run_page`    | Evidence v5 adds `companyRoundOn`; page cap 20; prompt rows v17 (schema) and v18 (teaching), prompt row v19 (one template paragraph) | The head and floors move with each migration; v1 to v4 evidence is upgraded on read           |
| API/events/serialization | Chat output schema has nine predicate keys                          | A tenth required nullable key                                                                                                        | OpenAI strict mode: a nullable integer is `type: ["integer", "null"]`                         |
| UI/copy/accessibility    | Definition form has stage and size fields; Why chip shows the stage | A "Raised within (months)" field; chip captions "Raised Series C · Mar 2026", "Last raised Jun 2023"                                 | Status stays a word; copy from `apps/web/messages/en.json`                                    |
| Providers/workflows      | Snapshot at 0.03 credits; history at 2 credits, rarely affordable   | No new call. History is planned for a milestone only when the snapshot cannot settle it                                              | With the 100-credit cap the history reserve leaves budget, so history fetches will now happen |
| Config/security/privacy  | No change                                                           | N/A                                                                                                                                  | Company facts are not personal data                                                           |
| Operations/observability | Rollback runbook for prompt v16                                     | A v18 rollback entry                                                                                                                 | Rollback is a forward migration                                                               |

### Evaluation rule

`windowStart` is the as-of date less N months and `graceStart` is three months
before that. The round list is the cached rounds, the snapshot's dated last
round and the IPO date, classified by the existing exact-token rule.

| Evidence                                                                               | Result                                         |
| -------------------------------------------------------------------------------------- | ---------------------------------------------- |
| A wanted round dated from `windowStart` to the as-of date                              | Pass                                           |
| A wanted round dated from `graceStart` up to `windowStart`                             | Near, closeness scaled across the three months |
| The snapshot's last round, of any type, is dated before `graceStart`                   | Fail: the newest round is too old              |
| The newest round is in the window with a known stage below every wanted stage          | Fail                                           |
| The newest round is in the window but later than the wanted stages, neutral or untyped | Not known; round history can settle it         |
| A last-round type with no date                                                         | Not known; round history can settle it         |
| No funding record at all                                                               | Not known (M-D2); no history fetch is planned  |

When the field is set, the stage condition ignores `measured`; headcount and
growth still follow it. `companyStage` carries the round's stage,
`companyRoundOn` its date, and `stageMeasured` stays null.

### Invariants

- A spec with `raisedWithinMonths` null evaluates byte for byte as before.
- A round is counted only on a date the provider gave; no date is inferred.
- A scan never exceeds its credit cap because of a milestone's history need.
- The rescore and `estimate_checklist` read the cache only, as today.

### Failure and degraded behavior

- No snapshot, or a snapshot with no funding record: the requirement is
  unverified and the person bands Near-miss when everything else passes.
- History that is unaffordable or settles `unavailable`: the requirement stays
  unverified for the employers the snapshot could not settle.

## Delivery graph

```text
M0 (caps) ──► M1 (contracts, evidence v5, prompt v17) ──┬──► M2 (evaluation) ──┐
                                                         └──► M3 (Sourcing tab) ┴──► M4 (prompt v18, corpus, docs, live check)
                                                                                    ──► M5 (caps 250/40) ──► M6 (recorder) ──► M7 (web search, v19, recording)
```

| ID  | Outcome                                                                              | Branch                                          | Base branch/PR | Depends on | Status                                                                      | PR                                                                                                                     |
| --- | ------------------------------------------------------------------------------------ | ----------------------------------------------- | -------------- | ---------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| M0  | Run caps of 100 credits and 20 pages                                                 | `feat/pro-315-m0-run-caps`                      | `main`         | N/A        | Merged                                                                      | [#649](https://github.com/provena-eng/provena-os/pull/649)                                                             |
| M1  | `raisedWithinMonths`, evidence v5 and prompt v17 (schema only)                       | `feat/pro-316-m1-contracts-evidence-v5`         | M0             | M0         | Merged                                                                      | [#651](https://github.com/provena-eng/provena-os/pull/651)                                                             |
| M2  | The milestone is evaluated from company facts                                        | `feat/pro-317-m2-milestone-evaluation`          | M1             | M1         | Merged                                                                      | [#652](https://github.com/provena-eng/provena-os/pull/652)                                                             |
| M3  | The Sourcing tab shows and edits the milestone                                       | `feat/pro-318-m3-sourcing-tab`                  | M2             | M1         | Merged                                                                      | [#653](https://github.com/provena-eng/provena-os/pull/653)                                                             |
| M4  | Prompt v18, corpus, docs and the live check                                          | `feat/pro-319-m4-prompt-corpus-docs`            | M3             | M2, M3     | Merged (recording made under M7)                                            | [#654](https://github.com/provena-eng/provena-os/pull/654)                                                             |
| M5  | Run caps of 250 credits and 40 pages                                                 | `feat/pro-320-m5-run-caps-250-credits-40-pages` | `main`         | M0         | Merged                                                                      | [#655](https://github.com/provena-eng/provena-os/pull/655)                                                             |
| M6  | The fixture is recorded on v18; the recorder's cap is 200 credits                    | `feat/pro-321-m6-v18-recording`                 | `main`         | M4, M5     | Merged (recorder cap, retries; its v18 recording was not committed, see M7) | [#656](https://github.com/provena-eng/provena-os/pull/656), [#657](https://github.com/provena-eng/provena-os/pull/657) |
| M7  | A turn survives an unfinished web search; prompt v19; the fixture is recorded on v19 | `feat/pro-322-m7-web-search-v19-recording`      | `main`         | M6         | In review                                                                   | to be opened ([plan](pro-322-m7-web-search-v19-recording.md))                                                          |

### Stack rules

- M1 stacks on M0 because both move the schema head and floors. M2 and M3 are
  developed in parallel on M1; M3 is rebased onto M2 before review so the stack
  is linear.
- Each slice carries its own tests and docs and is green on its own.

## Concurrency and conflict map

| Path or resource                                                    | Writers/users | Conflict or side effect                           | Coordination rule                                                                        |
| ------------------------------------------------------------------- | ------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Schema head and floor pins (`schema-compatibility.ts` and its pins) | M0, M1, M4    | Every migration moves the same lines              | Serialize: M0, then M1, then M4                                                          |
| `packages/contracts/src/sourcing-checklist.ts`                      | M1            | The contract every later slice reads              | M2 and M3 start only from M1's tip                                                       |
| `packages/application/src/sourcing-company-facts.ts`                | M0, M2        | M0 changes the page-cap constant, M2 the operands | M2 starts from M1, which contains M0                                                     |
| The local Supabase stack (fixed ports)                              | every slice   | One stack per machine, bound to one checkout      | One slice at a time holds it; the owner released the main checkout.s stack on 2026-10-03 |
| Crustdata and OpenAI spend                                          | M4            | Paid recording and live scan                      | One run at a time, inside the stated caps                                                |

## Slice details

### M0 — Run caps: 100 credits, 20 pages

**Outcome:** a checklist run and a Find N more continuation stop at 100 credits
or 20 pages, whichever comes first.

**Behavior and boundaries:**

- `sourcingRunDefaultCreditCapMilli` becomes 100,000. SQL already accepts it.
- `sourcingScanPageCap` and `private.claim_sourcing_run_page` move to 20 in
  migration `20261005000000_sourcing_scan_page_cap.sql`; the head and floors
  follow. The local canary keeps its own pinned caps.
- Accepted side effect: the history reserve on page 1 becomes 57 credits, which
  leaves about 40 credits for round and headcount history. History fetches,
  almost never affordable at 30 credits, will now run.

**Acceptance criteria:**

- [ ] A5 above.
- [ ] pgTAP: page 11 is claimable and ordinal 21 stops on `page_cap`.
- [ ] The over-cap dialog opens only for a projection above 100 credits.

**Validation:** the narrow tests of the touched packages, `pnpm check`, and the
`Database` workflow for pgTAP.

**Rollback:** revert the constants and add a forward migration restoring 10.

### M1 — Contracts, evidence v5, prompt v17 (schema only)

**Outcome:** the field and the evidence key exist everywhere and nothing sets
them, so behavior is unchanged.

**Behavior and boundaries:**

- `raisedWithinMonths` on `companyClassPredicateSchema` and in the strict JSON
  Schema; evidence detail and envelope v5 with `companyRoundOn`; v4 kept as a
  historical reader and upgraded on read.
- Migrations `20261005010000_sourcing_checklist_evidence_v5.sql` and
  `20261005020000_sourcing_chat_prompt_v17.sql` (v16's template byte for byte,
  the new schema, `schema_version` 5).

**Acceptance criteria:**

- [ ] A stored v16-era spec and a stored v4 evidence row both load.
- [ ] The schema-drift test proves v17's template equals v16's and its schema
      equals the application's.
- [ ] A4 above.

**Validation:** `packages/contracts` and `packages/database` tests, the drift
test, `pnpm check`, the `Database` workflow.

**Rollback:** a forward migration re-activating v16; v5 evidence rows remain
readable by a build that knows v5 only, so revert code and prompt together.

### M2 — Evaluate the milestone

Implementation plan: [pro-317-m2-milestone-evaluation.md](pro-317-m2-milestone-evaluation.md).

**Outcome:** a definition with `raisedWithinMonths` is decided per employer by
the evaluation rule above.

**Behavior and boundaries:**

- A `roundOperand` in `sourcing-company-facts.ts` replaces the stage operand
  when the field is set; `needsHistory` and `planCompanyHistoryNeeds` also plan
  history for a milestone the snapshot could not settle.
- `describeChecklistDefinition` names the condition in the audit text.

**Acceptance criteria:**

- [ ] One unit case per row of the evaluation table.
- [ ] A3 above, proven in `sourcing-run-scan.test.ts`.

**Validation:** `packages/application` tests, `pnpm check`.

### M3 — Sourcing tab

**Outcome:** the Checklist card states and edits the condition and the Why chip
shows the round and its date.

**Behavior and boundaries:**

- `DefinitionRow` gains a "Raised within (months)" field posted through
  `saveSourcingChecklistTuningAction`; an edit appends a `human_edit` version
  and requests the zero-cost rescore like any tuning edit.
- `whyDetails` renders whatever evidence v5 carries and computes nothing.

**Acceptance criteria:**

- [ ] Browser cases over the real evaluator and fixture company facts: pass,
      near and not known shown; fail hides the person (a failing requirement
      bands the row Hidden, so its chip text is proven in component tests), at
      phone width and in dark mode.

**Validation:** component tests, the orchestrator's local run of
`apps/web/e2e/sourcing-checklist.spec.ts` (the blocking CI smoke does not select
it), `pnpm check`.

### M4 — Prompt v18, corpus, docs, live check

**Outcome:** the agent drafts the requirement from plain requests and the docs
say what is live.

**Behavior and boundaries:**

- Migration `20261005030000_sourcing_chat_prompt_v18.sql`: v17's schema byte
  for byte; the template changes four paragraphs: definitions, the
  `find_companies` example list, routing and the reply rule.
- Seven new corpus cases: the owner's sentence, four timeframe sentences, a
  stage with no timeframe and a recency question; `recently_funded` is asserted
  as a question or a checklist definition, never a company list.

**Acceptance criteria:**

- [ ] A1 and A2 above.
- [ ] Every carried-over live corpus case still passes its `expect`, bar
      recorded variance.

**Validation:** the recorder and `compare`, the live Playwright run, `pnpm
check`, both CI workflows.

**Rollback:** a forward migration activating a new version with v17's template and schema (runbook entry).

### M5 — Run caps: 250 credits, 40 pages

**Outcome:** a checklist run and a Find N more continuation stop at 250 credits
or 40 pages, whichever comes first, so a run with no company requirement can
reach 200 matches at a 5% match rate (M-D6).

**Behavior and boundaries:** see [the M5 plan](pro-320-m5-run-caps.md). The
constants and migration `20261006000000` move the caps and every pin; the
results reader no longer refuses a run that keeps more than 500 people.

**Rollback:** revert the TypeScript constants and add a forward migration
restoring 20 pages (the M5 plan, section 10).

## Validation evidence

| Scope                   | Command or evidence                                                                                            | Result                                                                                                                                                                                                                                                                     | SHA/date                             |
| ----------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Repository              | `pnpm check`                                                                                                   | M0: green locally                                                                                                                                                                                                                                                          | `7592cced7`, 2026-10-03              |
| Repository              | `pnpm check`                                                                                                   | M1: green locally at both feature commits                                                                                                                                                                                                                                  | `f29b20ac4`, `5725bfd07`, 2026-10-03 |
| Repository              | `pnpm check`                                                                                                   | M2: green locally at both feature commits                                                                                                                                                                                                                                  | `3bf7c2d0f`, `10063acad`, 2026-10-04 |
| Repository              | `pnpm check`                                                                                                   | M3 and M4 part A: green locally at each commit                                                                                                                                                                                                                             | 2026-10-04                           |
| Repository              | `pnpm check`                                                                                                   | M5: green locally at each of the four commits                                                                                                                                                                                                                              |
| Database                | `pnpm check:database:core`                                                                                     | M0, M1 and M4: pgTAP passed (143, 144 and 144 files); every other step passed except `test:slack-decision-concurrency`, which runs only in GitHub CI. On M4 the Outreach acceptance concurrency step failed twice and then passed twice with no change                     | 2026-10-04                           |
| Integration and browser | `pnpm test:integration`; Playwright `sourcing-checklist`, `sourcing-scan`, `sourcing-lineage`, `sourcing-chat` | M0, M1 and M3 (which contains M2): integration passed; browser 14 of 14 (M0), 61 of 62 with the one timeout passing alone (M1), 73 of 73 (M3)                                                                                                                              | 2026-10-04                           |
| Remote CI               | `CI` and `Database`                                                                                            | Green on #648, #649, #651, #652 and #653, and on #654's part A head                                                                                                                                                                                                        | 2026-10-04                           |
| Live                    | Seven-case run of the new corpus cases on v18                                                                  | 7 of 7 passed; each drafting case estimated; US$0.58, 40.3 credits                                                                                                                                                                                                         | `eb1025cd0`, 2026-10-04              |
| Live                    | Role D through the real chat and scan workers (the owner's sentence)                                           | Card "raised Series C in the last 12 months"; 600 of 933 scanned, 6 matches, 328 near misses, stopped on the 100-credit cap (18 people, 82 company); milestone decided for 7 of 334 kept people; every match a Series C round inside the window. A1 and A2 met             | `eb1025cd0`, 2026-10-04              |
| Live                    | Role E (same request, no city), run unintentionally because `--grep "Role D"` matched its title                | 600 of 73,979 scanned, 8 matches, 311 near misses, 100 credits. The title is fixed                                                                                                                                                                                         | `eb1025cd0`, 2026-10-04              |
| Live                    | Full v18 recording                                                                                             | **Not completed.** Stopped at turn 33 of 51 on a provider failure; no fixture written; 32 of the 33 carried-over cases reached passed; US$3.53, 111.8 credits. `sf_startup_answered_with_estimate` re-run alone saved a checklist without its estimate                     | `85a5bd7c9`, 2026-10-04              |
| Live                    | PRO-321 recording attempts 1 and 2 (200-credit cap)                                                            | **Not completed.** Each stopped at turn 20 of 51, `yc_batch_resolved`, `sourcing_chat_output_invalid`; 19 of 19 earlier cases passed; US$1.92 and 55.7 credits, US$1.97 and 54.0 credits. The case passed in two single-case rechecks (3 credits each). No fixture written | `281225701`, `2c8784d8b`, 2026-10-04 |

## Follow-ups

| Source | Follow-up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M-D4   | Company-first pool narrowing: the exact-match cohort was 533 companies and the recall-safe superset 12,141.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| M-D1   | Headcount milestones.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| M2     | "Was employed there when the round happened".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| M2 F1  | Refresh cached round history when the snapshot's last round is newer than the newest cached round.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| M2 F2  | Order or cap milestone history by how decisive it is, if the live check shows the surplus spent on untyped rounds.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| M2 F3  | Scope the truncated-employment guard to the requirement's quantifier.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| M3     | Under a `not` group a milestone shows the newest round as "Raised ..." even when it is debt, a grant or a secondary sale, because evidence carries no round kind and the chip cannot see the rule; fix with an evidence key (M2's contract).                                                                                                                                                                                                                                                                                                                      |
| M3     | The Measured select shows the raw `while_there` value (give `SelectValue` an `items` list).                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| T4     | FU1 and FU2 of the attributes plan (history reserve on an exhausted pool; a wider stage normaliser, `series_i`/`_j`).                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| M4     | A corpus case for an answered recency bundle: fixture `recentTurns` cannot carry questions and answers, so the recorder cannot replay one.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| M4     | The unsent `find_companies` tool description and a contracts comment still list "recently funded" as an example.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| M4     | A round's amount or investors in a window is said to be uncheckable; `funding.investors` and round amounts exist in the provider's data.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| M4, M6 | The v18 recording is owed. Three attempts on 2026-10-04 did not complete: one stopped at turn 33 on a provider failure, two (PRO-321, 200-credit cap) at turn 20 on an invalid answer for `yc_batch_resolved`, which passed twice when re-run alone. Next: read the stored failure reason on the next attempt, decide whether that case needs a prompt fix or the recorder should retry an invalid answer once, then record, delete `awaitingFirstRecording`, and settle `sf_startup_answered_with_estimate` (tolerated miss if it runs out of tool calls again). |
| M2 F4  | Fetch company snapshots only for the employers a requirement's quantifier reads. The live scan looked up 2,197 companies for 600 people (82 of 100 credits) although "works at" reads only the current employer, and stopped at 600 of 933.                                                                                                                                                                                                                                                                                                                       |
| M3     | A milestone-only definition requirement still shows the growth tolerance stepper, which does nothing for it.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| M0     | `test:local-outreach-acceptance-concurrency` failed twice and passed twice locally on 2026-10-04 with no code change; unrelated to sourcing.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| M5     | Measure the results read, a Find N more carry and the judgement fallback on a run of 4,000 rows; batch the fallback admission if it nears the worker's 60 s statement timeout.                                                                                                                                                                                                                                                                                                                                                                                    |
| M5     | Make the results company filter searchable or cap its options server-side; it now lists every distinct current company of a run.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| M5     | Run one live scan at the new caps and record scanned people, the credit split and the wall time (needs the owner's go-ahead; Crustdata was out of credit on 2026-10-04).                                                                                                                                                                                                                                                                                                                                                                                          |
| M5     | The carry comment in `20260929000000_sourcing_run_lineage.sql` still says "10 x 100"; correct it the next time that function is replaced.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| M7     | A hosted search can return a person's profile page, and `recordHostedRound` stores and shows it as a consulted source. Drop social-profile hosts there.                                                                                                                                                                                                                                                                                                                                                                                                           |
| M7     | Production has no signal for an ignored search; only the recorder notes one. Add a count to the turn's telemetry if it proves common.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| M6     | A turn that spends its eight tool calls or four tool rounds on lookups cannot estimate. Reserve the last call for the estimate, or teach batching.                                                                                                                                                                                                                                                                                                                                                                                                                |
| M6     | The recorder cannot resume a stopped run, and a failed turn's hosted searches are not priced (`sourcing-turn-harness.ts:296-304`).                                                                                                                                                                                                                                                                                                                                                                                                                                |

## Progress log

| Date       | SHA         | Change or evidence                                                                                                                                                                                                                                                                                          | Next step                                             |
| ---------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 2026-10-03 | `5e73c7bda` | Plan agreed with the owner; five decisions recorded.                                                                                                                                                                                                                                                        | M0                                                    |
| 2026-10-03 | `7592cced7` | M0 implemented ([plan](pro-315-m0-run-caps.md)): caps, migration `20261005000000`, pins and docs.                                                                                                                                                                                                           | M0 review                                             |
| 2026-10-03 | `5725bfd07` | M1 implemented ([plan](pro-316-m1-contracts-evidence-v5.md)): evidence v5, `raisedWithinMonths`, migrations `20261005010000` and `20261005020000`, pins and docs.                                                                                                                                           | M1 review                                             |
| 2026-10-04 | `10063acad` | M2 implemented ([plan](pro-317-m2-milestone-evaluation.md)): round operand, milestone history planning, evidence `companyRoundOn`, audit text, tests and docs.                                                                                                                                              | M2 review                                             |
| 2026-10-04 | `9ee64cb84` | M3 implemented ([plan](pro-318-m3-sourcing-tab.md)): raised-within field, card sentence and note, Why-chip round captions, whole-card scroll fix, browser cases.                                                                                                                                            | M3 review                                             |
| 2026-10-04 | `ce9d27d74` | M4 part A implemented ([plan](pro-319-m4-prompt-corpus-docs.md)): migration `20261005030000` (prompt v18), pins, drift test, recorder captured answers, live spec Roles D and E, docs, and the corpus cases awaiting their recording. Part B (smoke, live check, recording) pending.                        | M4 part B                                             |
| 2026-10-04 | `85a5bd7c9` | M4 part B: the seven-case run and the live check passed; the full v18 recording stopped on a provider failure and is owed. Docs state the measured results.                                                                                                                                                 | Owner: top up Crustdata, then record                  |
| 2026-10-04 | `e7dad27b4` | M5 merged (#655): caps of 250 credits and 40 pages, results reader fix.                                                                                                                                                                                                                                     | M6                                                    |
| 2026-10-04 | `2c8784d8b` | M6 part A: recorder cap 200, one retry of a provider failure, stored error code and closed failure detail. Part B stopped under its rules after two recordings and two rechecks; the v18 recording is still owed.                                                                                           | Owner decision on `yc_batch_resolved`                 |
| 2026-10-04 | `90a556124` | M5 implemented ([plan](pro-320-m5-run-caps.md)): results reader bound, caps of 250 credits and 40 pages, migration `20261006000000`, pins and docs. Local `pnpm check` green at each commit; database, integration and browser validation pending.                                                          | Orchestrator: database, integration and browser runs. |
| 2026-10-04 | `0d170fdb8` | M7 part A implemented ([plan](pro-322-m7-web-search-v19-recording.md)): the adapter ignores an unfinished hosted search, recorder note, two assertion changes, migration `20261007000000` (prompt v19), pins and docs. Local `pnpm check` green at each commit; database, paid smoke and recording pending. | Orchestrator: database gate, smoke, recording.        |
