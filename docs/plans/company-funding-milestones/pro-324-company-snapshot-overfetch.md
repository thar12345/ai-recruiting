# PRO-324 (M2 F4): fetch company snapshots only for the employers a requirement reads

| Field                    | Value                                                                                                                                           |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active`                                                                                                                                        |
| Owner                    | Shivam Suri (implementer: one agent, this checkout)                                                                                             |
| Tracking                 | [PRO-324](https://linear.app/provena-os/issue/PRO-324), follow-up M2 F4 of [Company funding milestones](./plan.md)                              |
| Target                   | A checklist scan spends company-snapshot credits only on employers an `employer_definition` quantifier or an `employer_growth` preference reads |
| Branch                   | `fix/pro-324-company-snapshot-overfetch`, cut from `main`                                                                                       |
| Pull request base        | `main`                                                                                                                                          |
| Verified repository base | `69937005f1375d342d948df4f62cf91c1c046d54` for every line reference                                                                             |
| Last verified            | 2026-10-05                                                                                                                                      |
| Review cadence           | Re-verify sections 2 and 3 if `main` changes the checklist evaluator, `sourcing-profile-facts.ts` or the company-facts selection                |

## 1. Outcome

A checklist scan page, a Find N more continuation page and the chat agent's
`estimate_checklist` sample fetch a Crustdata company snapshot only for the
employers the pinned spec can actually read: a `current`-quantifier
`employer_definition` requirement fetches a kept person's current employers
and nothing else; `past` fetches the past ones; `any` and an `employer_growth`
preference keep fetching every employer, because they read every employer. For
the same profiles and the same company facts, every band, status, closeness,
evidence figure and "Not known" outcome is unchanged; only employers nothing
reads stop being bought.

### Acceptance criteria

1. A page whose spec carries one `employer_definition` requirement with
   quantifier `current` over profiles that also list past employers reserves
   and fetches snapshots for the current employers only
   (`reserveSnapshots`/`searchByIds` receive exactly those ids).
2. The same for `past` (past employers only), `any` (every employer), a
   requirement nested in `and`/`or`/`not` groups (the leaf's own quantifier),
   two requirements with different quantifiers (the union), and an
   `employer_growth` ranking (every employer of every row the signal scores).
3. The evaluator, the history planner and the new snapshot collector pick a
   stint's quantifier scope through one shared function; none re-derives
   "current".
4. `evaluateSourcingChecklist` over the narrowed facts map returns output
   deep-equal to its output over the full map for every row, in a test that
   runs both.
5. The chat estimate prices the same narrowed ids and reports them as
   `companyFacts.needed`.
6. The rescore (cache-only) and the legacy `execute-sourcing-run-v1` path are
   unchanged.
7. No migration, schema-floor, prompt-version, contract-shape or provider
   adapter change.
8. `pnpm check` is green at every commit; `CI` and `Database` are green on the
   pull request head.

### Brief statements checked against the code

| Brief statement                                                                      | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "the scan also looks up every past employer"                                         | Correct. `runSourcingScanPage` passes `collectEmployerCompanyIds(selection.snapshotRows)` (`sourcing-run-scan.ts:533`), and that function reads every `currentEmployment` and `pastEmployment` entry with a `companyId` (`sourcing-company-facts.ts:82-96`). The S7 row selection narrows **which rows**, never **which employers** of a row.                                                                                                                                                                           |
| "the history fetch is also over-scoped"                                              | **Not so.** `planCompanyHistoryNeeds` already filters stints by each predicate's quantifier (`sourcing-company-facts.ts:1254-1260`) and skips a company with no snapshot (`:1263-1265`). History is scoped today; it is the snapshot phase that is not. This slice changes snapshot planning and leaves history planning's logic alone (it only starts calling the shared scope function).                                                                                                                              |
| "`collectEmployerCompanyIds` reads entries, the evaluator reads stints"              | Correct, and it matters. The evaluator looks facts up by `stint.companyId` (`sourcing-checklist-evaluator.ts:229-232`), which `buildEmployerStints` takes from a stint's **dated** entries only (`sourcing-profile-facts.ts:351-352`). An employer whose entries carry a `companyId` but no start date is fetched today and never read. The new collector reads stints, so that case stops being fetched too.                                                                                                           |
| "the `employer_growth` signal reads only employers that pass a definition"           | **Not so.** `scoreEmployerGrowth` reads every stint with a known figure (`sourcing-signal-scorer.ts:367-384`, recorded divergence from plan §9.4). A growth-ranked spec therefore keeps fetching every employer of every row the signal scores; the saving applies to definition quantifiers only.                                                                                                                                                                                                                      |
| "a requirement that already passes without facts can be skipped per row"             | Rejected for this slice (D3). The evaluator evaluates every operand of a group before combining (`evaluateRule`, `:521`), and an `or` picks the **first** operand at closeness 1 for its evidence (`:531-533`). Skipping a passed requirement's scope on a row another requirement makes deciding would change which operand's evidence a Why chip shows. The scope is therefore the spec-wide union across every `employer_definition` predicate, applied to each deciding row: byte-identical evidence, simpler code. |
| "the integration testkit's company-facts scenario expects both employers"            | It uses quantifier `any` (`verify-sourcing-run-integration.ts:2179`), so both Ramp and Stripe are still fetched in one batch and `searchByIdsCalls === 1` (`:2846`, `:2961`) holds. Its comment at `:2131-2139` explains the second snapshot by "`collectEmployerCompanyIds` fetches every employer ... regardless"; that sentence must be reworded, the scenario itself does not change (D8).                                                                                                                          |
| "the docs say snapshots are fetched for every employer"                              | `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md:718-719` ("Phase 1 fetches a cheap ... snapshot for every distinct employer on the page") is a current-behaviour statement and changes. `AGENTS.md:3079-3081` and `:3101-3104` record the 2026-10-04 run and M5's follow-up; both are history and gain a pointer to this slice. `README.md:1501-1503` and `:1666-1668` describe the S3/S7 rule and gain one sentence each.                                                                                                   |
| "the estimate's most-frequent-first ordering counts employers the way the scan does" | It counts distinct sample people per employer over every entry (`sourcing-chat-estimate.ts:112-141`), but only to **order** the candidate ids it is given. With the narrowed candidate set it orders the narrowed set. No change (D6).                                                                                                                                                                                                                                                                                  |

## 2. Current state (verified at `69937005f`)

### 2.1 Who reads which employers

Every consumer of `CompanyFactsView` is stint-based: it looks a company up by
`stint.companyId` after `buildEmployerStints(readProfile(profileJson), asOf)`.

| Consumer                                                                 | Source                                                | Employers it reads                                                                                                                                                                                              | Needs snapshot | Needs history                                                                                                          |
| ------------------------------------------------------------------------ | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `employer_definition` leaf, quantifier `current`                         | `sourcing-checklist-evaluator.ts:220-225`             | `stints.filter((stint) => stint.isCurrent)`                                                                                                                                                                     | Yes            | Only when `assessEmployerDefinitionStint(...).needsHistory` (`sourcing-company-facts.ts:1092-1105`)                    |
| `employer_definition` leaf, quantifier `past`                            | same                                                  | `stints.filter((stint) => !stint.isCurrent)`                                                                                                                                                                    | Yes            | same                                                                                                                   |
| `employer_definition` leaf, quantifier `any`                             | same                                                  | every stint                                                                                                                                                                                                     | Yes            | same                                                                                                                   |
| the same leaf inside `and` / `or` / `not` groups, at any depth (max 3)   | `evaluateRule` recurses into every child (`:520-549`) | the **leaf's own** quantifier; a group evaluates every operand before combining, so a leaf is read even when a sibling decides the group                                                                        | Yes            | same                                                                                                                   |
| a leaf whose `definitionId` is unknown                                   | `:216-219`                                            | none (returns unverified before reading a stint); the spec schema refuses a dangling id anyway (`sourcing-checklist.ts:778`)                                                                                    | No             | No                                                                                                                     |
| `employer_growth` ranking signal                                         | `sourcing-signal-scorer.ts:367-384`                   | every stint with a `companyId`, on every row the scorer runs over (every row)                                                                                                                                   | Yes            | Reads cached history if present; never plans a fetch (`planCompanyHistoryNeeds` walks requirements only, `:1231-1243`) |
| `planCompanyHistoryNeeds` (phase-2 planning)                             | `sourcing-company-facts.ts:1203-1302`                 | per `employer_definition` predicate of a `while_there` or `raisedWithinMonths` definition, the predicate's own quantifier scope (`:1254-1260`), over the **deciding** rows, skipping a company with no snapshot | n/a            | Plans it                                                                                                               |
| `collectEmployerCompanyIds` (phase-1 planning, today)                    | `:82-96`                                              | every `currentEmployment`/`pastEmployment` **entry** with a `companyId`, of every snapshot row                                                                                                                  | Plans it       | n/a                                                                                                                    |
| rescore batch                                                            | `sourcing-checklist-rescore.ts:199-211`               | cache read of `collectEmployerCompanyIds(rows)`; no provider call                                                                                                                                               | Cache only     | Cache only                                                                                                             |
| canary judgement staging                                                 | `scripts/local/sourcing-canary.ts:1465-1467`          | cache read of `collectEmployerCompanyIds(rows)`; no provider call                                                                                                                                               | Cache only     | Cache only                                                                                                             |
| the estimate's `frequencyOrderedEmployerIds`                             | `sourcing-chat-estimate.ts:112-141`                   | counts entries, to order a candidate set it is handed                                                                                                                                                           | Orders only    | n/a                                                                                                                    |
| `evaluateEmployerRule` (named employer), `title_held`, tenure, age, etc. | `sourcing-checklist-evaluator.ts:164-202`, `:277-503` | profile entries; never `CompanyFactsView`                                                                                                                                                                       | No             | No                                                                                                                     |

### 2.2 What "current" means in the code

`buildEmployerStints` (`sourcing-profile-facts.ts:276-371`) groups entries by
`normalizedEmployerKey` (`id:<companyId>`, else `name:<lowercased name>`) and
marks the group current when any entry sits in `currentEmployment` **or has no
end date**, whichever array it is in (`:294-298`). Consequences the collector
must honour by reusing the same stints:

- Concurrent current roles (two `currentEmployment` entries at different
  companies) are two current stints; both are read under `current`.
- A rehire (the same company in both arrays) is one stint, current; it is read
  under `current` and `any`, never under `past`.
- A `pastEmployment` entry with a null end date makes its stint current.
- `past` is a stint every entry of which has an end date and none of which is
  in `currentEmployment`.
- A stint's `companyId` comes from its dated entries (`:351-352`); a group whose
  entries are all undated has `companyId: null` and is never looked up.

### 2.3 Where the snapshot set is decided today

| Claim                                                                                                                                                                        | Source                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| The scan page selects rows (`selectRowsNeedingCompanyFacts`) and then every employer of the selected rows (`collectEmployerCompanyIds(selection.snapshotRows)`).             | `packages/application/src/sourcing-run-scan.ts:521-533`                                              |
| `selectRowsNeedingCompanyFacts` returns `decidingRows` (definition can still change the band) and `snapshotRows` (deciding, plus non-hidden rows under `employer_growth`).   | `packages/application/src/sourcing-company-facts-selection.ts:24-34`, `:74-116`                      |
| History is planned over `selection.decidingRows` through `planCompanyHistoryNeeds`, with the S7 budget and reserve.                                                          | `sourcing-run-scan.ts:538-552`; `sourcing-company-facts.ts:1685-1699`                                |
| The estimate takes the same `snapshotRows`, loads the cache, orders the uncached ids most-frequent-first, trims to the 12-credit ceiling and never plans history.            | `packages/application/src/sourcing-chat-estimate.ts:225-230`, `:237-310`, `:278`                     |
| `ensureCompanyFacts` reserves and fetches exactly the `companyIds` it is given, in batches of 15, at 30 milli-credits worst case each; cached ids answer `fresh` and cost 0. | `sourcing-company-facts.ts:1630-1681`, `:1458`                                                       |
| The rescore reads the cache for every employer and makes no provider call.                                                                                                   | `sourcing-checklist-rescore.ts:199-211`                                                              |
| The legacy `runSourcingRun` never wires company facts.                                                                                                                       | `sourcing-run.ts` (no `companyFacts` reference); `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md:733-734` |
| `collectEmployerCompanyIds` and `planCompanyHistoryNeeds` are public package exports; the selection module is not.                                                           | `packages/application/src/index.ts:1616-1626`                                                        |
| No SQL decides which ids are fetched: `private.reserve_company_fact_fetches` accepts any id list of at most 25.                                                              | `sourcing-company-facts.ts:1631-1635`                                                                |

### 2.4 Tests that pin today's behaviour

| Test                                                                                        | What it pins                                                                                                                                                    |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/application/test/sourcing-company-facts-selection.test.ts:171-480`                | `decidingRows` / `snapshotRows` per scenario; every profile has one employer, so no case can see the over-fetch.                                                |
| `packages/application/test/sourcing-company-facts.test.ts:50-75`                            | `collectEmployerCompanyIds` gathers every id across both arrays (stays true: the function is kept for cache reads).                                             |
| `packages/application/test/sourcing-company-facts.test.ts:202-300`                          | `planCompanyHistoryNeeds` over single-employer rows; unchanged.                                                                                                 |
| `packages/application/test/sourcing-run-scan.test.ts:825-897`                               | `reserveSnapshots`/`searchByIds` called with `[1]` for a one-employer page; `profileAt` (`:770-805`) builds profiles with `past: []`.                           |
| `packages/application/test/sourcing-chat-estimate.test.ts:496-623`                          | Trimming and row selection over `rawProfile` profiles (`:66-109`, current employers only).                                                                      |
| `packages/application/test/sourcing-checklist-evaluator.test.ts:372-406`                    | Concurrent current entries: the latest-starting one is the current role for `role_tenure_months`; nothing pins definition scope over concurrent current stints. |
| `apps/workflows/testkit/verify-sourcing-run-integration.ts:2743-2963`                       | Real doors, fake provider, quantifier `any`: one snapshot call, one history call, zero further calls on a second run.                                           |
| `apps/web/e2e/sourcing-checklist.spec.ts` via `sourcing-fixture.ts:1058-1071`, `:1561-1650` | The browser lane passes an in-memory `companyFacts` map straight to the evaluator; no fetch planning runs there.                                                |

## 3. Design

### 3.1 One scope function (D1)

Add to `packages/application/src/sourcing-profile-facts.ts`, beside
`buildEmployerStints`:

```ts
/** The stints an `employer`/`employer_definition` quantifier reads: `current`
 * is every stint `buildEmployerStints` marked current (an entry in
 * `currentEmployment` or with no end date), `past` every other stint, `any`
 * all of them. The checklist evaluator, the history planner and the snapshot
 * collector all pick a stint's scope here, so what is fetched and what is
 * read can never disagree (PRO-324). */
export function employerStintsForQuantifier(
  stints: readonly SourcingEmployerStint[],
  quantifier: SourcingChecklistEmployerQuantifier,
): readonly SourcingEmployerStint[] {
  if (quantifier === "any") return stints;
  const wantCurrent = quantifier === "current";
  return stints.filter((stint) => stint.isCurrent === wantCurrent);
}
```

`SourcingChecklistEmployerQuantifier` is a type import from
`@provena/contracts` (`sourcing-checklist.ts:297`); `sourcing-profile-facts.ts`
imports from `@provena/domain` today and gains this one type import, which is
inside the package's allowed direction (application depends on contracts).

Call sites that change to it, each replacing an inline ternary with the same
semantics:

- `sourcing-checklist-evaluator.ts:220-225` (`evaluateEmployerDefinitionRule`):
  `const scope = employerStintsForQuantifier(context.stints, rule.quantifier);`
- `sourcing-company-facts.ts:1254-1260` (`planCompanyHistoryNeeds`):
  `const scope = employerStintsForQuantifier(stints, quantifier);`

`evaluateEmployerRule` (`:170-178`) reads **entries**, not stints, and stays as
it is: it never touches company facts.

### 3.2 The snapshot collector (D2, D3)

Add to `packages/application/src/sourcing-company-facts-selection.ts` (the
module already imports the evaluator and `forEachSourcingChecklistPredicate`;
`sourcing-company-facts.ts` cannot host it because it would import the
evaluator, which imports it):

```ts
/** The quantifiers every `employer_definition` leaf in the spec reads, walked
 * through groups. `any` is returned as itself; the collector widens to every
 * stint when it is present. */
function employerDefinitionQuantifiers(
  spec: SourcingChecklistSpec,
): ReadonlySet<SourcingChecklistEmployerQuantifier>;

/**
 * The distinct provider company ids a page's (or sample's) company-facts
 * phase must hold a snapshot for, from the rows `selectRowsNeedingCompanyFacts`
 * chose: for every deciding row, the stints the spec's `employer_definition`
 * quantifiers read (the union across every such leaf, through groups); and,
 * when the spec ranks by `employer_growth`, every stint of every snapshot row,
 * because that signal reads every employer. Stint-based, like every reader of
 * `CompanyFactsView`, so an employer with no dated entry (whose stint has no
 * `companyId`) is never bought. Sorted ascending, like
 * `collectEmployerCompanyIds`.
 */
export function collectSnapshotCompanyIds<
  Row extends SourcingChecklistEvaluatorInputRow,
>(
  spec: SourcingChecklistSpec,
  selection: SourcingCompanyFactsRowSelection<Row>,
  asOfDateUtc: string,
): readonly number[];
```

Body, in prose: build `asOf = { precision: "day", value: asOfDateUtc }` exactly
as `evaluateSourcingChecklist` does (`:686-689`); `quantifiers =
employerDefinitionQuantifiers(spec)`; `growthRanked = ranksByEmployerGrowth(spec)`
(the existing private helper, `:48-53`). For each row of
`selection.decidingRows`: `stints = buildEmployerStints(readProfile(row.profileJson), asOf)`;
for each quantifier in `quantifiers`, add `stint.companyId` of every stint in
`employerStintsForQuantifier(stints, quantifier)` that is not null. If
`growthRanked`, for each row of `selection.snapshotRows` add every stint's
non-null `companyId`. Return the sorted, frozen, de-duplicated array.

`selectRowsNeedingCompanyFacts` and its result shape are unchanged, so every
existing assertion on `decidingRows`/`snapshotRows` stands. The union across
quantifiers is per spec, not per row's unresolved requirements (D3): a group
evaluates every operand before it combines, so a passed `or` requirement's
definition leaf is still read, and its evidence can be the definition's when
the leaf comes first. The spec-wide union keeps that evidence byte-identical.

### 3.3 Callers

- `sourcing-run-scan.ts:533`:
  `const companyIds = collectSnapshotCompanyIds(parsedSpec, selection, asOfDateUtc);`
  with the import added at `:54`. Everything else in the phase
  (`budgetMilli`, `historyReserveMilli`, `planHistory` over
  `selection.decidingRows`, the store binding, `recordCompanyCreditsUsed`) is
  untouched. The comment at `:525-527` gains: "and, within those rows, only
  the employers the spec's definition quantifiers (or an `employer_growth`
  preference) read (PRO-324)".
- `sourcing-chat-estimate.ts:225-230`:

  ```ts
  const neededIds = sourcingChecklistSpecNeedsCompanyFacts(spec)
    ? collectSnapshotCompanyIds(
        spec,
        selectRowsNeedingCompanyFacts(spec, evaluatorInputRows, asOfDateUtc),
        asOfDateUtc,
      )
    : Object.freeze([] as readonly number[]);
  ```

  `collectEmployerCompanyIds` leaves this file's imports (`:29`).
  `frequencyOrderedEmployerIds`, the ceiling trim, `planHistory: () => []` and
  the `companyFacts` counts are unchanged; `needed` now counts the narrowed
  ids, which is what the estimate prices (D6).

- `sourcing-company-facts.ts:80-96` (`collectEmployerCompanyIds`): keep, used
  by the rescore and the canary for cache reads. Replace its doc comment with:
  "Every distinct provider company id appearing in any row's employment
  history. A cache read's key set (the rescore, the canary's judgement
  staging): it reads more than any evaluator can use, which costs nothing
  against the cache. A paid snapshot fetch uses
  `collectSnapshotCompanyIds` (`sourcing-company-facts-selection.ts`) instead,
  which reads only the employers the spec's quantifiers do (PRO-324)." The
  header comment at `:1-13` says the module holds "planning that decides
  which employers still need a (paid) weekly headcount history fetch"; add
  "The paid snapshot set is chosen in `sourcing-company-facts-selection.ts`."
- `sourcing-checklist-rescore.ts`, `scripts/local/sourcing-canary.ts`,
  `sourcing-run.ts`, `sourcing-signal-scorer.ts`: no change (D4, D7).
- `packages/application/src/index.ts`: no new export. The collector's only
  callers are in the package; the canary composes `runSourcingScanPage` and
  inherits the change.

### 3.4 Equivalence argument

Let F be the full facts map a page loads today and F' the narrowed one. For a
row r and the pinned spec:

1. **Rows.** Row selection is untouched: a row not in `snapshotRows` had no
   facts fetched before and has none now; a row in `decidingRows` is in both.
2. **Definition leaves.** `evaluateEmployerDefinitionRule` reads
   `companyFacts.get(stint.companyId)` for exactly
   `employerStintsForQuantifier(stints, rule.quantifier)` (section 3.1). The
   collector puts every such `companyId` of every deciding row into the fetch
   set, for every leaf in the spec through every group (section 3.2). So for
   every lookup the evaluator makes on a deciding row, `F'.get(id)` is defined
   whenever `F.get(id)` was (same store, same ids requested, same reservation
   outcome). Every outcome, closeness, status and evidence of every
   requirement is therefore identical, and `computeBand`, `displayedScore` and
   `matchRank` with it.
3. **Growth signal.** `scoreEmployerGrowth` reads every stint of every row.
   Today it sees facts for the employers of `snapshotRows` (every entry);
   under a growth ranking the collector adds every stint of every snapshot
   row, which is the same set less undated groups that have no `companyId`
   and were never read. Without a growth ranking the signal is not on the spec
   and is never scored, so the facts it would read do not matter.
4. **History.** `planCompanyHistoryNeeds` plans only over companies with a
   snapshot, in the predicate's own quantifier scope, over the deciding rows.
   Every company it could plan for today is in the predicate's scope, which
   the collector fetched; so its plan is identical, and the budget and reserve
   arithmetic sees a smaller snapshot charge, which can only leave history
   more room, never less.
5. **"Not known".** An unverified outcome arises from a stint with no snapshot
   in scope, truncated history, an empty scope, or a snapshot that cannot
   decide. Each is computed from the same stints and the same looked-up facts
   as before. An employer that is no longer fetched is one the evaluator never
   looked up, so it never produced or removed an unverified outcome.
6. **Cached snapshots.** `loadCompanyFacts(companyIds)` returns rows for the
   ids asked for. An employer cached by an earlier, wider fetch and now outside
   the set is not loaded and, by (2) and (3), was never read. A cached in-scope
   employer answers `fresh` and costs nothing, as today.
7. **Estimate, rescore, legacy.** The estimate evaluates the sample over the
   facts it fetched, now the narrowed set, with (1) to (6) applying verbatim.
   The rescore reads the cache for every employer and the evaluator reads the
   same subset of it; the legacy path has no facts. Neither changes.

The one observable difference is the set of ids handed to `reserveSnapshots`
and `searchByIds`, which is what acceptance 1 and 2 pin.

### 3.5 What stays deliberately wider

- `any` and `employer_growth` buy every employer; they read every employer.
- The scope is the spec-wide union of quantifiers (D3). A spec with one
  `current` and one `past` requirement buys both scopes for every deciding
  row.
- `planCompanyHistoryNeeds` still plans for a predicate on a row whose
  requirement already passed (its existing over-approximation, `:1196-1201`);
  it cannot plan for a company without a snapshot, so the narrowed snapshot
  set bounds it.
- The 25-per-page and 100-per-run history limits, the S7 budget, the history
  reserve, the 120-second phase deadline and the 12-credit estimate ceiling
  are unchanged.

## 4. Implementation steps

Line numbers are at `69937005f`; re-check them if `main` moved. Use
`PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"` in front of every `pnpm`
command: the shell's default Node is v20 and the repository requires 24.19.0.

0. **Baseline.** `git status --short` is clean on
   `fix/pro-324-company-snapshot-overfetch`. Run the narrow commands of
   section 6 once to see them green before changing anything.
1. **Scope function.** Section 3.1: add `employerStintsForQuantifier` and its
   tests; switch the evaluator and the planner to it. Run
   `sourcing-profile-facts`, `sourcing-checklist-evaluator`,
   `sourcing-company-facts` tests.
2. **Collector.** Section 3.2 and its tests in the selection test file.
3. **Callers.** Section 3.3 for the scan page and the estimate, with the
   regression and equivalence tests of section 5. Reword the
   `collectEmployerCompanyIds` comment and the testkit comment (D8).
4. `pnpm check`. Commit 1.
5. **Docs.** Section 8. `pnpm exec prettier --check AGENTS.md README.md docs`,
   `git diff --check`, `pnpm check`. Commit 2.

## 5. Test plan

All with fakes; no provider, no database, no paid call. Every new case states
which ids `reserveSnapshots`/`searchByIds` receive, because that is the only
behaviour that changes.

**`packages/application/test/sourcing-profile-facts.test.ts`**, new
`describe("employerStintsForQuantifier")`, over one profile built with
`buildEmployerStints` from: a current entry at company 1 (no end date), a
second concurrent current entry at company 2, a past entry at company 3
(dated start and end), a `pastEmployment` entry at company 4 with a null end
date, a past entry at company 1 (a rehire), and a group at company 5 with a
`companyId` but no start date:

- `current` returns the stints of 1, 2 and 4 (4 because its end date is null;
  1 once, as one stint);
- `past` returns the stint of 3 only (the rehire is current, 5 has no
  `companyId` and is still returned as a stint with `companyId: null`, so the
  assertion lists company ids of the returned stints and expects `[3]` once
  nulls are filtered -- make the expectation explicit about the null stint);
- `any` returns every stint, same reference order as `buildEmployerStints`.

**`packages/application/test/sourcing-company-facts-selection.test.ts`**, new
`describe("collectSnapshotCompanyIds")`. Extend the file's `profile()` helper
with an optional past-employer list (`{ companyId, name, start, end }`) so a
row can carry past employers at other companies; keep its existing callers
unchanged by defaulting to none. Cases, each asserting the returned ids
exactly:

- **Regression (the ticket):** one requirement, `employer_definition`
  quantifier `current`, over two deciding rows whose profiles list a current
  employer (RAMP, ACME) and two past employers each (`900020..900023`):
  returns `[RAMP, ACME]` -- no past id. Add the inverse assertion that
  `collectEmployerCompanyIds` over the same rows returns all six, so the
  difference is visible in one test.
- `past`: returns the four past ids and neither current one.
- `any`: returns all six.
- nested: the requirement is `not(or[employer(Ramp, any), and[employer_definition(current), title_held]])`;
  returns the current ids only (the leaf's own quantifier, through three
  levels).
- mixed: two requirements, one `current` and one `past`: returns the union.
- a `current` requirement over a row with two concurrent current entries at
  different companies: both ids.
- a `past` requirement over a row whose only past entry has a null end date:
  returns `[]` (the stint is current).
- a `current` requirement over a row whose current entry has a `companyId`
  but no start date: returns `[]` (no dated entry, so no stint `companyId`).
- `employer_growth` ranking with no definition: every stint id of every
  non-hidden row; with a `current` definition and the growth ranking: every
  stint id of every snapshot row (the ranking widens the definition rows).
- a non-deciding row (two other requirements fail) contributes nothing, even
  under `current`.
- output is sorted ascending and de-duplicated when two rows share an employer.

**`packages/application/test/sourcing-checklist-evaluator.test.ts`**, new
case "reads the same facts whether or not unread employers are in the map"
(acceptance 4): a spec with a `current` definition requirement and a `past`
named-employer requirement, three rows with current and past employers, a
full facts map for every company (varied `growthPctTwelveMonthToday`,
`lastRoundType`, `acquisitionStatus`) and the narrowed map built by keeping
only the ids `collectSnapshotCompanyIds` returns over
`selectRowsNeedingCompanyFacts`'s selection; `evaluateSourcingChecklist` over
both maps is `toEqual`. Repeat with the `employer_growth` ranking added, where
the narrowed map equals the full one by construction and the assertion still
holds.

**`packages/application/test/sourcing-run-scan.test.ts`**, inside
`describe("company facts (S3, PRO-302)")`:

- Give `profileAt` (`:770-805`) an optional trailing `past` parameter
  (`readonly { companyId, name, start, end }[]`, default `[]`) that fills
  `employment_details.past` with dated entries.
- **Regression:** `companyFactsSpec` with `quantifier: "current"`; two
  profiles each with a current employer (1, 2) and a past employer (11, 12);
  `fakeCompanyFacts` extended so `reserveSnapshots` answers `reserve` for
  every id it is asked and `searchByIds` echoes a snapshot per id (the fixture
  today hard-codes id 1 at `:523-525`, `:537-556`). Expect
  `reserveSnapshots` called with `companyIds: [1, 2]`, `searchByIds` with
  `[1, 2]`, `recordCompanyCreditsUsed` with `companyCreditsUsedMilli: 60`,
  and both rows banded on their current employer alone.
- `past` over the same page: `[11, 12]`.
- `any` over the same page: `[1, 2, 11, 12]` (the existing `any` cases at
  `:568-897` keep passing: their profiles have no past employer).
- a mixed page where one row fails the title outright (`definitionAndTitleSpec`
  with the `current` quantifier): only the deciding row's current id.

**`packages/application/test/sourcing-chat-estimate.test.ts`**, in
`describe("runSourcingChecklistEstimate -- company-facts trimming")`:

- Give `rawProfile` (`:66-109`) an optional `past` list, same shape as the scan
  test's.
- "prices only the current employers under a current-quantifier definition":
  `definitionSpec()` with `quantifier: "current"`, three profiles each with
  one current and two past employers; expect `companyFacts.needed` 3,
  `fetched` 3, `provider.searchedIds.flat()` to be the three current ids, and
  `companyCreditsMilli` 90.
- the most-frequent-first case (`:496-563`) is unchanged (`any`).

**`packages/application/test/sourcing-company-facts.test.ts`**:
`planCompanyHistoryNeeds` gains one case, "scopes a current-quantifier
predicate to current stints": the existing `row` plus a past employer at
company 2 with a snapshot that would need history; expect `[1]`. This pins
that the planner still scopes after switching to the shared function.

**`apps/workflows/testkit/verify-sourcing-run-integration.ts:2131-2139`**:
comment only (D8). Replace the sentence from "but `collectEmployerCompanyIds`
fetches every employer" to "genuinely caching." with: "but the requirement's
`any` quantifier reads every stint, so `collectSnapshotCompanyIds` fetches
Stripe too (PRO-324 narrows the fetch to the quantifier's scope; `any` is
every employer), and Stripe needs its own registered snapshot and history --
otherwise it would never gain a cached row and would be re-fetched (breaking
the "second run makes zero calls" proof) rather than genuinely caching." No
assertion changes: `searchByIdsCalls` and `enrichCalls` stay 1 and 1.

Not changed: `apps/workflows/src/inngest/execute-sourcing-scan.test.ts` (wires
no company-facts ports), every browser spec and `sourcing-fixture.ts` (facts
are an in-memory map handed to the evaluator), `sourcing-checklist-rescore.test.ts`,
`sourcing-signal-scorer.test.ts` and its vectors, the canary tests and every
evidence file.

## 6. Validation

| Scope                | Command                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Run by      | Local Supabase stack |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | -------------------- |
| Narrow, application  | `PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH" pnpm --filter @provena/application exec vitest run test/sourcing-profile-facts.test.ts test/sourcing-company-facts-selection.test.ts test/sourcing-company-facts.test.ts test/sourcing-checklist-evaluator.test.ts test/sourcing-checklist-evaluator-age.test.ts test/sourcing-run-scan.test.ts test/sourcing-chat-estimate.test.ts test/sourcing-checklist-rescore.test.ts test/sourcing-signal-scorer.test.ts` | Implementer | No                   |
| Narrow, workflows    | `PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH" pnpm --filter @provena/workflows exec vitest run src/inngest/execute-sourcing-scan.test.ts src/inngest/respond-sourcing-chat.test.ts`                                                                                                                                                                                                                                                                            | Implementer | No                   |
| Narrow, canary       | `PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH" pnpm exec tsx --test scripts/local/sourcing-canary-scan.test.ts scripts/local/sourcing-canary-core.test.ts` (the canary composes `runSourcingScanPage`; proves nothing broke in its in-memory ports)                                                                                                                                                                                                             | Implementer | No                   |
| Repository           | `PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH" pnpm check` at each commit                                                                                                                                                                                                                                                                                                                                                                                       | Implementer | No                   |
| Docs                 | `PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH" pnpm exec prettier --check AGENTS.md README.md docs` and `git diff --check`                                                                                                                                                                                                                                                                                                                                      | Implementer | No                   |
| Workflow integration | `PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH" pnpm local:setup && PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH" pnpm test:integration` -- `exerciseChecklist` and `exerciseCompanyFacts` drive the real scan worker and the real `app.company_facts` doors with a fake provider                                                                                                                                                                           | Implementer | **Yes**              |
| Remote               | `CI` and `Database` on the pull request head                                                                                                                                                                                                                                                                                                                                                                                                                         | Owner       | No                   |

Gates that do **not** apply, and why:

- `pnpm check:database:core`: no migration, pgTAP, grant, function or Prisma
  change. The only database-backed proof the change needs is the workflow
  integration check above, which exercises the unchanged doors with the
  narrowed id list.
- `pnpm test:e2e`: no web, copy or UI change; the browser lane's checklist
  fixtures hand the evaluator an in-memory facts map and never plan a fetch.
- The canary, the eval recorder, the live attribute spec, any provider call,
  any hosted command: not run.

`pnpm test:integration` refuses a database with an active Member, so run
`pnpm local:setup` immediately before it, as the table shows. The local stack
is owned by this checkout; stop only processes this task started.

## 7. Migration, schema floor, prompt, adapters

None. Verified:

- No SQL decides the fetch set (`reserve_company_fact_fetches` takes the id
  list it is given, at most 25 per call, `sourcing-company-facts.ts:1631-1635`).
- Checklist evidence stays schema v5: no evidence key is added, removed or
  given a new meaning (`sourcing-checklist-evaluator.ts:726-737`).
- `SourcingChatTurnEstimate.companyFacts` keeps its four counters; `needed`
  now counts the narrowed ids, a value the stored JSON already carries as a
  number. No contract or `estimate_json` change, and the chat bubble's partial
  coverage note (`sourcing-chat.tsx:344`) reads the same fields.
- Prompt v19 teaches the model what a quantifier means, not what is fetched;
  no prompt row, `schema_version` or JSON-schema change, so no migration and
  no schema-floor move. `scripts/database/sourcing-chat-prompt-schema-drift.test.ts`
  is untouched.
- `apps/workflows/src/lib/sourcing-company-facts.ts` and the two Crust
  adapters receive id lists exactly as before.
- Earlier cached snapshots: a company cached by a wider fetch stays cached and
  unread; nothing is deleted or aged. The PRO-311 one-time ageing is not
  repeated.

## 8. Documentation

In place (current-behaviour sentences), then one new `AGENTS.md` paragraph.

**`AGENTS.md`**:

| Line (at `69937005f`) | Edit                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2349-2354             | After "with an `employer_growth` ranking, rows not Hidden without facts also get snapshots." add: "Within those rows, since PRO-324, snapshots are bought only for the employers the spec's `employer_definition` quantifiers read -- a `current` requirement buys current employers, `past` past ones, `any` and an `employer_growth` preference every employer (`collectSnapshotCompanyIds`, same file)."                                                            |
| 3079-3081             | "Company snapshots are fetched for every employer in a kept person's history even when the requirement reads only the current employer, which is where most of each scan's credits went." becomes "Company snapshots were fetched for every employer in a kept person's history even when the requirement read only the current employer, which is where most of each scan's credits went; PRO-324 (below) narrowed the fetch to the employers the requirement reads." |
| 3101-3104             | "and fetching snapshots only for the employers a requirement reads is a recorded follow-up." becomes "and fetching snapshots only for the employers a requirement reads was a recorded follow-up, done by PRO-324 (below)."                                                                                                                                                                                                                                            |

New paragraph after the M7 paragraph (ends "No hosted environment has run v19.
Rollback is a forward migration (Operations runbook).", `:3148-3149`) and
before "Verify this boundary…" (`:3151`):

> A checklist scan buys a company snapshot only for the employers the spec can
> read (PRO-324, follow-up M2 F4; no migration). `employerStintsForQuantifier`
> in `packages/application/src/sourcing-profile-facts.ts` is the one reading
> of a quantifier -- `current` is every stint `buildEmployerStints` marks
> current (an entry in `currentEmployment` or with no end date, so concurrent
> current roles are all current and a rehire is one current stint), `past`
> every other stint, `any` all of them -- and the checklist evaluator, the
> history planner and the new `collectSnapshotCompanyIds`
> (`sourcing-company-facts-selection.ts`) all take a stint's scope from it, so
> what is fetched and what is read cannot disagree. For each deciding row the
> collector takes the stints every `employer_definition` leaf's quantifier
> reads (the union across the spec, through `and`/`or`/`not` groups), and with
> an `employer_growth` preference every stint of every snapshot row, because
> that signal reads every employer; it is stint-based, so an employer with no
> dated entry, which no reader can look up, is never bought. The scan page and
> `estimate_checklist` both use it; `collectEmployerCompanyIds` remains the
> key set for cache-only reads (the rescore, the canary's judgement staging).
> History planning already scoped by quantifier and is unchanged. For the same
> profiles and facts every band, status, closeness, evidence figure and "Not
> known" is unchanged, which a test proves by evaluating over the full and the
> narrowed map. On the 2026-10-04 staging run (958 people, 2,300 snapshots for
> one `current` requirement) about two thirds of the snapshots were for
> employers nothing read; `any` and `employer_growth` save nothing. No hosted
> run has exercised it.

**`README.md`**: after `:1503` ("a spec with neither makes no company-facts
call.") add "A snapshot is bought only for the employers the requirement's
quantifier reads (PRO-324): `current` buys current employers, `past` past
ones, `any` and an `employer_growth` preference every employer." After `:1668`
("...costs nothing)," sentence ends "...people search.") add "and only the
employers those rows' definition quantifiers read (PRO-324)."

**`docs/INNGEST_AND_INTEGRATION_CONTRACTS.md:718-719`**: "Phase 1 fetches a
cheap `/company/search`-by-id snapshot for every distinct employer on the page
(skipping any already fresh within 30 days)" becomes "Phase 1 fetches a cheap
`/company/search`-by-id snapshot for every distinct employer the spec's
`employer_definition` quantifiers or `employer_growth` preference can read on
the rows that still need facts (`collectSnapshotCompanyIds`, PRO-324; skipping
any already fresh within 30 days)".

**`docs/plans/company-funding-milestones/plan.md`**:

- header: Tracking adds "and [PRO-324](https://linear.app/provena-os/issue/PRO-324)
  (follow-up M2 F4)"; `Status` stays `Done` (the follow-up has this plan);
- delivery table: add `F4 | Snapshots only for the employers a requirement reads | fix/pro-324-company-snapshot-overfetch | main | M5 | <status> | <PR>`;
- a short "### F4 — Snapshots only for the employers a requirement reads"
  slice section after M5's (`:328-340`), pointing at this file, with the
  rollback line of section 9;
- follow-ups: the M2 F4 row (`:381`) gains "**Done** in PRO-324 ([plan](pro-324-company-snapshot-overfetch.md))."
  at its end; add the two follow-ups of section 9;
- progress log and validation table: one row each when implemented and when
  validated.

No edit: `docs/PRD.md:134` (states the cap, not the fetch set),
`docs/OPERATIONS_RUNBOOKS.md:936` (a dated record of canary attempt 3),
`docs/plans/smart-sourcing-search.md`, `docs/adr/0010-checklist-sourcing-engine.md`,
`apps/web/messages/en.json`, `docs/SUPABASE_IMPLEMENTATION.md`.

## 9. Expected savings, risks, follow-ups and rollback

### 9.1 Expected savings (arithmetic, not a measurement)

What changes is the snapshot count; history was already scoped (section 1)
and is unchanged in count. Snapshots are 0.03 credits each
(`snapshotWorstCaseMilliPerCompany`, `sourcing-company-facts.ts:1458`).

Staging run of 2026-10-04 (role `c56b7eb0…`, run #2, one `current`
requirement, 958 scanned, 7 matches, 531 near misses, `pool_exhausted`, 196.8
credits: 28.7 people search, 168.1 company facts, about 2,300 snapshots and
about 30 histories):

- With one definition requirement and nothing else, every scanned row is
  deciding (one unresolved requirement bands Near-miss, not Hidden), so 2,300
  snapshots over 958 rows is about 2.4 distinct employers bought per person
  after cross-page de-duplication and cache hits.
- Under `current`, a person has one current employer in the ordinary case and
  two or more only for concurrent roles; call it 1.1. The same de-duplication
  applies, so about 1,050 snapshots at most, and fewer where current employers
  repeat across people (common for a title pool): roughly 700 to 1,050.
- Snapshot spend: 2,300 × 0.03 = 69 credits today; 21 to 32 after. Saving
  about 37 to 48 credits, 19 to 24 % of the run's 196.8, 55 to 70 % of its
  snapshot spend.
- Per page: pages 6 to 10 were snapshot-only at 4 to 10 credits a page; they
  become 1.5 to 3.5. Pages 1 to 5 (18 to 34 credits) were mostly history and
  keep most of that.
- The recorded split does not add up: 69 (snapshots) + 60 (30 histories at 2)
  is 129, against 168.1 recorded. Some history calls report more than 2
  credits, or a per-call figure covered more than the planned ids; this plan
  does not resolve it. The estimate above uses the snapshot count only, which
  is the part this slice changes.

Local live check of the same day (600 people, 2,197 companies looked up, 82 of
100 credits on company facts, 18 on people search): 2,197 × 0.03 ≈ 66 credits
of snapshots; under `current` about 660 companies ≈ 20 credits, saving about
46 of the 100-credit cap. That run stopped on `credit_cap` after 6 pages at
about 14 credits a page of company facts; at about 6 a page it would have
reached about 11 pages under 100 credits and about 27 under 250. The staging
run reached `pool_exhausted` and stays at 10 pages; its saving is in credits,
not reach.

What saves nothing: `any` quantifiers, `employer_growth` rankings, and the
history phase (follow-up M2 F2 orders history by how decisive it is).

### 9.2 Risks

| Risk                                                                                                                   | Mitigation                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A reader of company facts that the scope misses, banding a real match unverified                                       | Section 2.1 lists every reader at `69937005f`; all are stint-based and covered. The equivalence test (acceptance 4) evaluates full and narrowed maps side by side; the scan and estimate tests pin the ids. |
| The evaluator or planner later re-derives "current" inline and drifts from the collector                               | All three call `employerStintsForQuantifier` (D1); its doc comment names the rule. A future quantifier value fails typing in all three.                                                                     |
| A `current` stint with no dated entry is no longer fetched but a future reader keys by entry rather than stint         | Documented in the AGENTS.md paragraph and the collector's comment; such a reader would have to add itself to section 2.1's list and to the collector.                                                       |
| The estimate's `needed` count shrinks, so the chat bubble's partial-coverage note changes meaning for a `current` spec | It now says what the scan would fetch, which is what the estimate prices; no copy change.                                                                                                                   |
| Snapshot spend falls, so pages 1 to 3 may buy more history within the 25-per-page limit than they did                  | Bounded exactly as before by the budget, the reserve and both limits (section 3.5); history is 2 credits each and was already in scope. Follow-up M2 F2 remains.                                            |
| The integration testkit's cache proof depends on Stripe being fetched                                                  | Its quantifier is `any`, so Stripe stays in scope (D8). Reworded comment only.                                                                                                                              |

### 9.3 Follow-ups to record in `plan.md`

| Source | Follow-up                                                                                                                                                                                                       |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F4     | Run one live `current`-quantifier scan at the 250-credit cap and record the snapshot count, the credit split and the pages reached against the 2026-10-04 figures (needs the owner's go-ahead).                 |
| F4     | The 2026-10-04 staging split (69 + 60 ≠ 168.1 credits) suggests history calls cost more than the planned 2 credits each or report more; read the per-call `x-credits-used` figures from the pages before M2 F2. |

### 9.4 Rollback

Revert commit 1 (TypeScript and tests) and commit 2 (docs). No migration, no
stored data to repair: a run that ran under the narrowed fetch has every band
and evidence it would have had under the wide one, and cached snapshots are
additive.

## 10. Decisions

Each is taken as recommended; none is open.

| ID  | Decision                                                | Options                                                                                                                                                                                                                                                                                                    | Taken and why                                                                                                                                                                                                                                                                                                                            |
| --- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Where the quantifier scope lives                        | (a) **Recommended:** `employerStintsForQuantifier` in `sourcing-profile-facts.ts`, called by the evaluator, the planner and the collector. (b) Keep the two inline ternaries and add a third in the collector.                                                                                             | (a). The ticket's rule: one function, so fetch and read cannot disagree. `sourcing-profile-facts.ts` already exists to stop the scorer and the evaluator drifting on the same facts.                                                                                                                                                     |
| D2  | Where the collector lives and its shape                 | (a) **Recommended:** a new `collectSnapshotCompanyIds(spec, selection, asOfDateUtc)` in `sourcing-company-facts-selection.ts`; `selectRowsNeedingCompanyFacts` unchanged. (b) Add a `snapshotCompanyIds` field to the selection result and drop `snapshotRows`. (c) Put it in `sourcing-company-facts.ts`. | (a). The selection module already imports the evaluator and the predicate walker; (c) would create an import cycle (`sourcing-company-facts.ts` ← evaluator). (b) churns every existing selection assertion for no behaviour gain, and `snapshotRows` is still the growth-row set the collector reads.                                   |
| D3  | Per-row unresolved-requirement scope or spec-wide union | (a) **Recommended:** the union of every `employer_definition` leaf's quantifier across the spec, applied to each deciding row. (b) Per row, only the requirements not already `pass` without facts.                                                                                                        | (a). A group evaluates every operand before combining and an `or` takes the first operand at closeness 1 for its evidence, so (b) could change a Why chip's figure on a passed requirement. (a) is byte-identical on evidence and simpler; the extra fetch under (a) arises only for specs mixing a passed `or` with another definition. |
| D4  | `collectEmployerCompanyIds`                             | (a) **Recommended:** keep for cache reads (rescore, canary) with a reworded comment. (b) Delete and narrow the rescore and canary too. (c) Rewrite it to take a scope.                                                                                                                                     | (a). Those reads cost nothing and a wider cache read is harmless; (b) and (c) add code paths to a cost-free read and widen the diff.                                                                                                                                                                                                     |
| D5  | History planning                                        | (a) **Recommended:** switch its scope ternary to the shared function; nothing else. (b) Also skip predicates on requirements the row already passes.                                                                                                                                                       | (a). History is already quantifier-scoped and snapshot-bounded; (b) is M2 F2's territory and changes which history is bought.                                                                                                                                                                                                            |
| D6  | The estimate's ordering and counts                      | (a) **Recommended:** hand `frequencyOrderedEmployerIds` the narrowed set; `needed` counts it. (b) Re-count frequency by scoped stints.                                                                                                                                                                     | (a). The frequency only orders the candidate ids; re-counting changes nothing a credit is spent on.                                                                                                                                                                                                                                      |
| D7  | Rescore, canary, legacy path                            | (a) **Recommended:** unchanged. (b) Narrow the rescore's cache read.                                                                                                                                                                                                                                       | (a). Zero provider cost; the evaluator reads the same subset of whatever map it is given.                                                                                                                                                                                                                                                |
| D8  | The integration testkit's company-facts scenario        | (a) **Recommended:** keep quantifier `any`; reword the comment that explains Stripe. (b) Switch it to `current` to prove the narrowing through the real doors.                                                                                                                                             | (a). The scenario exists to prove the cache and the real doors; the ids are proven at the unit level with the same `runSourcingScanPage`. (b) would leave Stripe as dead fixture data and weaken the cache proof.                                                                                                                        |
| D9  | Package export                                          | (a) **Recommended:** no new export from `packages/application/src/index.ts`. (b) Export the collector and the scope function.                                                                                                                                                                              | (a). Every caller is inside the package; the canary composes `runSourcingScanPage`. Export when a caller outside needs one.                                                                                                                                                                                                              |
| D10 | Gates                                                   | (a) **Recommended:** narrow vitest, `pnpm check`, `pnpm local:setup` then `pnpm test:integration`; no `check:database:core`, no e2e. (b) Also run `check:database:core`.                                                                                                                                   | (a). No SQL, pgTAP, UI or copy change; the worker path that changed is exercised by the integration check. (b) resets the stack for no additional evidence.                                                                                                                                                                              |
| D11 | Docs shape                                              | (a) **Recommended:** fix current-behaviour sentences in place, turn the two `AGENTS.md` records into history with a pointer, add one PRO-324 paragraph, one README sentence per place, the INNGEST sentence, and the plan.md rows. (b) Append only.                                                        | (a). M5's convention; (b) leaves a sentence saying every employer is fetched beside one saying it is not.                                                                                                                                                                                                                                |
| D12 | Commit split                                            | (a) **Recommended:** two commits, code+tests then docs. (b) One.                                                                                                                                                                                                                                           | (a). Matches M5; the docs commit is reviewable on its own.                                                                                                                                                                                                                                                                               |

## 11. Commit plan

Messages follow `.github/COMMIT_MESSAGE_TEMPLATE.md`. Stage explicit paths.
`pnpm check` is green after each. The owner's merge policy applies: no
GitHub auto-merge; merge on green after the owner's go-ahead.

1. `fix(sourcing): buy company snapshots only for the employers a requirement reads`

   Body: a checklist scan page and the chat estimate fetched a snapshot for
   every employer on every deciding row, though a `current` or `past`
   quantifier reads one side of the history; the evaluator, the history
   planner and the new snapshot collector now take a stint's scope from one
   function, so a `current` requirement buys current employers only, `past`
   past ones, and `any` or an `employer_growth` preference every employer.
   Bands, statuses, closeness and evidence are unchanged for the same facts.
   Files: `packages/application/src/sourcing-profile-facts.ts`,
   `sourcing-checklist-evaluator.ts`, `sourcing-company-facts.ts`,
   `sourcing-company-facts-selection.ts`, `sourcing-run-scan.ts`,
   `sourcing-chat-estimate.ts`, the six test files of section 5,
   `apps/workflows/testkit/verify-sourcing-run-integration.ts` (comment).
   Footer: `Refs: PRO-324`

2. `docs(sourcing): record the narrowed company-snapshot fetch`

   Files: `AGENTS.md`, `README.md`, `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`,
   `docs/plans/company-funding-milestones/plan.md` and this file.
   Footer: `Refs: PRO-324`

## 12. Handoff

The implementer reports: the two commit SHAs; the output of every command in
section 6 that it ran, naming `pnpm test:integration`'s result and whether
`pnpm local:setup` preceded it; any line reference that had moved; and the
ids each new scan/estimate test asserts. The pull request states: what changes
(the snapshot id set) and what does not (bands, evidence, history, SQL,
prompt, contracts); the equivalence argument of section 3.4 in two sentences;
the expected saving of section 9.1 with its caveat; that `any` and
`employer_growth` save nothing; and that no hosted run has exercised it.

## Progress log

| Date       | SHA         | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Next step                       |
| ---------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| 2026-10-05 | `69937005f` | Plan written. Every line reference read at this SHA. The planner ran no test, database command, install or provider call; Prettier was run on this file only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Implementer: section 4, step 0. |
| 2026-10-05 | `de7832b32` | Implemented (commit 1): `employerStintsForQuantifier`, `collectSnapshotCompanyIds`, the evaluator, planner, scan page and estimate switched to them, tests of section 5, testkit comment. Narrow suites green (application 9 files, 405 tests; workflows 2 files, 24 tests; canary 100 tests); `pnpm check` green; `pnpm local:setup` then `pnpm test:integration` passed (workflow runtime smoke test passed, including `exerciseChecklist` and `exerciseCompanyFacts`). New scan and estimate tests fail against the old collector and pass against the new one.                                                                                                                                                                                                                                                                                                                                                                         | Docs commit.                    |
| 2026-10-05 | docs commit | Docs of section 8 (`AGENTS.md`, `README.md`, `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`, `plan.md`) and this log. Deviations: (1) the equivalence test compares against the map a page loaded before this change (every employer of every snapshot row), not an all-companies map, because a Hidden row outside the snapshot rows never had facts; (2) a Hidden row that shares an employer no requirement of a deciding row reads can now show its definition requirement as unverified instead of pass or fail (band stays Hidden; the run-wide "N scanned so far passed" count for that requirement can read lower), pinned by a test and stated in the `AGENTS.md` paragraph; (3) the scan test fixture `fakeCompanyFacts` now answers for every id asked at 30 milli-credits each, and the estimate and scan tests add a `past` list to `rawProfile` and `profileAt`; (4) an extra scan-level case for an `employer_growth` ranking. | Owner: review and merge.        |
