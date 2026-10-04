# PRO-318 (M3): the Sourcing tab shows and edits the funding-milestone condition

| Field                    | Value                                                                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active`                                                                                                                                |
| Owner                    | Shivam Suri (implementer: one agent, own worktree)                                                                                      |
| Tracking                 | [PRO-318](https://linear.app/provena-os/issue/PRO-318), project P-PRO-16                                                                |
| Target                   | [Company funding milestones](./plan.md), slice M3                                                                                       |
| Branch                   | `feat/pro-318-m3-sourcing-tab`, cut from M1's branch tip (`feat/pro-316-m1-contracts-evidence-v5`), rebased onto M2's tip before review |
| Pull request base        | M2's pull request (`feat/pro-317-m2-milestone-evaluation`), stacked. Retarget to `main` after M2 merges                                 |
| Verified repository base | `5e73c7bdacf47c5fae60786c72d7e2083559a8fb` for every line reference. M0, M1 and M2 are planned, not landed                              |
| Last verified            | 2026-10-03                                                                                                                              |
| Review cadence           | Re-verify section 2 on M1's branch tip when this branch is cut, and section 3.6 against M2's branch tip at the rebase                   |

Inputs read: the [project plan](./plan.md), [M1's plan](./pro-316-m1-contracts-evidence-v5.md),
[M2's plan](./pro-317-m2-milestone-evaluation.md) and the plan for the UI this
extends, [T6](../people-company-attributes/pro-313-t6-sourcing-tab-ui.md).
The evidence rendering follows M2's evidence contract (its section 1.1, rows
E1 to E6 and the six guarantees) and its decisions R1 to R20. Section 3.6
records how each of this plan's assumptions was settled against it.

## 1. Outcome

The Checklist card states a definition's "raised a round within the last N
months" condition in plain English, the definition edit form sets and clears
it, and the results Why chip shows the round and its date.

### Acceptance criteria

1. A definition whose predicate sets `raisedWithinMonths` reads, on the card,
   "raised Series C in the last 12 months", "raised a round in the last 12
   months" or "went public in the last 18 months" (section 3.2), followed by
   one line saying how the condition is read (M-D2, M-D3, and that
   "measured" does not apply to it).
2. The edit form has a labelled "Raised within (months)" field, 1 to 120,
   empty for no condition. Saving goes through
   `saveSourcingChecklistTuningAction`, appends one `human_edit` version and,
   when the Role's newest completed run is a checklist lineage, requests the
   zero-cost rescore. Clearing the field stores `null` and the definition
   reads as a held stage again.
3. The Server Action refuses `0`, `121`, a non-integer, a missing key and a
   repeated key as `invalid-request` before any database handle is opened, and
   builds the predicate itself from parsed strings.
4. A Why chip shows "Raised Series C · Mar 2026", "Raised Mar 2026", "Went
   public · Mar 2026", "Last raised Series B · Jun 2023" or "Last raised Jun
   2023" from evidence v5 alone (section 3.4). Status stays a word. The month
   and year are the evidence date's, in UTC. Nothing is computed from the
   clock.
5. Evidence that does not carry `companyRoundOn` renders exactly as it does
   today.
6. Keyboard operable, labelled, no horizontal overflow at 375 px, axe clean in
   light and dark.
7. No migration, no schema-floor move, no prompt row, no contract change, no
   provider call.

### Brief statements that were wrong or incomplete, and how each is settled

| Brief or plan                                                                                   | Finding at `5e73c7bda`                                                                                                                                                                                                                                                                                                          | Settled as                                                                                                          |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| "browser cases that run the real evaluator for pass / near / fail / not known" (also `plan.md`) | A requirement with status `fail` always bands the row Hidden (`computeBand`, `packages/application/src/sourcing-checklist-evaluator.ts:655-674`), and a Hidden row never reaches the results reader. A "Not met" chip, and so "Last raised …", cannot appear in the browser.                                                    | The browser fail case asserts the person is Hidden. The "Last raised" captions are proven in component tests (D21). |
| "the generated `en.d.json.ts` (find how it is regenerated)"                                     | The file is git-ignored (`.gitignore:30`). `next typegen` writes it (`apps/web/next.config.ts:29`, `createMessagesDeclaration`); `pnpm --filter @provena/web typecheck` runs `next typegen` first (`apps/web/package.json:10`), as do `next dev` and `next build`. T5's plan said to commit it; nothing is committed.           | Run the web typecheck after editing `en.json`. No file to stage.                                                    |
| `plan.md`: "`apps/web/e2e/sourcing-checklist.spec.ts` in CI"                                    | The blocking browser smoke selects six named cases and none from this spec (`scripts/ci-browser-smoke.sh:21-27`). The spec runs only in the nightly or manual matrix.                                                                                                                                                           | The orchestrator's local run is the proof for the pull request (section 6).                                         |
| Chip list: "Raised Series C · Mar 2026", "Last raised …", "Went public · Mar 2026"              | Two shapes M2 writes have no text in the ticket: a wanted round with no stage (untyped or post-IPO equity) that passes, and an IPO as the newest round on a failing requirement. M2's contract sketches the first as "Raised · Mar 2026". M2 never writes a round beside a headcount figure (R13), so that shape needs no text. | D10, D11 and section 3.4.                                                                                           |
| "the Checklist card squeezes the requirement list on desktop"                                   | From the code: the card is `overflow-hidden` (`components/ui/card.tsx:15`) in a fixed `lg:h-144` row (`sourcing-screen.tsx:47`); only the first form scrolls (`sourcing-checklist.tsx:1439`); the Definitions section does not (`:1536`). An open edit form is therefore clipped on desktop, not only squeezed.                 | Out of scope (D19). M3 adds about 110 px to the open form and one caption line to a collapsed milestone definition. |
| (not in the brief) a browser rescore of a definition requirement                                | `settleSourcingRescore` evaluates with no company facts (`apps/web/e2e/sourcing-fixture.ts:1628-1635`) and the browser lane has no cached facts, so "an edit re-checks scanned people" cannot be shown for a definition edit with the fixture as it is.                                                                         | One optional parameter on the fixture helper (D29, section 5.6).                                                    |
| M1's plan, sections 5.2 and 5.4                                                                 | M1 adds three tests that pin "the form does not post the key and an edit keeps a stored value". M3 makes the field editable, so all three invert. M1's `AGENTS.md` and `README.md` sentences "no form sets it" and "a definition edit keeps a stored value" become false.                                                       | Section 5 rewrites the three tests; section 7 edits the two sentences.                                              |

## 2. Current state (verified at `5e73c7bda`; M1 shifts some lines)

Paths under `apps/web/src/features/roles/` unless a package is named.

### 2.1 Checklist card (`components/sourcing/sourcing-checklist.tsx`, 1,643 lines)

| #   | Finding                                                                                                                                                                                                                                                                                                             | Lines                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| F1  | `describeDefinitionPredicate(t, format, predicate)` joins parts with " · ": not acquired, not public, founded after, raised, stage (`{stages} stage`, a disjunction list in contract order), headcount, then growth. With a growth floor of 0 beside a stage or headcount the tail is `measuredOnly` ("measured …") | `:984-1058`                                                      |
| F2  | `DefinitionRow` holds the ticked stages in state and posts one hidden `fundingStages` field joined in contract order, because `exactFormData` admits each key once                                                                                                                                                  | `:1081-1083`, `:1341-1345`                                       |
| F3  | The collapsed row renders the name, the predicate sentence and "Used by N requirements"                                                                                                                                                                                                                             | `:1113-1147`                                                     |
| F4  | The form is a native `<form action={formAction} onSubmit={checkHeadcountRange}>` with no `noValidate`. Numeric fields are `<Input type="number">` with native bounds: growth `min={0} max={500}` (`:1219-1228`), headcount `min={1} step={1}` and an "Any size" placeholder (`:1273-1307`)                          | `:1168-1174`                                                     |
| F5  | The only custom client error is the cross-field headcount range (`FieldError`, `aria-invalid`, `aria-describedby`)                                                                                                                                                                                                  | `:1150-1167`, `:1310-1314`                                       |
| F6  | The Funding stage group is a `FieldSet` with a legend, a hint and a `grid grid-cols-2 gap-2 sm:grid-cols-3` of twelve checkboxes                                                                                                                                                                                    | `:1316-1346`                                                     |
| F7  | The Measured `Select` passes no `items`, so `SelectValue` shows the raw value (`while_there`). Its hint is linked with `aria-describedby`                                                                                                                                                                           | `:1245-1268`                                                     |
| F8  | `NumberField` (Base UI 1.7) is used for allowance steppers only: a 56 px wide input between minus and plus buttons, driven by state and posted through a hand-built `FormData`                                                                                                                                      | `:644-678`; `components/ui/number-field.tsx`                     |
| F9  | A date is formatted with `format.dateTime(date, "monthYear")`; `monthYear` is a registered format and the app's time zone is `UTC`                                                                                                                                                                                  | `:142-156`; `src/i18n/formats.ts:32-37`; `src/i18n/config.ts:11` |

### 2.2 Server Action and application

| #   | Finding                                                                                                                                                                                                                                                                              | Lines                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| F10 | `exactFormData` refuses a key outside the expected set, a missing key and a repeated key                                                                                                                                                                                             | `sourcing-actions.ts:171-188`                              |
| F11 | `tuningDefinitionSchema` is strict: sixteen keys, each a string pattern; `headcountFieldSchema` is `""` or `^[1-9][0-9]{0,6}$`; `fundingStagesFieldSchema` at `:365`. The maxima are local constants (`:285-287`), not imports                                                       | `sourcing-actions.ts:354-405`                              |
| F12 | `tuningDefinitionKeys` lists the sixteen keys                                                                                                                                                                                                                                        | `sourcing-actions.ts:406-423`                              |
| F13 | The action builds the predicate field by field from the parsed strings and passes it as a `definition` edit                                                                                                                                                                          | `sourcing-actions.ts:491-517`                              |
| F14 | `SourcingChecklistDefinitionEditablePredicate` is the whole predicate today. M1 narrows it to `Omit<…, "raisedWithinMonths">` (its section 3.6) and says M3 removes the `Omit`                                                                                                       | `packages/application/src/sourcing-workspace.ts:1390-1395` |
| F15 | `replaceSourcingChecklistDefinition` merges `{ ...definition.predicate, ...next.predicate }`; `saveSourcingChecklistTuning` re-reads the workspace, applies the edit, re-derives safe narrowing, re-parses the spec, appends the version and requests the rescore in one transaction | `sourcing-workspace.ts:1405-1437`, `:1658`                 |
| F16 | `describeChecklistDefinition` is the stored audit text. M2 owns its change                                                                                                                                                                                                           | `sourcing-workspace.ts:1138-1166`                          |
| F17 | The view carries the predicate whole; nothing enumerates its keys                                                                                                                                                                                                                    | `sourcing-view-model.ts:150-155`, `:170-178`               |

### 2.3 Results (`components/sourcing/sourcing-results.tsx`, 1,323 lines)

| #   | Finding                                                                                                                                                                                                  | Lines            |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| F18 | `whyDetails(t, evidence, currentYear)` reads evidence keys only. A non-null `companyStage` renders with the `stageMeasured` label (`stageMeasuredKey`, `:187-190`), or bare when `stageMeasured` is null | `:210-269`       |
| F19 | `WhyChips` is a component (it may call a hook). The badge is `{label} · {status}`; `details.join(" · ")` is a caption under it. It receives `t` only and the file does not import `useFormatter`         | `:277-352`, `:8` |
| F20 | The status word comes from `whyStatusKey`: Met, Near, Not met, Not known, Scoring…                                                                                                                       | `:169-175`       |
| F21 | A milestone outcome has `stageMeasured` null (ticket contract). On today's code its `companyStage` would print as a bare "Series C", which would read as a held stage                                    | `:217-222`       |

### 2.4 Copy and tests

- `apps/web/messages/en.json`: `checklist.definitions.fields.*` (`:902-918`),
  `.predicate.*` (`:937-948`), `.stages.*` (`:923-936`), `results.why.*`
  (`:1184-1217`). `catalog-usage.test.ts` fails on a key no source file
  renders; a dynamic key resolves only inside the file that calls
  `useTranslations`.
- `src/test/render-with-intl.tsx` renders with the app's formats, time zone
  `UTC`, and an `onError` that throws, so a formatting error fails the test.
- `sourcing-checklist.test.tsx`: the `renderDefinition(overrides)` helper and
  the "definition stage, headcount and predicate text (PRO-313)" block
  (`:1115-1347`). `sourcing-results.test.tsx`: the `renderChip(detail, status)`
  helper and its block (`:657-851`). `sourcing-actions.test.ts`:
  `tuningDefinitionForm(overrides)` (`:1732-1757`) and the refusal table
  (`:1790-1809`). `packages/application/test/sourcing-workspace.test.ts`:
  "PRO-308 stored audit text and the definition-edit merge" (`:1700`).
- `apps/web/e2e/sourcing-checklist.spec.ts` (2,395 lines): the T6 blocks are
  `:1954-2395`; helpers `monthsAgo` (`:93-101`), `companyFacts` (`:1559-1581`,
  which fixes `ipoOn: null`), `attributeRow` (`:1616-1630`), `seedAndApprove`
  (`:1925-1942`). `apps/web/e2e/sourcing-fixture.ts`:
  `settleQueuedSourcingRun(roleId, rows, companyFacts?)` (`:1099`) runs the
  real evaluator with today's UTC date as the as-of date (`:1060`) and the
  in-memory company facts it is given (`:1064-1065`).
  `settleSourcingRescore(roleId)` (`:1557`) runs the real rescore doors but
  calls `evaluateSourcingChecklist(spec, rows, { asOfDateUtc })` with **no**
  company facts (`:1628-1635`), and nothing in the browser lane fills
  `app.company_facts`. A rescore of an `employer_definition` requirement
  therefore reads every employer as "Not known" there. No existing case
  rescored a definition requirement, so this never showed.

### 2.5 What M1 leaves on the branch M3 is cut from

- The predicate has a tenth key, `raisedWithinMonths` (1 to 120, nullable,
  default null). Evidence is v5 with `companyRoundOn` (an ISO day or null),
  always null.
- `SourcingChecklistDefinitionEditablePredicate` omits the key; the action and
  the form are unchanged, so an edit keeps a stored value.
- `categoricalOutcome` treats a non-null value as undecided: the requirement
  is "Not known" and no history is planned. M2 replaces this.
- Test fixtures already carry the key: `renderDefinition`'s `Predicate` type
  and literal, the evidence builders in `sourcing-results.test.tsx`
  (`companyRoundOn: null`, `schemaVersion: 5`), and the predicate literals in
  `sourcing-actions.test.ts` and `sourcing-view-model.test.ts`.

## 3. Design

### 3.1 The form field

Placed inside the Funding stage `FieldSet`, after the checkbox grid and before
the hidden `fundingStages` input (D3), because it qualifies the stage
condition:

```tsx
<div className="flex flex-col gap-1.5">
  <Label htmlFor={`${definition.id}-raised-within`}>
    {t("checklist.definitions.fields.raisedWithinMonths")}
  </Label>
  <Input
    aria-describedby={`${definition.id}-raised-within-hint`}
    defaultValue={predicate.raisedWithinMonths ?? ""}
    id={`${definition.id}-raised-within`}
    inputMode="numeric"
    max={maximumRaisedWithinMonths}
    min={1}
    name="raisedWithinMonths"
    placeholder={t(
      "checklist.definitions.fields.raisedWithinMonthsPlaceholder",
    )}
    step={1}
    type="number"
  />
  <FieldDescription id={`${definition.id}-raised-within-hint`}>
    {t("checklist.definitions.fields.raisedWithinMonthsHint")}
  </FieldDescription>
</div>
```

with `const maximumRaisedWithinMonths = 120;` beside `maximumAllowanceYears`
(`:66`) and a comment that it mirrors the contract's bound.

| Aspect                   | Design                                                                                                                                                                                                                                 |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Control                  | A plain `Input type="number"`, the same control as the headcount fields beside it (D1). Uncontrolled: the form is unmounted when closed, so reopening reads the saved value                                                            |
| Label, placeholder, hint | "Raised within (months)"; "Any time"; the hint in section 3.5. The hint is linked with `aria-describedby`                                                                                                                              |
| Bounds                   | Whole months, 1 to 120                                                                                                                                                                                                                 |
| Empty                    | Posts `""`, which the action maps to `null`: no window, so the stage condition is the held-stage reading again                                                                                                                         |
| How it posts             | One named native input in the existing form; the value is the decimal string the browser holds                                                                                                                                         |
| Client validation        | Native constraint validation from `min`, `max` and `step`, as for growth and headcount (F4). The browser blocks the submit and shows its own message; the hint states the range in catalog copy. No new state and no custom error (D2) |
| Server refusal           | `invalid-request`, shown by the form's existing alert as "That request could not be understood." Reached only by a hand-built request                                                                                                  |
| With the stage boxes     | Independent. Ticked stages and a window: a round at one of those stages. No stage and a window: any round. IPO alone and a window: the IPO date. No cross-field check is added (D25): the contract accepts every combination           |
| With the Measured select | Independent. The Measured hint keeps its text; the new hint states the exception (D8)                                                                                                                                                  |
| Keyboard                 | In tab order after the last stage checkbox; arrow keys step by 1; Enter submits the form                                                                                                                                               |
| Phone and dark           | The block is one column at every width, inside a card that is already one column at 375 px. Only `Label`, `Input` and `FieldDescription` are used, so every colour is a semantic token                                                 |

### 3.2 The predicate sentence (`describeDefinitionPredicate`)

`window` is `predicate.raisedWithinMonths`. `roundStages` is the ticked stages
without `ipo`, in contract order, as a disjunction list. Months are always
shown as months (D4).

When `window` is null the function returns exactly what it returns today.
When it is set, the stage part is replaced by one of:

| Ticked stages         | Stage part                                             | Key                                  |
| --------------------- | ------------------------------------------------------ | ------------------------------------ |
| None                  | "raised a round in the last 12 months"                 | `predicate.raisedAnyWithin`          |
| Series C              | "raised Series C in the last 12 months"                | `predicate.raisedWithin`             |
| Series C, Series D    | "raised Series C or Series D in the last 12 months"    | `predicate.raisedWithin`             |
| IPO only              | "went public in the last 18 months"                    | `predicate.wentPublicWithin`         |
| Series C and IPO (D5) | "raised Series C or went public in the last 12 months" | `predicate.raisedOrWentPublicWithin` |

and the tail follows this rule (D6), because "measured" no longer describes
the stage:

| Headcount bound | Growth floor | Tail                                                                |
| --------------- | ------------ | ------------------------------------------------------------------- |
| None            | 0            | No tail                                                             |
| Set             | 0            | "size measured while there" (`predicate.sizeMeasuredOnly`)          |
| Any             | Above 0      | "headcount growth >= 20%/yr, measured while there" (unchanged text) |

Full sentences, as the tests assert them:

| Predicate                                                 | Sentence                                                                                             |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Series C, 12                                              | "raised Series C in the last 12 months"                                                              |
| No stage, 12                                              | "raised a round in the last 12 months"                                                               |
| IPO, 18                                                   | "went public in the last 18 months"                                                                  |
| Series C, 1                                               | "raised Series C in the last month"                                                                  |
| Series C, 12, 50 to 200 people                            | "raised Series C in the last 12 months · 50–200 people · size measured while there"                  |
| Series C, 12, growth 20                                   | "raised Series C in the last 12 months · headcount growth >= 20%/yr, measured while there"           |
| Series C, 12, 50 to 200 people, growth 20, measured today | "raised Series C in the last 12 months · 50–200 people · headcount growth >= 20%/yr, measured today" |
| Not acquired, raised $20M, Series C, 24                   | "not acquired · raised >= $20M · raised Series C in the last 24 months"                              |

Sketch:

```ts
const window = predicate.raisedWithinMonths;
const namesIpo = stages.includes("ipo");
const roundStages = stages.filter((stage) => stage !== "ipo");
if (window !== null) {
  const list = format.list(
    roundStages.map((stage) => t(`checklist.definitions.stages.${stage}`)),
    { type: "disjunction" },
  );
  parts.push(
    roundStages.length === 0
      ? namesIpo
        ? t("checklist.definitions.predicate.wentPublicWithin", {
            months: window,
          })
        : t("checklist.definitions.predicate.raisedAnyWithin", {
            months: window,
          })
      : namesIpo
        ? t("checklist.definitions.predicate.raisedOrWentPublicWithin", {
            months: window,
            stages: list,
          })
        : t("checklist.definitions.predicate.raisedWithin", {
            months: window,
            stages: list,
          }),
  );
} else if (stages.length > 0) {
  /* today's stage part */
}
/* headcount part: unchanged */
const hasHeadcount = minHeadcount !== null || maxHeadcount !== null;
if (predicate.minHeadcountGrowthPctPerYear > 0) {
  /* today's growth part */
} else if (window !== null) {
  if (hasHeadcount)
    parts.push(
      t("checklist.definitions.predicate.sizeMeasuredOnly", { measured }),
    );
} else if (stages.length > 0 || hasHeadcount) {
  /* today's measuredOnly part */
} else {
  /* today's growth >= 0 part */
}
```

Update the function's doc comment to name the milestone part.

**The card sentence and the stored audit text.** M2 (R19) rewrites
`describeChecklistDefinition`. The two say the same condition and neither
calls it a held stage or attaches "measured" to it:

| Predicate            | Card sentence (M3)                                     | Stored audit text (M2)                                    |
| -------------------- | ------------------------------------------------------ | --------------------------------------------------------- |
| Series C, 12         | "raised Series C in the last 12 months"                | `raised a round at (series_c) in the last 12 months`      |
| No stage, 12         | "raised a round in the last 12 months"                 | `raised an equity round in the last 12 months`            |
| IPO, 18              | "went public in the last 18 months"                    | `raised a round at (ipo) in the last 18 months`           |
| Series C and IPO, 12 | "raised Series C or went public in the last 12 months" | `raised a round at (series_c, ipo) in the last 12 months` |
| No window, Series C  | "Series C stage" (unchanged)                           | `funding stage in (series_c)` (unchanged)                 |

- "went public" is accurate for the `ipo` stage: M2 reads the IPO date as the
  round of stage `ipo`, and a post-IPO round is never the IPO (R5, R6).
- The card's "a round" with no stage is the owner's wording; M2 counts equity
  rounds only (untyped ones included; debt, grants, convertible notes and
  secondary sales do not count). The note and the field hint say so, so the
  card does not promise more than the audit text.
- The audit text always ends with the growth floor and `measured`, which M2
  says governs headcount and growth only. The card drops that tail when
  nothing is measured (D6). Both are true.

**The note.** In the collapsed row, directly under the sentence and before
"Used by …", only when `window` is not null (D7):

```tsx
<p className="type-caption text-muted-foreground">
  {t("checklist.definitions.raisedWithinNote")}
</p>
```

It carries the semantics the ticket asks the card to state: calendar-based,
equity rounds only when no stage is named, M-D3 and M-D2. The "3 months" in it is M-D3's fixed grace (D28).

### 3.3 Server Action and application

`sourcing-actions.ts`:

```ts
const maximumRaisedWithinMonths = 120;

/** A "raised within" window is 1 to 120 whole months; empty means no
 * condition. The contract re-checks the range. */
const raisedWithinMonthsFieldSchema = z.union([
  z.literal(""),
  z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/u)
    .refine((value) => Number(value) <= maximumRaisedWithinMonths),
]);
```

- `tuningDefinitionSchema` gains `raisedWithinMonths: raisedWithinMonthsFieldSchema`
  (alphabetical position, after `notPublic`). It stays `.strict()`.
- `tuningDefinitionKeys` gains `"raisedWithinMonths"` (seventeen keys).
- The predicate literal gains
  `raisedWithinMonths: data.raisedWithinMonths === "" ? null : Number(data.raisedWithinMonths),`.

What is refused, and where:

| Posted                                                               | Refused by                                                      | Result                                                |
| -------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------- |
| `0`, `-3`, `121`, `1000`, `1.5`, `012`, `1e2`, `" 12"`, `abc`        | `raisedWithinMonthsFieldSchema`                                 | `invalid-request`; `createDatabase` not called        |
| The key missing, repeated, or an extra key                           | `exactFormData`                                                 | `invalid-request`; `createDatabase` not called        |
| A value the action accepted but the spec refuses (none exists today) | `sourcingSearchSpecSchema` inside `saveSourcingChecklistTuning` | `sourcing_workspace_invalid_spec` → `invalid-request` |

The server never trusts a posted predicate: the browser posts strings, the
action builds a typed predicate from them (F13), and
`saveSourcingChecklistTuning` re-reads the stored spec, merges the edit,
re-parses the whole spec and saves. Nothing in that path changes.

`packages/application/src/sourcing-workspace.ts`: remove M1's `Omit` (D16).

```ts
/** The whole predicate the definition edit form posts. Every field is
 * required, so an edit states the stage, the headcount range and the
 * raised-within window explicitly: `null` clears one, and a field the form
 * omits is a type error rather than a silent keep. */
export type SourcingChecklistDefinitionEditablePredicate =
  SourcingChecklistDefinition["predicate"];
```

The merge in `replaceSourcingChecklistDefinition` and its comment stay.
`describeChecklistDefinition` is not touched (M2's). No export changes.
`sourcing-view-model.ts` is not touched (F17, D23).

### 3.4 The Why chip (`whyDetails`, `WhyChips`)

`WhyChips` calls `useFormatter()` as its first statement, before the early
return, and passes `format` and `item.status` to
`whyDetails(t, format, evidence, status, currentYear)` (D15). Add
`useFormatter` to the `next-intl` import and
`type Format = ReturnType<typeof useFormatter>;`.

```ts
const isoDayPattern = /^\d{4}-\d{2}-\d{2}$/u;

/** PRO-318: "Mar 2026" from an evidence ISO day, in UTC like every date the
 * app formats. Null for a value that is not a calendar day, so the caption is
 * dropped rather than printed as "Invalid Date". */
function roundMonthYear(format: Format, isoDay: string): string | null {
  if (!isoDayPattern.test(isoDay)) return null;
  const date = new Date(`${isoDay}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? null
    : format.dateTime(date, "monthYear");
}
```

The stage slot (first in the fixed order) becomes: a round caption when
`companyRoundOn` is set, otherwise today's stage text. First matching row
wins:

| #   | `companyRoundOn`   | `companyStage` | `status`  | Caption                                                                  | Key                             |
| --- | ------------------ | -------------- | --------- | ------------------------------------------------------------------------ | ------------------------------- |
| 1   | null               | null           | any       | none (today)                                                             |                                 |
| 2   | null               | a stage        | any       | "Series C while there" / "today" / "Series C" by `stageMeasured` (today) | existing                        |
| 3   | not a calendar day | any            | any       | none, and no stage text (D13)                                            |                                 |
| 4   | a day              | `ipo`          | any       | "Went public · Mar 2026" (D11)                                           | `results.why.wentPublic`        |
| 5   | a day              | a stage        | `fail`    | "Last raised Series B · Jun 2023"                                        | `results.why.lastRaisedStage`   |
| 6   | a day              | null           | `fail`    | "Last raised Jun 2023"                                                   | `results.why.lastRaisedUntyped` |
| 7   | a day              | a stage        | any other | "Raised Series C · Mar 2026"                                             | `results.why.raisedStage`       |
| 8   | a day              | null           | any other | "Raised Mar 2026" (D10)                                                  | `results.why.raisedUntyped`     |

Rules:

- With `companyRoundOn` set, `companyStage` is the round's own stage, never a
  held stage: it is not also printed as "Series C", and no "while there" or
  "today" is attached. M2 guarantees `stageMeasured` and `companyHeadcount`
  are null whenever a round is written (its guarantee 1, R13), so there is no
  round-plus-headcount caption to design. The headcount branch of the helper
  is not edited.
- `companyStage` null beside a date means the round has no stage on the
  ladder: an untyped or post-IPO equity round on a pass or near (E1, E2); an
  untyped, neutral (debt, grant, convertible note, secondary) or post-IPO
  round on a fail (E3). The caption names no stage.
- "Any other" in rows 7 and 8 is `pass` and `near` in what M2 writes; an
  `unverified` requirement never carries a round (guarantee 4). No branch is
  added for the statuses M2 does not write: they fall through to "Raised".
- The date is printed as given. It can be later than the run's as-of date
  (R1) and, on a fail, inside the window (a Series B last month under a
  Series C requirement). Nothing is compared with the clock or with the
  window: the only formatting is the ISO day to "Mon YYYY".
- Headcount, age, graduation, gender and the inline growth text are
  unchanged. Growth can sit in the badge beside a round caption (E1 and E2
  keep `growthPctPerYear` and `growthMeasured`).

By evidence row of M2's contract:

| M2 row | Status       | What M2 writes                                                                    | Badge                 | Caption                                                                                                | Visible in the app             |
| ------ | ------------ | --------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------ |
| E1     | `pass`       | The newest wanted round in the window; stage, or null                             | `{label} · Met`       | "Raised Series C · Mar 2026"; "Raised Mar 2026"; "Went public · Mar 2026"                              | Matches or Near misses         |
| E2     | `near`       | A wanted round in the 3-month band, or in the window with growth or stint near    | `{label} · Near`      | The same three texts                                                                                   | Near misses                    |
| E3     | `fail`       | The newest round on record, any kind; stage, or null                              | `{label} · Not met`   | "Last raised Series B · Jun 2023"; "Last raised Jun 2023"; "Went public · May 2015" when it is the IPO | Never: the row is Hidden (D21) |
| E4     | `fail`       | No round. A headcount figure with its `stageMeasured` label, or growth and months | `{label} · Not met`   | Today's text ("120 people today", or none)                                                             | Never: Hidden                  |
| E5     | `fail`       | Nothing                                                                           | `{label} · Not met`   | none                                                                                                   | Never: Hidden                  |
| E6     | `unverified` | Nothing                                                                           | `{label} · Not known` | none                                                                                                   | Near misses                    |

What the rendering cannot say truthfully from evidence v5 alone (all recorded
in section 9):

- **A `not` group.** M2's guarantee 5: inside `not` the status is inverted
  and the evidence is not. A `fail` can then carry an E1 round, which is a
  wanted round but need not be the newest one, and row 5 or 6 would call it
  "Last raised". `WhyChips` sees evidence and a label, not the rule, so it
  cannot tell. The row is Hidden, so the text is never shown. A `pass` under
  `not` carries an E3 round and reads "Raised Series B · Jun 2023", which is
  true.
- **A null stage on E3.** The newest round can be debt, a grant or a
  secondary sale. "Last raised Jun 2023" is the owner's wording and is loose
  for a secondary sale. Hidden on a fail; under `not` it becomes a visible
  "Raised Jun 2023" on a Match.
- **Why an "already public" fail failed.** With an old IPO and a newer
  post-IPO round (M2's table row 18) the evidence is the post-IPO round, so
  the caption is "Last raised Jun 2025" and does not mention the IPO. True,
  and Hidden.

### 3.5 Copy (all under `Product.Role.sourcing` in `apps/web/messages/en.json`)

No existing key changes. New keys, each appended at the end of its object
except `raisedWithinNote`, which goes after `definitions.saving`:

| Key                                                          | English                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checklist.definitions.raisedWithinNote`                     | `Read from round dates, whatever "measured" says. With no stage named, any equity round counts, but not debt, grants or secondary sales. A round up to 3 months earlier is a near miss, and a company with no funding record reads Not known.`                    |
| `checklist.definitions.fields.raisedWithinMonths`            | `Raised within (months)`                                                                                                                                                                                                                                          |
| `checklist.definitions.fields.raisedWithinMonthsPlaceholder` | `Any time`                                                                                                                                                                                                                                                        |
| `checklist.definitions.fields.raisedWithinMonthsHint`        | `Whole months, 1 to 120. A company must have raised a round at a ticked stage in that time: any equity round if no stage is ticked, the IPO if only IPO is ticked. Measured then applies only to size and growth. Leave empty to check the stage a company held.` |
| `checklist.definitions.predicate.raisedWithin`               | `raised {stages} in the last {months, plural, one {month} other {# months}}`                                                                                                                                                                                      |
| `checklist.definitions.predicate.raisedAnyWithin`            | `raised a round in the last {months, plural, one {month} other {# months}}`                                                                                                                                                                                       |
| `checklist.definitions.predicate.wentPublicWithin`           | `went public in the last {months, plural, one {month} other {# months}}`                                                                                                                                                                                          |
| `checklist.definitions.predicate.raisedOrWentPublicWithin`   | `raised {stages} or went public in the last {months, plural, one {month} other {# months}}`                                                                                                                                                                       |
| `checklist.definitions.predicate.sizeMeasuredOnly`           | `size measured {measured}`                                                                                                                                                                                                                                        |
| `results.why.raisedStage`                                    | `Raised {stage} · {date}`                                                                                                                                                                                                                                         |
| `results.why.raisedUntyped`                                  | `Raised {date}`                                                                                                                                                                                                                                                   |
| `results.why.lastRaisedStage`                                | `Last raised {stage} · {date}`                                                                                                                                                                                                                                    |
| `results.why.lastRaisedUntyped`                              | `Last raised {date}`                                                                                                                                                                                                                                              |
| `results.why.wentPublic`                                     | `Went public · {date}`                                                                                                                                                                                                                                            |

The plural messages and the `monthYear` format were run through `next-intl`
4.13 outside the repository: "raised Series C in the last 12 months", "…in the
last month", and `2026-03-01` in UTC gives "Mar 2026". An invalid date makes
the formatter raise `FORMATTING_ERROR` and print "Invalid Date", which is why
`roundMonthYear` guards first.

After editing `en.json`, run `pnpm --filter @provena/web typecheck` so
`next typegen` rewrites the ignored `messages/en.d.json.ts`. Every key above is
rendered by a literal `t()` call in the file that owns it, so the catalogue
test passes; the first five `checklist.*` keys and the note land with commit
1, the `results.why.*` keys with commit 2.

### 3.6 How each assumption was settled against M2's plan

| #   | What this plan assumed                                                                                           | M2's plan                                                                                                                                                                                                                                                     | Resolution in M3                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 1   | A round is written only for a milestone definition; then `stageMeasured` is null and `companyStage` is its stage | Confirmed, guarantee 1. Wider than assumed: `companyStage` is also null for a post-IPO equity round (E1, R5) and for a neutral or post-IPO newest round (E3); a fail's date can be inside the window (guarantee 3); any date can be after the as-of date (R1) | Rows 6 and 8 of section 3.4 cover every null-stage round. The date is printed as given                                       |
| 2   | On a `fail`, the round is the company's newest, so "Last raised" is true                                         | Confirmed for the requirement's own status, guarantee 3 and R8. When another operand alone failed, M2 writes no round (E4, R13). One exception, guarantee 5: under a `not` group a `fail` carries an E1 round                                                 | D9 stands. The `not` case cannot be detected from evidence; it is Hidden and recorded as a risk                              |
| 3   | A headcount figure may sit beside a round                                                                        | Never: a round and a headcount figure are not written together (R13)                                                                                                                                                                                          | The round-plus-headcount caption and its test are removed                                                                    |
| 4   | A wanted round ten days outside the window is `near`                                                             | Confirmed and exact: near is `graceStart <= day < windowStart`, closeness linear from 1 to 0.5 by days (R3); month subtraction clamps to the month's last day (R2)                                                                                            | The browser fixtures use day offsets from the as-of date that sit inside each region under the clamp rule (section 5.6, D22) |
| 5   | An `ipoOn` date with no last round is a funding record for an IPO-only definition                                | Confirmed: the IPO date is a round of stage `ipo` (R6); M2's table row 16 passes with `companyStage: "ipo"`. An IPO-only milestone plans no history                                                                                                           | The IPO browser case stands                                                                                                  |

At the rebase, confirm against M2's code that `employerDefinitionEvidence`
returns `companyRoundOn` and that `stageSizeAndRoundEvidence` never returns a
round with a headcount figure. If either differs from M2's plan, report it;
do not change the rendering to compensate.

### 3.7 Design-system compliance

- Colour: `text-muted-foreground` and the tokens `Input`, `Label`, `Badge` and
  `FieldDescription` already use. No literal, palette or arbitrary colour.
- Type: `type-caption` for the note and the chip caption; `FieldDescription`
  is `type-body`.
- States: the form's pending, success and error states are the existing ones.
  No animation is added.
- Before editing the form or the action, read
  `apps/web/node_modules/next/dist/docs/01-app/02-guides/forms.md` and
  `01-app/01-getting-started/07-mutating-data.md` (`apps/web/AGENTS.md`).

## 4. Implementation steps

`W` is `pnpm --filter @provena/web exec vitest run`. Use Node `24.19.0`
(`~/.nvm/versions/node/v24.19.0/bin` first on `PATH`; the planning shell
defaulted to Node 20). Steps 1 to 9 need only M1. Steps 10 to 12 need M2.

1. **Branch.** Cut `feat/pro-318-m3-sourcing-tab` from M1's branch tip; record
   the SHA. Confirm section 2.5 on it: the `Omit` type exists, the fixtures
   carry the key, and `git grep -n raisedWithinMonths apps/web/src` lists test
   files only.
2. **Application.** Section 3.3's type change. Rewrite M1's merge test and add
   the cases of section 5.1.
   `pnpm --filter @provena/application exec vitest run test/sourcing-workspace.test.ts`
3. **Action.** Section 3.3. Tests in section 5.2. `W src/features/roles/sourcing-actions.test.ts`
4. **Copy, part 1.** The nine `checklist.definitions.*` keys. Then
   `pnpm --filter @provena/web typecheck`.
5. **Checklist card.** Sections 3.1 and 3.2. Tests in section 5.3.
   `W src/features/roles/components/sourcing/sourcing-checklist.test.tsx src/features/roles/sourcing-view-model.test.ts src/i18n`
6. **Browser, group A** (section 5.6). Written now; the orchestrator runs it.
7. **Commit 1.** `pnpm check`.
8. **Results.** The five `results.why.*` keys, the typecheck, section 3.4, the
   tests of section 5.4.
   `W src/features/roles/components/sourcing/sourcing-results.test.tsx src/i18n`
9. **Commit 2.** `pnpm check`. These two commits may be pushed and are green
   on M1 alone.
10. **Rebase onto M2.** `git rebase --onto <M2 tip> <M1 tip>`. Expected
    conflicts are small: `packages/application/test/sourcing-workspace.test.ts`
    (same `describe`), and nothing else in code (M2 edits
    `describeChecklistDefinition`, M3 the type 250 lines below it). Make the
    two code checks at the end of section 3.6. Re-run steps 2, 3, 5 and 8's
    commands and `pnpm check`.
11. **Browser, group B** (section 5.6), whose fixtures are chosen from M2's
    decision table.
    Commit 3. The orchestrator runs the whole spec.
12. **Docs** (section 7). Commit 4. `pnpm check`. Open the pull request
    against M2's.

If M2's branch already exists at step 1, cut from M2's tip instead, skip step
10 and do the rest in order. If M2 is not ready when step 9 is done, group B
may be written early, but it stays a local, unpushed commit until step 10: it
cannot pass on M1, where a set field reads "Not known" (D20). No test is
skipped or marked `fixme` at any point.

## 5. Test plan

### 5.1 `packages/application/test/sourcing-workspace.test.ts`

Inside "PRO-308 stored audit text and the definition-edit merge":

- Replace M1's "an edit with a nine-key predicate keeps 12" case (it no longer
  type-checks) with "stores the raised-within window an edit carries and
  clears it with null": `replaceSourcingChecklistDefinition` with
  `raisedWithinMonths: 12` stores 12; a second edit with `null` stores null;
  the other nine fields are what the edit carried.
- "saves a raised-within edit through the tuning door":
  `saveSourcingChecklistTuning` with a `definition` edit carrying 24 calls the
  port once with a spec whose predicate has `raisedWithinMonths: 24`.
- `it.each([0, 121, 1.5])` "refuses a window of %s as an invalid spec and does
  not save": `sourcing_workspace_invalid_spec`, port not called.
- Do not assert the stored audit text for a milestone definition. It is
  M2's: on M1 the text is unchanged, and after the rebase M2's own cases pin
  `raised a round at (series_c) in the last 12 months` and
  `raised an equity round in the last 12 months` (section 3.2's table).

### 5.2 `apps/web/src/features/roles/sourcing-actions.test.ts`

Inside `describe("saveSourcingChecklistTuningAction")`:

- `tuningDefinitionForm`'s fields and the literal form in "saves a definition
  edit" gain `raisedWithinMonths: ""`; that test's exact predicate keeps
  `raisedWithinMonths: null`.
- "stores a raised-within window as a number": `it.each(["1", "12", "120"])`,
  the port receives `objectContaining({ raisedWithinMonths: Number(value) })`.
- "clears a stored window when the field is posted empty": replaces M1's
  "keeps a stored raisedWithinMonths the form does not post". Workspace with a
  stored 12, form `""`, saved predicate `raisedWithinMonths: null`.
- Add to the refusal table (`invalid-request`, `createDatabase` not called):
  `"0"`, `"121"`, `"1000"`, `"1.5"`, `"-3"`, `"012"`, `"1e2"`, `" 12"`, `"abc"`.
- "refuses a definition form missing the window key": replaces M1's "a form
  that posts a raisedWithinMonths field is refused". `form.delete("raisedWithinMonths")`.
- "refuses a repeated window key": `form.append("raisedWithinMonths", "6")`.
- "builds the predicate from the posted strings": a form with `fundingStages:
"ipo"`, `raisedWithinMonths: "18"`, `measured: "today"` reaches the port as
  `{ fundingStages: ["ipo"], raisedWithinMonths: 18, measured: "today", … }`
  by exact `toEqual` on the predicate.

### 5.3 `components/sourcing/sourcing-checklist.test.tsx` and the view model

New `describe("raised-within window (PRO-318)")` nested as the last child of
the "definition stage, headcount and predicate text (PRO-313)" block, so it
shares that block's `renderDefinition`, `openForm` and `save` helpers:

- `it.each` over the eight sentences of section 3.2, by `getByText` exact.
- "leaves a definition without a window exactly as before": the existing
  stage-only text, and no note.
- "explains how a window is read": the note text is present for a window and
  absent without one.
- "offers a labelled months field inside the Funding stage group": within
  `getByRole("group", { name: "Funding stage" })`, `getByLabelText("Raised
within (months)")` is a `spinbutton` with `min="1"`, `max="120"`, `step="1"`,
  placeholder "Any time", `aria-describedby="series-c-raised-within-hint"`,
  and the element with that id contains "Whole months, 1 to 120".
- "prefills a stored window and posts it unchanged": `toHaveValue(12)`;
  `formData.getAll("raisedWithinMonths")` equals `["12"]`.
- "posts a typed window": change to 24, post `"24"`.
- "posts an empty field when the window is cleared": change to `""`, post `""`.
- "is empty for a definition with no window": `toHaveValue(null)`.
- "keeps twelve stage checkboxes in the group": the existing count assertion
  still holds with the new input inside the `FieldSet`.

`sourcing-view-model.test.ts`: "passes a definition's raised-within window
through unchanged (PRO-318)", beside the PRO-313 case, `toMatchObject({
raisedWithinMonths: 12 })`.

### 5.4 `components/sourcing/sourcing-results.test.tsx`

New `describe("funding round figures (PRO-318)")` after the PRO-313 block,
reusing `renderChip` (widen its `status` union only if a case needs it):

| Case (M2 row)                                                    | Detail (other keys null)                                                            | Status       | Badge                                   | Caption                                   |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------ | --------------------------------------- | ----------------------------------------- |
| a wanted round in the window (E1)                                | `companyStage: "series_c"`, `companyRoundOn: "2026-03-15"`                          | `pass`       | "Attribute · Met"                       | "Raised Series C · Mar 2026"              |
| a wanted round in the grace band (E2)                            | `series_c`, `"2025-07-20"`                                                          | `near`       | "Attribute · Near"                      | "Raised Series C · Jul 2025"              |
| an untyped or post-IPO equity round (E1, stage null)             | `companyRoundOn: "2026-03-15"`                                                      | `pass`       | "Attribute · Met"                       | "Raised Mar 2026"                         |
| an IPO in the window (E1)                                        | `ipo`, `"2026-03-15"`                                                               | `pass`       | "Attribute · Met"                       | "Went public · Mar 2026"                  |
| a newest round that is too old (E3)                              | `series_b`, `"2023-06-30"`                                                          | `fail`       | "Attribute · Not met"                   | "Last raised Series B · Jun 2023"         |
| a newest round inside the window but below the wanted stage (E3) | `series_b`, `"2026-03-15"`                                                          | `fail`       | "Attribute · Not met"                   | "Last raised Series B · Mar 2026"         |
| a newest round with no stage: untyped, debt, post-IPO (E3)       | `companyRoundOn: "2023-06-01"`                                                      | `fail`       | "Attribute · Not met"                   | "Last raised Jun 2023"                    |
| a newest round at the Growth stage (E3)                          | `growth`, `"2025-06-15"`                                                            | `fail`       | "Attribute · Not met"                   | "Last raised Growth · Jun 2025"           |
| an old IPO as the newest round (E3)                              | `ipo`, `"2015-05-01"`                                                               | `fail`       | "Attribute · Not met"                   | "Went public · May 2015"                  |
| another operand failed (E4)                                      | `companyHeadcount: 120`, `stageMeasured: "today"`                                   | `fail`       | "Attribute · Not met"                   | "120 people today", and no "raised"       |
| no funding record or an unsettled one (E6)                       | all null                                                                            | `unverified` | "Attribute · Not known"                 | none (`li > p.type-caption` count 0)      |
| a round dated after today (R1)                                   | `series_c`, `"2099-01-20"`                                                          | `pass`       | "Attribute · Met"                       | "Raised Series C · Jan 2099"              |
| the first and last day of a month, in UTC                        | `series_c`, `"2026-03-01"`; then `"2025-12-31"`                                     | `pass`       |                                         | "… · Mar 2026"; "… · Dec 2025"            |
| a round's stage is not also printed as a held stage              | `series_c`, `"2026-03-15"`                                                          | `pass`       |                                         | no element with the exact text "Series C" |
| growth stays in the badge (E1 with a growth floor)               | `series_c`, `"2026-03-15"`, `growthPctPerYear: 30`, `growthMeasured: "while_there"` | `pass`       | "Attribute · Met · +30%/yr while there" | "Raised Series C · Mar 2026"              |
| a value that is not a calendar day                               | `series_c`, `companyRoundOn: "2026-3-5"`                                            | `pass`       | "Attribute · Met"                       | none, and no "Series C"                   |

Every case but the last is a shape M2's contract writes. No case builds a
round beside a headcount figure or a round on an `unverified` requirement:
M2 writes neither.

The PRO-313 cases are not edited: with `companyRoundOn` null they must pass
unchanged, which is acceptance criterion 5.

### 5.5 Catalogue

`W src/i18n` after each copy step. `catalog-usage.test.ts` fails on a key
that is added but not rendered, so add each group of keys in the commit that
renders it.

### 5.6 `apps/web/e2e/sourcing-checklist.spec.ts`

Append after the T6 blocks. New constants directly above the new blocks.

`apps/web/e2e/sourcing-fixture.ts` gets one change, in commit 3 (D29):
`settleSourcingRescore(roleId, companyFacts?)` takes the same optional
`ReadonlyMap<number, CompanyFactsView>` as `settleQueuedSourcingRun` and
passes it on as
`{ asOfDateUtc, ...(companyFacts === undefined ? {} : { companyFacts }) }`,
the shape `scoreSourcingFixtureRows` already uses (`:1064-1065`). Its doc
comment gains: the map stands in for the cache the real rescore reads through
`CompanyFactsStorePort.loadCompanyFacts`; the fixture still makes no provider
or company-facts call. Every existing caller passes one argument and is
unchanged.

Helpers and constants:

- `companyFacts`'s `facts` parameter becomes
  `Pick<…the six keys…> & Partial<Pick<CompanyFactsView, "ipoOn">>` (the body
  already spreads `facts` last).
- `monthYearOf(isoDay: string)`: `Intl.DateTimeFormat("en", { month: "short",
timeZone: "UTC", year: "numeric" })` over `new Date(`${isoDay}T00:00:00Z`)`,
  the same rule `monthsAgoMonthYear` (`:109-121`) uses.
- `daysBeforeAsOf(days: number)`: the ISO day `days` days before today's
  UTC date, which is the as-of date the fixture evaluates with (`:1060`) and
  the pool date a same-day rescore inherits. Round dates are day offsets, not
  month arithmetic, so they do not depend on reproducing M2's clamp rule
  (R2). `monthsAgo` is used only for stint starts.
- `milestoneCardSpec`: one pool filter (`attributeFilters`), one requirement
  (`employer_definition`, `quantifier: "current"`, `definitionId:
"raised-series-c"`, `minMonths: null`, label "Works at a company that raised
  Series C in the past year") and four definitions, growth 0, `measured:
"while_there"`: `raised-series-c` "Raised Series C recently" (Series C, 12),
  `raised-any` "Raised recently" (no stage, 12), `went-public` "Went public
  recently" (IPO, 18), `series-c-sized` "Mid-sized, raised Series C" (Series
  C, 12, 50 to 200 people). The contract allows six definitions and does not
  require a definition to be referenced.
- `milestoneSpec`: the same with only `raised-series-c`.
- `ipoMilestoneSpec`: one requirement, labelled "Works at a company that went public recently", on `went-public` (IPO, 18).
- `stageThenWindowSpec`: one requirement on a "Series C company" definition
  with `fundingStages: ["series_c"]`, `raisedWithinMonths: null`, `measured:
"today"`.
- Company ids `990_101` to `990_106`, no other case's. Facts, all with
  `fundingRounds: []`, `history: []`, `historyStatus: "none"`,
  `headcountTotal: 300`. `D` is `daysBeforeAsOf`:

  | Company           | `lastRoundType` | `lastFundraiseOn` | `ipoOn`  | Used with                  | M2 outcome (its section 4.5)                                                  |
  | ----------------- | --------------- | ----------------- | -------- | -------------------------- | ----------------------------------------------------------------------------- |
  | raised recently   | `series_c`      | `D(120)`          | null     | Series C, 12               | Row 1: closeness 1, round `series_c`                                          |
  | raised in band    | `series_c`      | `D(400)`          | null     | Series C, 12               | Row 3: closeness about 0.81 (`near`), round `series_c`                        |
  | raised long ago   | `series_b`      | `D(1200)`         | null     | Series C, 12               | Rows 4 and 5: newest round before `graceStart`, closeness 0, round `series_b` |
  | no funding record | null            | null              | null     | Series C, 12               | Row 10: not known, no round, no history planned                               |
  | went public       | null            | null              | `D(180)` | IPO, 18                    | Row 16: closeness 1, round `ipo`                                              |
  | Series C long ago | `series_c`      | `D(1200)`         | null     | Series C, then Series C 12 | Held stage today passes; with the window, row 4: closeness 0                  |

  Why the offsets hold under M2's rules (R1 to R3). With N = 12,
  `windowStart` is the as-of day one year earlier, 365 or 366 days back, and
  `graceStart` three clamped months before that, 454 to 458 days back. Pass is
  `day >= windowStart`: `D(120)` is inside by at least 245 days. Near is
  `graceStart <= day < windowStart`: `D(400)` is 34 or 35 days before
  `windowStart` in a band of 89 to 92 days, closeness `1 - 0.5 x 35 / 90`,
  about 0.81. Too old is `day < graceStart`: `D(1200)`. With N = 18,
  `windowStart` is 546 to 549 days back and `D(180)` is inside. Every margin
  is at least 34 days, so a run that crosses UTC midnight between building
  the fixture and settling it changes nothing.

- Rows, each one current stint built with `attributeRow` (`startDate:
monthsAgo(24)`): "Pia Pass", "Nia Near", "Fay Fail", "Una Unknown", "Ian
  Ipo", "Olga Old". `attributeRow` sets `profileSchemaVersion: 3`, which the
  near and fail cases need: with employment of unknown completeness the
  evaluator reads a requirement with no passing stint as Not known
  (`sourcing-checklist-evaluator.ts:251-260`; M2 keeps this, R16).

**Group A: needs M1 only** (commit 1).
`test.describe("funding milestone definitions (M3, PRO-318)")` and its two
siblings.

| Case                                                                                                              | Viewport / theme      | Asserts                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| states a raised-within window on each definition and explains how it is read                                      | desktop, light        | Seed `milestoneCardSpec`. Exact texts "raised Series C in the last 12 months", "raised a round in the last 12 months", "went public in the last 18 months", "raised Series C in the last 12 months · 50–200 people · size measured while there"; the note appears four times; axe                                                                               |
| sets and clears a definition's raised-within window with the keyboard                                             | desktop, light        | Seed `stageThenWindowSpec`. Focus the edit button, Enter; focus "Raised within (months)", type 12, Enter. "Version 2 saved"; the card reads "raised Series C in the last 12 months" and shows the note; reload keeps both. Reopen: the field holds 12. Clear it, Save: "Version 3 saved"; the card reads "Series C stage · measured today" and the note is gone |
| refuses a window outside 1 to 120 before anything is sent                                                         | desktop, light        | Record POSTs. Fill 121, Save: `validity.rangeOverflow` is true on the input, no POST, no "Version 2 saved". Fill 0, Save: `validity.rangeUnderflow`, no POST                                                                                                                                                                                                    |
| (phone) renders the milestone card and its edit form without horizontal overflow and passes an accessibility scan | 375 × 812             | Seed `milestoneCardSpec`; open the `raised-series-c` form; the field and its hint are visible; no horizontal overflow; axe                                                                                                                                                                                                                                      |
| (dark) renders the milestone sentence, note and edit form without contrast violations                             | `colorScheme: "dark"` | The same page with the form open; axe                                                                                                                                                                                                                                                                                                                           |

**Group B: needs M2** (commit 3).
`test.describe("funding milestone bands and round chips (M3, PRO-318)")` and
its two siblings. Each seeds, approves (`seedAndApprove`), requests a run and
settles it with `settleQueuedSourcingRun(roleId, rows, facts)`.

| Case                                                                                                | Viewport / theme      | Asserts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bands people by when their employer raised and shows the round and its date                         | desktop, light        | `milestoneSpec`; Pia, Nia, Fay, Una. "Matches (1)": Pia's row contains "… · Met" and `Raised Series C · ${monthYearOf(daysBeforeAsOf(120))}`. "Near misses (2)": Nia's row contains "… · Near" and `Raised Series C · ${monthYearOf(daysBeforeAsOf(400))}`; Una's row contains "… · Not known" and neither "Raised " nor "Last raised" (capital R: the requirement label has "raised" in lower case). Fay is in neither tab, the summary line matches `/1 matches · 2 near misses · 1 hidden/`, and no row contains "Last raised" (D21)                                                                         |
| an IPO window reads Went public and its date                                                        | desktop, light        | `ipoMilestoneSpec`; Ian. The card reads "went public in the last 18 months". "Matches (1)"; Ian's row contains `Went public · ${monthYearOf(daysBeforeAsOf(180))}` and not "Raised "                                                                                                                                                                                                                                                                                                                                                                                                                            |
| setting a window re-checks scanned people at zero cost and clearing it returns to the stage reading | desktop, light        | `stageThenWindowSpec`; Pia and Olga. "Matches (2)" and both rows contain "Series C today". Set the window to 12 and save: "Version 2 saved · re-checking scanned people."; `settleSourcingRescore(roleId, facts)` returns `matchCount` 1 and `hiddenCount` 1; after reload "Re-checked 2 people: 1 still match, 0 near-misses · 0 credits" and Pia's row contains "Raised Series C ·". Clear the window and save: "Version 3 saved · re-checking scanned people."; `settleSourcingRescore(roleId, facts)` returns `matchCount` 2; after reload both rows contain "Series C today" and neither contains "Raised" |
| (phone) renders round chips without horizontal overflow and passes an accessibility scan            | 375 × 812             | The first case's run; the Matches caption is visible; switch to Near misses; no horizontal overflow; axe                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| (dark) renders round chips without contrast violations                                              | `colorScheme: "dark"` | The first case's run, Matches then Near misses; axe on the badges and captions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Why the third case works: with D29's parameter the rescore evaluates against
the same facts the scan used, and a tuning rescore reads its parent
run's rows, including `filtered` ones, and re-admits a person who is no
longer Hidden (the T6 case "raising an age tolerance moves a person from
Hidden to Near-miss at zero cost", `:2232`, proves the first hop). The parent
of the second rescore is the first rescore run, whose `filtered` row for Olga
still carries her snapshot.

Which tests depend on M2: only group B's five browser cases. Every component,
action, application and view-model test, and group A, pass on M1 alone,
because they use hand-built evidence or no evaluation at all.

## 6. Validation

Implementer, no local Supabase stack:

```sh
pnpm --filter @provena/application exec vitest run test/sourcing-workspace.test.ts
pnpm --filter @provena/web typecheck
pnpm --filter @provena/web exec vitest run src/features/roles src/i18n
pnpm exec tsx --test scripts/database/sourcing-chat-prompt-schema-drift.test.ts
pnpm exec prettier --check AGENTS.md README.md docs && git diff --check
pnpm check
```

`pnpm check` runs after each commit. The drift test proves the prompt schema
is untouched.

Orchestrator (one stack across all worktrees; serialize with M2):

| Scope      | Command                                                                                                                                          | When                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| Prepare    | `pnpm local:setup` (resets local data)                                                                                                           | Before each browser run |
| Group A    | `pnpm build:test && pnpm --filter @provena/web exec playwright test e2e/sourcing-checklist.spec.ts -g "funding milestone definitions"`           | After commit 1, on M1   |
| Group B    | `pnpm build:test && pnpm --filter @provena/web exec playwright test e2e/sourcing-checklist.spec.ts -g "funding milestone bands and round chips"` | After commit 3, on M2   |
| Whole spec | `pnpm --filter @provena/web exec playwright test e2e/sourcing-checklist.spec.ts`                                                                 | After commit 3          |
| Neighbours | `pnpm --filter @provena/web exec playwright test e2e/sourcing-lineage.spec.ts e2e/sourcing-scan.spec.ts e2e/sourcing-chat.spec.ts`               | After commit 3          |
| Remote     | `CI` and `Database` on the pull request head (`bash scripts/codex/ci-status.sh <PR>`). Neither runs this spec                                    | After the push          |

Not required: `pnpm check:database:core`, `pnpm test:integration`,
`pnpm backup:recovery:smoke` (no database object, worker or backup change).

### Visual evidence for the pull request

Playwright screenshots, nothing committed: the collapsed milestone definition
(desktop light, 375 px, dark); the open form with the new field and hint
(desktop and 375 px); Matches with "Raised Series C · Mon YYYY"; Near misses
with a Near round chip and a "Not known" chip; the IPO chip. Say in the
description that a "Not met" round chip cannot be photographed because such a
row is Hidden, and that on desktop the open form is clipped by the card as it
was before this change (D19).

## 7. Documentation

**`AGENTS.md`**: one new paragraph directly after M2's paragraph (after M1's
if M2 wrote none) and before "Verify this boundary…":

> The Sourcing tab shows and edits the funding-milestone condition (M3,
> PRO-318). A definition whose predicate sets `raisedWithinMonths` reads on
> the Checklist card as "raised Series C in the last 12 months", "raised a
> round in the last 12 months" with no stage, or "went public in the last 18
> months" for IPO alone, followed by one line saying the condition is read
> from round dates whatever "measured" says, that a round up to three months
> earlier is a near miss and that a company with no funding record reads Not
> known; headcount and growth still follow `measured`. The definition edit
> form has a "Raised within (months)" field, 1 to 120 and empty for no
> condition, posted through the same strict
> `saveSourcingChecklistTuningAction`, whose schema and key set gain
> `raisedWithinMonths`; the action builds the predicate from the posted
> strings and refuses 0, 121 and a non-integer, and
> `SourcingChecklistDefinitionEditablePredicate` is the whole predicate again,
> so an edit states the window and `null` clears it. An edit appends a
> `human_edit` version and requests the zero-cost rescore like any tuning
> edit. In the results table the Why chip keeps its status as a word and shows
> the round under it from checklist evidence v5 alone: "Raised Series C · Mar
> 2026", "Raised Mar 2026" for a round with no stage (untyped or post-IPO
> equity), "Went public · Mar 2026", and "Last raised Series B · Jun 2023" on
> a failing requirement, where the evidence is the newest round on record;
> the month and year are `companyRoundOn`'s in UTC, printed as given and
> never compared with the clock. A round's stage is never labelled "while
> there" or "today", and a round never appears beside a headcount figure. A
> failing requirement hides the row, so the "Last raised" text is not
> reachable in the results table today; inside a `not` group the status is
> inverted and the evidence is not, which the chip cannot see. The card note
> also says that with no stage named any equity round counts. The browser
> proof runs the real evaluator over fixture company facts. This slice added
> no migration, prompt version or provider call.

Edits to the two paragraphs above it, as M2 leaves them (M2's plan, section
8). Touch no other sentence:

- M1's paragraph: "exists; M2 (below) evaluates it, and nothing sets it yet"
  becomes "exists; M2 (below) evaluates it and the Sourcing tab edits it (M3,
  below)". "No template teaches the field and no form sets it." becomes "No
  template teaches the field." Delete the sentence saying a definition edit
  from the Sourcing tab keeps a stored value. The last sentence becomes "The
  teaching prompt is PRO-319."
- M2's paragraph: the last sentence, "The form field, chips and teaching
  prompt are PRO-318 and PRO-319.", becomes "The teaching prompt is PRO-319."

**`README.md`**: a new paragraph after M2's (after M1's if M2 wrote none):

> The Checklist card states a definition's "raised within the last N months"
> condition, the definition form edits it (1 to 120 months, empty for none),
> and the results table's Why chips show the round and its date, for example
> "Raised Series C · Mar 2026" (PRO-318).

In M1's README paragraph, as M2 leaves it, "Nothing teaches or edits the
field yet." becomes "Nothing teaches the field yet."

**`docs/plans/company-funding-milestones/`**: add this file as
`pro-318-m3-sourcing-tab.md`; in `plan.md` update M3's row (status, pull
request), correct M3's "Validation" line to "component tests, the
orchestrator's local run of `apps/web/e2e/sourcing-checklist.spec.ts` (the
blocking CI smoke does not select it), `pnpm check`", change the acceptance
bullet to "pass, near and not known shown; fail hides the person", and add a
progress-log row. Set this file's status to `Done` when M3 merges.

No edit: T6's `AGENTS.md` and `README.md` paragraphs (they describe PRO-313
and stay true), `docs/PRD.md`, `docs/LOCALIZATION.md`, the architecture
documents, ADRs.

## 8. Files touched and conflict hot spots

| File                                                                     | Region                                                  | Also touched by                    | Rule                                                   |
| ------------------------------------------------------------------------ | ------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------ |
| `apps/web/src/features/roles/components/sourcing/sourcing-checklist.tsx` | `:66`; `describeDefinitionPredicate`; `DefinitionRow`   | none expected                      | Do not reformat the file                               |
| `…/sourcing/sourcing-checklist.test.tsx`                                 | new block after `:1347`                                 | M1 (fixture key)                   | Insert in place                                        |
| `…/sourcing/sourcing-results.tsx`                                        | import at `:8`; `:185-269`; `WhyChips`                  | none expected                      |                                                        |
| `…/sourcing/sourcing-results.test.tsx`                                   | new block after `:851`                                  | M1 (`emptyDetail`, version 5)      | Insert in place                                        |
| `apps/web/src/features/roles/sourcing-actions.ts`                        | `:285-287`, `:354-423`, `:495-516`                      | none expected                      |                                                        |
| `apps/web/src/features/roles/sourcing-actions.test.ts`                   | tuning `describe`                                       | M0 (other cases), M1               | Replace M1's two cases, do not keep both               |
| `apps/web/src/features/roles/sourcing-view-model.test.ts`                | one case beside `:687`                                  | M1                                 |                                                        |
| `apps/web/messages/en.json`                                              | fourteen keys (section 3.5)                             | none expected                      | Append within each object                              |
| `packages/application/src/sourcing-workspace.ts`                         | the editable type and its comment                       | M2 (`describeChecklistDefinition`) | Separate hunks                                         |
| `packages/application/test/sourcing-workspace.test.ts`                   | inside the PRO-308 `describe`                           | M1, M2                             | On rebase keep M2's cases and M3's                     |
| `apps/web/e2e/sourcing-checklist.spec.ts`                                | `companyFacts` type; appended blocks                    | none expected                      | Append only                                            |
| `apps/web/e2e/sourcing-fixture.ts`                                       | `settleSourcingRescore` (`:1540-1566`, `:1628-1635`)    | M2, if it touches the fixture      | One optional parameter; no other edit                  |
| `AGENTS.md`, `README.md`, `plan.md`                                      | one paragraph each; clauses of M1's and M2's paragraphs | M0, M1, M2, M4                     | On rebase take M2's text, then apply section 7's edits |

Not touched: `packages/contracts`, `packages/database`, `packages/domain`,
`supabase/`, `apps/workflows`, `sourcing-view-model.ts`,
`sourcing-results-view-model.ts`,
`packages/application/src/sourcing-company-facts.ts`.

## 9. Risks and rollback

| Risk                                                                                                           | Mitigation                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| M2's code writes evidence that differs from its plan                                                           | Section 3.6's two code checks at the rebase. The helper renders a round only from `companyRoundOn` and never attaches a measured label to it    |
| Inside a `not` group a `fail` carries a wanted round that may not be the newest, and reads "Last raised"       | M2's guarantee 5. Not detectable from evidence. The row is Hidden, so the text is not shown; recorded in section 3.4 and `AGENTS.md`            |
| A null-stage round can be debt, a grant or a secondary sale, and reads "Last raised" or, under `not`, "Raised" | The owner's wording. Evidence v5 does not say what kind of round it was; a fix needs an evidence key, which is M2's contract                    |
| The note's "3 months" drifts from M2's grace                                                                   | M-D3 fixes it. The component test pins the text; a change to the grace is a copy change in the same pull request that changes it                |
| The open edit form is clipped on desktop, about 110 px more than before                                        | Pre-existing (D19). Keyboard focus and Enter still reach every control; the browser cases submit that way. Recorded as a follow-up with the fix |
| A browser's native validation message is not catalogue copy                                                    | The form already relies on it for growth and headcount. The range is in the catalogue hint (D2)                                                 |
| A definition can contradict itself ("Not public" with an IPO window)                                           | The contract accepts it; it matches nobody. No cross-field rule is invented (D25)                                                               |
| Group B is pushed before the rebase and fails in the nightly matrix                                            | It stays unpushed until step 10 (D20)                                                                                                           |
| Rebase conflicts in the shared docs paragraphs                                                                 | Section 8's rule                                                                                                                                |

Rollback: revert the pull request. No data migration. A version saved with a
window stays a valid spec under M1 and M2; after a revert the form would
again leave the field untouched on save (the merge keeps it) and the chip
would show a round's stage as a bare "Series C".

Follow-ups, not in this slice:

- Give the Measured `Select` an `items` list so the trigger shows "while
  there" and "today" (F7).
- Make the Checklist card's body one scroll container so the Definitions
  section and an open edit form are reachable by mouse on desktop
  (section 1's table).

## 10. Decisions

Each is taken as recommended; none is open.

| ID  | Decision                                        | Options                                                                                                                                                                                                                                         | Taken and why                                                                                                                                                                                                                       |
| --- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | The control                                     | (a) **Recommended:** a plain `Input type="number"`. (b) The `NumberField` stepper. (c) A select of presets (6, 12, 18, 24, 36).                                                                                                                 | (a). Same control and same "empty means none" as the headcount fields beside it; posts natively. (b) clamps silently on blur and is 56 px wide; (c) cannot say "18 months".                                                         |
| D2  | Client validation and its copy                  | (a) **Recommended:** native `min`, `max`, `step`; the range in a catalogue hint. (b) Drop the native bounds and show a catalogue error from `onSubmit`. (c) `noValidate` on the whole form with custom errors.                                  | (a). It is how every other number on this form is checked (F4). (b) still leaves native step and bad-input messages; (c) rewrites validation the ticket does not touch.                                                             |
| D3  | Where the field sits                            | (a) **Recommended:** inside the Funding stage `FieldSet`, under the checkboxes. (b) A seventh cell of the two-column grid. (c) Its own block after the `FieldSet`.                                                                              | (a). The window qualifies the stage condition, and a screen reader hears it inside that group. (b) puts a four-line hint in a half-width cell.                                                                                      |
| D4  | Unit in the card sentence                       | (a) **Recommended:** months always. (b) Years when divisible by 12.                                                                                                                                                                             | (a). Project plan A1 fixes "in the last 12 months", and the field is in months.                                                                                                                                                     |
| D5  | IPO ticked with other stages                    | (a) **Recommended:** "raised Series C or went public in the last N months". (b) "raised Series C or IPO…".                                                                                                                                      | (a). Nobody "raises IPO".                                                                                                                                                                                                           |
| D6  | The "measured" tail when a window is set        | (a) **Recommended:** no tail with no headcount and growth 0; "size measured …" with a headcount; the growth text unchanged. (b) Keep "measured while there" always. (c) Keep today's logic.                                                     | (a). (b) says the round is measured while there, which is false; (c) prints "headcount growth >= 0%/yr" on a months-only definition.                                                                                                |
| D7  | Where the semantics are stated                  | (a) **Recommended:** one note line on the collapsed definition when a window is set, and the field hint in the form. (b) The form hint only. (c) A tooltip.                                                                                     | (a). The ticket asks for them on the card; the inference notes on requirement rows are the precedent. (c) hides meaning behind hover.                                                                                               |
| D8  | The Measured hint                               | (a) **Recommended:** unchanged; the new field's hint states the exception. (b) A hint that changes with the field's value. (c) Reword it statically.                                                                                            | (a). No new state, and an existing test pins the text. (b) needs a controlled field for one sentence.                                                                                                                               |
| D9  | "Raised" or "Last raised"                       | (a) **Recommended:** "Last raised" when the requirement's status is `fail`, "Raised" otherwise. (b) Always "Raised". (c) Decide from closeness.                                                                                                 | (a). Status is the only signal evidence v5 carries, it is the owner's wording, and M2 guarantees a failing requirement's round is the newest on record (guarantee 3, R8), except inside a `not` group.                              |
| D10 | A passing round with no stage                   | (a) **Recommended:** "Raised Mar 2026". (b) "Raised a round · Mar 2026". (c) "Raised · Mar 2026", as M2's contract sketches it.                                                                                                                 | (a). Parallel to the owner's "Last raised Jun 2023"; it covers untyped and post-IPO equity rounds alike.                                                                                                                            |
| D11 | An IPO on a failing requirement                 | (a) **Recommended:** "Went public · May 2015" for every status. (b) "Last raised IPO · May 2015".                                                                                                                                               | (a). True whatever the status, and the same words as the pass. M2 writes the IPO on a fail only when it is the newest round (R8).                                                                                                   |
| D12 | Formatting the date                             | (a) **Recommended:** `useFormatter().dateTime(date, "monthYear")`. (b) An ICU date skeleton in the message. (c) A hand-built month table.                                                                                                       | (a). The registered format the safe-narrowing chip uses; the app's time zone is UTC.                                                                                                                                                |
| D13 | A stored value that is not a calendar day       | (a) **Recommended:** no round caption and no stage text. (b) Let the formatter print "Invalid Date". (c) Print the raw string.                                                                                                                  | (a). The contract refuses such a value at write; if one is read anyway, saying nothing is the only honest caption.                                                                                                                  |
| D14 | The stage text when a round date is present     | (a) **Recommended:** the round caption replaces it. (b) Show both.                                                                                                                                                                              | (a). The stage is the round's, not a held stage (F21).                                                                                                                                                                              |
| D15 | Getting `format` and the status into the helper | (a) **Recommended:** `WhyChips` calls `useFormatter()`; `whyDetails` takes `format` and `status`. (b) Drill `format` from `SourcingResults` through `ResultsTable`.                                                                             | (a). `WhyChips` is already a component; no prop chain changes.                                                                                                                                                                      |
| D16 | The editable predicate type                     | (a) **Recommended:** the whole predicate again; keep the merge. (b) Keep M1's `Omit` and add an optional field.                                                                                                                                 | (a). M1 says M3 removes it. A required field makes an omitted key a type error.                                                                                                                                                     |
| D17 | The action's field schema                       | (a) **Recommended:** `""` or `^[1-9][0-9]{0,2}$` at most 120. (b) `z.coerce.number()`.                                                                                                                                                          | (a). The file's pattern for every number; (b) accepts `" 12"`, `1e2` and `0x0C`.                                                                                                                                                    |
| D18 | The bound 120                                   | (a) **Recommended:** a local constant in the action and the component. (b) Export M1's constant from contracts.                                                                                                                                 | (a). The action already mirrors the other maxima locally (F11), and M3 changes no contract file.                                                                                                                                    |
| D19 | The raw Measured value and the clipped card     | (a) **Recommended:** out of scope; recorded as follow-ups. (b) Fix the select only. (c) Fix both.                                                                                                                                               | (a). The orchestrator's default. M3 makes neither materially worse; the card fix changes every checklist layout baseline.                                                                                                           |
| D20 | Sequencing against M2                           | (a) **Recommended:** four commits; the M2-dependent browser cases are commit 3, added after the rebase. (b) `test.fixme` until M2. (c) Inject evidence in the fixture, as T6 did. (d) Start after M2.                                           | (a). Every pushed commit is green where it sits. (b) hides tests; (c) re-adds a seam T7 removed; (d) loses the parallelism.                                                                                                         |
| D21 | The browser "fail" case                         | (a) **Recommended:** assert the person is Hidden; prove "Last raised" in component tests. (b) Inject a visible failing row. (c) Drop the fail captions.                                                                                         | (a). It is what the product does. (c) contradicts the owner's chip list.                                                                                                                                                            |
| D22 | The browser fixtures' round dates               | (a) **Recommended:** fixed day offsets from the as-of date: 120 (pass), 400 (near), 1,200 (too old), 180 (IPO, N = 18). (b) Month arithmetic in the spec, ten days outside the window. (c) Import M2's `calendarDayMonthsBefore` into the spec. | (a). Each offset sits at least 34 days inside its region under M2's clamp and grace rules (R2, R3), with no month arithmetic to keep in step. This replaces the earlier "ten days outside", which leaned on `setUTCMonth` overflow. |
| D23 | The view model                                  | (a) **Recommended:** no source change; one pass-through test. (b) Precompute the sentence on the server.                                                                                                                                        | (a). The predicate already crosses whole (F17).                                                                                                                                                                                     |
| D24 | Docs                                            | (a) **Recommended:** a new `AGENTS.md` and `README.md` paragraph, the clauses M3 makes false edited in M1's and M2's, T6's untouched. (b) Rewrite T6's paragraph.                                                                               | (a). Each slice appends its own paragraph; only the clauses M3 makes false are edited.                                                                                                                                              |
| D25 | Cross-field checks in the form                  | (a) **Recommended:** none. (b) Refuse "Not public" with an IPO window.                                                                                                                                                                          | (a). The contract has no such rule, and the server would not enforce it.                                                                                                                                                            |
| D26 | The Funding stage hint                          | (a) **Recommended:** unchanged. (b) Reword for the window.                                                                                                                                                                                      | (a). "Leave all unticked for any stage" stays true for a window; the new field's hint says "any equity round".                                                                                                                      |
| D27 | Editing the window from the requirement row     | (a) **Recommended:** no; the definition form only. (b) A stepper on the requirement.                                                                                                                                                            | (a). The field belongs to the definition, which several requirements can share.                                                                                                                                                     |
| D28 | The "3 months" in the note                      | (a) **Recommended:** a literal in the copy. (b) Interpolate a constant exported by M2.                                                                                                                                                          | (a). M-D3 is a fixed owner decision and M2's constant is not a public export.                                                                                                                                                       |
| D29 | Company facts for a browser rescore             | (a) **Recommended:** an optional `companyFacts` parameter on `settleSourcingRescore`, as `settleQueuedSourcingRun` has. (b) Fill `app.company_facts` through the worker doors. (c) Drop the rescore case.                                       | (a). The real rescore reads the cache; the map already stands in for it at scan time. (b) is a second fixture path for the same data; (c) leaves "clearing returns to the stage reading" unproven end to end.                       |

## 11. Commit plan

Messages follow `.github/COMMIT_MESSAGE_TEMPLATE.md`. No AI attribution of any
kind, in commits or the pull request. Stage explicit paths.

1. `feat(sourcing): state and edit a definition's raised-within window`

   Body: the Checklist card reads a definition that sets `raisedWithinMonths`
   as "raised … in the last N months" with a line on how it is read; the edit
   form posts the window through the strict tuning action, which builds the
   predicate and refuses a value outside 1 to 120; the editable predicate type
   is the whole predicate again, so an edit states or clears the window.
   Files: `sourcing-workspace.ts` and its test; `sourcing-actions.ts` and its
   test; `sourcing-checklist.tsx` and its test; `sourcing-view-model.test.ts`;
   `en.json` (nine keys); `apps/web/e2e/sourcing-checklist.spec.ts` (group A).
   Footer: `Refs: PRO-318`

2. `feat(sourcing): show the funding round and its date on why chips`

   Body: a Why chip renders the round checklist evidence v5 carries under the
   status word, as "Raised …", "Last raised …" or "Went public …" with the
   month and year in UTC; a round's stage is never labelled as a held stage.
   Files: `sourcing-results.tsx` and its test; `en.json` (five keys).
   Footer: `Refs: PRO-318`

3. `test(sourcing): cover funding-milestone bands and round chips in the browser`

   After the rebase onto M2. Body: the real evaluator over fixture company
   facts bands a pass, a near miss, a hidden fail and a not-known employer,
   shows the round chips, and a window edit re-checks scanned people at no
   cost.
   Files: `apps/web/e2e/sourcing-checklist.spec.ts` (group B),
   `apps/web/e2e/sourcing-fixture.ts` (the optional company-facts parameter).
   Footer: `Refs: PRO-318`

4. `docs(sourcing): record the funding-milestone sourcing tab`

   Files: `AGENTS.md`, `README.md`,
   `docs/plans/company-funding-milestones/pro-318-m3-sourcing-tab.md`,
   `docs/plans/company-funding-milestones/plan.md`.
   Footer: `Refs: PRO-318`

`pnpm check` is green after each. Commits 1 and 2 are green on M1 alone;
commits 3 and 4 exist only on M2.

## 12. Handoff

The implementer reports: the pull request link and its base; M1's tip SHA at
cut time and M2's tip SHA at the rebase; the four commit SHAs; every
difference found between section 3.6 and M2's plan or code; and the output of
each implementer command in section 6. The orchestrator adds the group A and
group B Playwright results, the whole-spec and neighbour runs, and the `CI`
and `Database` runs.

## Progress log

| Date       | SHA         | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Next step                  |
| ---------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| 2026-10-03 | `5e73c7bda` | Plan written from the code at this SHA, M1's plan and the PRO-317 ticket contract; M2's plan was not yet available. The new messages and the date format were run through `next-intl` outside the repository.                                                                                                                                                                                                                                                                         | Cut the branch on M1's tip |
| 2026-10-03 | `5e73c7bda` | Reconciled with M2's plan (sections 1.1, 4.3 to 4.8, R1 to R20): section 3.6 resolved, caption rules and component cases matched to E1 to E6, browser fixtures re-dated as day offsets, card sentence checked against the audit text.                                                                                                                                                                                                                                                 | Cut the branch on M1's tip |
| 2026-10-04 | `b5149f6d3` | Deviation from D19, by orchestrator decision: the Checklist card body is one scroll region (`div.flex.min-h-0.flex-1.flex-col.overflow-y-auto` around the Requirements form, Definitions section and Preferences form), so an open edit form is no longer clipped on desktop. The raw `while_there` text in the Measured select stays out of scope.                                                                                                                                   | Review                     |
| 2026-10-04 | `9ee64cb84` | Group B written against M2's code. Section 3.6's two checks hold: `employerDefinitionEvidence` returns `companyRoundOn`, and `stageSizeAndRoundEvidence` never writes a round beside a headcount. Deviation from section 5.6: rows are profile schema **v4**, not v3. With `employmentTruncated` unknown (v3) a stint that is near or failing reads Not known, so Nia and Fay were Near-misses; v4 writes `employmentTruncated: false`. The fixture's `profileSchemaVersion` gains 4. | Review                     |
