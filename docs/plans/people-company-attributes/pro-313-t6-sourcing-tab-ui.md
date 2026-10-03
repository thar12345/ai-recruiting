# T6 (PRO-313): Sourcing tab UI for age, graduation, gender and company stage/size

| Field                    | Value                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------- |
| Status                   | `Done`                                                                                              |
| Owner                    | Shivam Suri (implementer: one agent, one worktree)                                                  |
| Tracking                 | [PRO-313](https://linear.app/provena-os/issue/PRO-313) in project P-PRO-15                          |
| Target                   | Sourcing Search: People & Company Attributes                                                        |
| Target branch            | `main`                                                                                              |
| Suggested branch         | `feat/pro-313-t6-sourcing-tab-attribute-ui`                                                         |
| Verified repository base | `099980aa7335940483eb0fe81f15852c7ef727af`                                                          |
| Last verified            | 2026-10-03                                                                                          |
| Review cadence           | Re-verify line references after any of T2 (PRO-309), T3 (PRO-310), T4 (PRO-311), T5 (PRO-312) merge |

This is a single-pull-request slice. Sections of `docs/plans/_template.md` that
only make sense for a multi-slice stack (delivery graph, rollout phases) are
folded into "Proving the UI while T2-T4 are unmerged" and "Risks and rollback".
The owner ruled on every open question on 2026-10-03; see "Resolved decisions"
at the end.

## Outcome

The Checklist card and the results table show estimated age, graduation
recency, name-inferred gender and company stage/size requirements in plain
English, let a Member tune them, and label every estimate and inference as
one. Age and gender are filters the owner accepted knowingly (D1, D2); the UI's
job is to keep them visibly marked as inferences wherever they appear.

### Acceptance criteria, reconciled with what T1 shipped

T1 (PR #635) already did part of this ticket. Status of every ticket bullet at
the verified base:

| Ticket bullet                                                                                  | Status         | What remains for T6                                                                                               |
| ---------------------------------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------- |
| `describeChecklistRule` (web) for `estimated_age`, `years_since_graduation`, `inferred_gender` | Done by T1     | Nothing. Copy stays as T1 wrote it                                                                                |
| `describeChecklistRule` (web) for `employer_definition` with `minMonths`                       | Remaining      | Append "for at least N months/years"                                                                              |
| Allowance text in the `years` unit on the rule line                                            | Done by T1     | Return no allowance text for a `none`-unit requirement                                                            |
| Allowance stepper supports `years`; corrects the "mo" label on years of experience             | Remaining      | Stepper labels, bounds and which sides show                                                                       |
| No allowance editor on a gender requirement                                                    | Done by T1     | Server refusal to match (below)                                                                                   |
| Badges "Estimated" / "Inferred from first name" with helper text                               | Remaining      | All of it                                                                                                         |
| Definition edit form: funding-stage multi-select, min and max headcount                        | Remaining      | All of it, plus a latent checkbox defect on the same form (finding F4)                                            |
| `describeDefinitionPredicate` (web) text for stage and headcount                               | Remaining      | All of it                                                                                                         |
| Server audit text `describeChecklistRule` / `describeChecklistDefinition` for new kinds/fields | Done by T1     | Nothing                                                                                                           |
| Server "tuning edit accepts the `years` unit"                                                  | Done in effect | The edit is unit-agnostic (integers 0-120). T6 adds a refusal for a `none`-unit requirement                       |
| Server definition edit carries stage and headcount                                             | Partial        | T1 made the edit merge so the fields survive; T6 widens the editable type so the form can set and clear them      |
| `sourcing-actions.ts` strict schema and allowed-keys list gain the new fields                  | Remaining      | All of it                                                                                                         |
| Why chips for age, graduation, gender, stage, headcount, "Not known"                           | Remaining      | All of it. T1 only moved result test fixtures to evidence v4                                                      |
| Copy in `en.json`                                                                              | Partial        | T1 added `checklist.rule.estimatedAge*`, `yearsSinceGraduation*`, `inferredGender*`, `checklist.allowance.years*` |

Acceptance for this pull request:

- [ ] Each new requirement kind renders its rule, its allowance in the right
      unit, and (age, gender) its inference badge and one line of helper text.
- [ ] A `years`-unit requirement's allowance is tuned through the stepper,
      appends a version and triggers the zero-cost rescore exactly as a
      `months` requirement does.
- [ ] Editing a definition's stage or headcount appends a version; clearing
      them stores `null`; an inverted headcount range is refused before the
      request is sent and again on the server.
- [ ] Why chips show the figure each requirement was decided on, label a
      stage or headcount "while there" or "today" exactly as the evidence
      does, name gender as "Likely … · from first name", and read "Not known"
      when unverified. Status is words.
- [ ] Rows stored with evidence v1-v3 (new keys null after the read-boundary
      upgrade) render exactly as they do today apart from the "Not known" word.
- [ ] Keyboard operable, labelled, no horizontal overflow at 375 px, axe clean
      in light and dark.
- [ ] No migration, no schema-floor move, no change to the strict chat JSON
      schema, no provider call.

## Current evidence

Line numbers are at the verified base.

| #   | Finding                                                                                                                                                                                                                                                                                                                                                                                                                               | Source                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | The web rule describer already handles the three new kinds; the `employer_definition` case ignores `minMonths`                                                                                                                                                                                                                                                                                                                        | `apps/web/src/features/roles/components/sourcing/sourcing-checklist.tsx:267-276`, `:293-303`                                                                                                      |
| F2  | `AllowanceEditor` labels are "Min (mo)" / "Max (mo)" / "Tolerance (pts)" only, both sides always render for a non-points unit, and both steppers use `max={120}`                                                                                                                                                                                                                                                                      | `sourcing-checklist.tsx:54`, `:484-603`; `apps/web/messages/en.json` `checklist.allowanceEditor`                                                                                                  |
| F3  | The allowance save is unit-agnostic: the action accepts `""` or an integer string 0-120 per side; `setSourcingChecklistAllowance` refuses only a `judgement` requirement; the spec schema refuses a non-null `max` on a definition-referencing requirement. Nothing refuses an allowance on an `inferred_gender` requirement                                                                                                          | `apps/web/src/features/roles/sourcing-actions.ts:286`, `:309-334`; `packages/application/src/sourcing-workspace.ts:1454-1479`; `packages/contracts/src/sourcing-checklist.ts:541-546`, `:849-856` |
| F4  | Likely latent defect, reproduce before fixing: the definition form's two checkboxes carry `name="notAcquiredCheckbox"` / `name="notPublicCheckbox"`. Base UI renders a named native checkbox, so a ticked box posts an extra key, and `exactFormData` rejects any key outside `tuningDefinitionKeys`. A definition with "Not acquired" or "Not public" ticked therefore cannot be saved (`invalid-request`). No test ticks either box | `sourcing-checklist.tsx:1054-1093`; `sourcing-actions.ts:170-187`, `:369-383`; `apps/web/node_modules/@base-ui/react/checkbox/root/CheckboxRoot.js:194`, `:343-348`                               |
| F5  | `exactFormData` also requires every key to appear exactly once, so a multi-select cannot post repeated `fundingStages` entries                                                                                                                                                                                                                                                                                                        | `sourcing-actions.ts:176-182`                                                                                                                                                                     |
| F6  | `replaceSourcingChecklistDefinition` merges the posted predicate over the stored one; the editable type is a `Pick` of six fields with a comment that "the UI ticket widens this"                                                                                                                                                                                                                                                     | `sourcing-workspace.ts:1388-1442`                                                                                                                                                                 |
| F7  | The stage set is closed in contracts: `pre_seed, seed, series_a … series_h, growth, ipo`. Headcount bounds are nullable non-negative integers with `min <= max` enforced by `superRefine`                                                                                                                                                                                                                                             | `sourcing-checklist.ts:234-249`, `:566-605`                                                                                                                                                       |
| F8  | Evidence v4 detail has fifteen always-present nullable keys. The new ones: `years`, `estimatedAge`, `graduationYear`, `companyHeadcount`, `ageBasis` (`degree_start`, `degree_end`, `high_school`, `first_job`), `inferredGender`, `companyStage`, `stageMeasured`. There is one `stageMeasured` key and no separate key for where a headcount figure came from                                                                       | `sourcing-checklist.ts:262-269`, `:1061-1079`                                                                                                                                                     |
| F9  | The evaluator returns `closeness: null` with every new key null for the three new kinds, so on `main` they are always `unverified`. More than one non-passing requirement bands Hidden, so a row is visible only when at most one requirement is unverified                                                                                                                                                                           | `packages/application/src/sourcing-checklist-evaluator.ts:495-501`, `:583-600`                                                                                                                    |
| F10 | `WhyChips` is evidence-driven: it reads `row.checklistEvidence.requirements[]` and a label map by requirement id; it never sees the rule kind. Growth is appended inside the badge; a judged requirement puts its sentence in a caption under the badge                                                                                                                                                                               | `apps/web/src/features/roles/components/sourcing/sourcing-results.tsx:160-258`                                                                                                                    |
| F11 | `Badge` is `h-5 overflow-hidden whitespace-nowrap`, so long text inside one badge is clipped rather than wrapped                                                                                                                                                                                                                                                                                                                      | `apps/web/src/components/ui/badge.tsx:8`                                                                                                                                                          |
| F12 | The database repositories upgrade v1-v3 evidence to the v4 shape at the read boundary, so the component only ever sees v4 with the new keys null                                                                                                                                                                                                                                                                                      | `packages/database/src/sourcing-checklist-evidence-upgrade.ts`; `sourcing-checklist.ts:1230-1238`                                                                                                 |
| F13 | The browser fixture runs the real evaluator and passes `band` and `checklistEvidence` to `private.persist_sourcing_run_chunk`, which stores them as given (shape checked by the table constraint, not recomputed)                                                                                                                                                                                                                     | `apps/web/e2e/sourcing-fixture.ts:1049-1140`; `supabase/migrations/20260930000000_sourcing_judgement_requirements.sql:535-539`                                                                    |
| F14 | `FilterChip` renders every `derived` chip through `describeSafeNarrowingChipText` ("Current role started after …"). T5's second derived chip will need a branch here                                                                                                                                                                                                                                                                  | `sourcing-checklist.tsx:121-170`                                                                                                                                                                  |
| F15 | The catalogue test fails on a key no source file renders and on duplicate keys; the lint rule rejects a ternary of two key literals inside `t()` in JSX, which is why the file uses `as const satisfies Record<…>` lookup tables                                                                                                                                                                                                      | `apps/web/src/i18n/catalog-usage.test.ts`; `sourcing-results.tsx:125-182`                                                                                                                         |
| F16 | Noticed while reading: `checklist.definitions.predicate.foundedAfter` formats the year with `{year, number}`, which groups digits ("2,015"). No test covers it                                                                                                                                                                                                                                                                        | `en.json` `checklist.definitions.predicate.foundedAfter`                                                                                                                                          |
| F17 | Noticed, not in scope: `sourcingChecklistAllowanceUnit` returns `months` for `employer`, `title_held`, `school` and `promotion_count`, so those rows show an empty "Min (mo)" / "Max (mo)" stepper                                                                                                                                                                                                                                    | `sourcing-checklist.ts:651-673`                                                                                                                                                                   |

### Sibling contracts T6 relies on

Taken from the sibling plans in this directory and the owner's rulings. T6
renders evidence and never recomputes it.

- T2 (`pro-309-t2-age-graduation-evaluation.md`): an age requirement writes
  `estimatedAge` and `ageBasis` only. A basis of `first_job` also covers an
  estimate raised by T2's work-history floor. When the estimate is only a lower
  bound, T2 also writes `truncated: true` and the requirement is unverified. A
  graduation requirement writes `graduationYear` only; the year is the real
  one and can be in the future for a current student, who counts as 0 years
  since graduation.
- T3 (`pro-310-t3-inferred-gender.md`): `inferredGender` is the person's
  inferred value, `null` when the name is ambiguous or unknown.
- T4 (`pro-311-t4-company-stage-size.md`): writes `companyStage`,
  `companyHeadcount` and `stageMeasured`, and reads the definition's existing
  `measured` field for stage and size as well as growth. A past stint whose
  stage cannot be read is unverified, not decided on today's stage. Section
  4.10 of T4's plan ("Evidence semantics for T6") fixes what the three keys
  hold; D3 records it.
- T5 (`pro-312-t5-safe-pool-narrowing.md`): see D6.

## Scope

### In scope

- Checklist card: `minMonths` text, allowance stepper for `years`, inference
  badges and helper text, definition form fields and predicate text, the
  checkbox fix in F4.
- Results: Why chip details for the v4 keys; "Not known".
- Server: widen the editable definition predicate; refuse an allowance on a
  `none`-unit requirement; action schema and allowed keys.
- Copy, tests, one paragraph each in `AGENTS.md` and `README.md`.

### Non-goals

- Evaluating anything (T2, T3, T4). Pool narrowing and its chip (T5). The
  teaching prompt, corpus and project docs (T7).
- Editing a requirement's bounds, `minMonths`, or gender value by hand. The
  card tunes allowances, weights and definitions only, as today.
- Changing `packages/contracts`. T6 imports the closed sets; it adds nothing.
- F17. Changing the unit of membership predicates is a contracts change.
- Rendering the `years` and `months` evidence figures. No existing chip shows
  tenure or experience figures; adding them is a separate decision.

### Constraints

- No migration, no schema floor, no prompt row. `scripts/database/sourcing-chat-prompt-schema-drift.test.ts`
  compares the active prompt migration with `sourcingChecklistSpecJsonSchema`;
  T6 touches neither, so it stays green by construction. Confirm with
  `pnpm exec tsx --test scripts/database/sourcing-chat-prompt-schema-drift.test.ts`.
- Copy only from `apps/web/messages/en.json`; semantic colour utilities and
  the `type-*` roles only; no new dependency; no new token.
- Before editing the form or the action, read
  `apps/web/node_modules/next/dist/docs/01-app/02-guides/forms.md` and
  `01-app/01-getting-started/07-mutating-data.md` (required by `apps/web/AGENTS.md`).

## Design

### D1. Checklist card: requirement rows

All changes are inside `sourcing-checklist.tsx` from `describeChecklistRule`
(line 238) downward. Lines 63-221 (`chipLabel`, `describeSafeNarrowingChipText`,
`FilterChip`) belong to T5 and are not touched.

**`minMonths`.** In the `employer_definition` case, wrap the existing text:

```ts
const base = t(key, { name });
if (rule.minMonths === null) return base;
return rule.minMonths % 12 === 0
  ? t("checklist.rule.withMinYears", { rule: base, years: rule.minMonths / 12 })
  : t("checklist.rule.withMinMonths", { months: rule.minMonths, rule: base });
```

Display only. The stored audit text keeps months (T1).

**Inference badges.** A small local helper walks the rule tree (the view model
is not changed, so no fixture in any other test needs a new field):

```ts
function ruleUsesKind(
  rule: SourcingChecklistRule,
  kind: "estimated_age" | "inferred_gender",
): boolean;
```

In `RequirementRow`:

- `usesEstimatedAge` → `<Badge variant="info">{t("checklist.inference.estimatedBadge")}</Badge>`
  beside the label, and `<p id={`${requirement.id}-estimate-note`} className="type-caption text-muted-foreground">`
  with `checklist.inference.estimatedNote` directly under the rule line.
- `usesInferredGender` → the same with `genderBadge` / `genderNote` and id
  `${requirement.id}-gender-note`.
- Order of badges: inference badge, then origin badge. `variant="info"` matches
  the "AI-judged" badge, which is the existing "how this is checked" marker and
  is already axe-proven on this card in light, phone and dark. The meaning is
  carried by the words; colour is supplementary.
- Graduation gets no badge: it is read from stated education dates.
- Accessibility: the note is visible text in reading order inside the same
  list item. The age row's stepper inputs also take
  `aria-describedby={estimateNoteId}`, so a screen-reader user tuning the
  allowance hears that the value is an estimate. The gender row has no control
  other than Remove.

**Allowance text.** `describeAllowance` returns `null` when
`allowanceUnit === "none"` (today a stray stored value would print as months).

**Allowance stepper.** `AllowanceEditor` gains a unit-aware label and bound, and
shows only the sides that mean something:

| Unit     | Kinds                                                            | Sides shown           | Labels                  | Stepper range | Step |
| -------- | ---------------------------------------------------------------- | --------------------- | ----------------------- | ------------- | ---- |
| `months` | `role_tenure_months`, `company_tenure_months` (and F17 kinds)    | See rule below        | "Min (mo)" / "Max (mo)" | 0-120         | 1    |
| `years`  | `years_of_experience`, `estimated_age`, `years_since_graduation` | See rule below        | "Min (yr)" / "Max (yr)" | 0-10          | 1    |
| `points` | `employer_definition`                                            | Min only (unchanged)  | "Tolerance (pts)"       | 0-120         | 1    |
| `none`   | `inferred_gender`, `judgement`                                   | No editor (unchanged) | n/a                     | n/a           | n/a  |

Side rule: when the requirement's whole rule is one numeric predicate
(`min`/`max` present on the rule), a side renders only if the rule sets that
bound or a value is already stored for it. `allowance.min` is tolerance below
the floor and `allowance.max` tolerance above the ceiling
(`sourcingChecklistDefaultAllowance`), so on "at most 25 years old" a Min
stepper edits nothing. A group rule keeps both sides as today. The hidden side
posts its current value unchanged. This also removes the no-op stepper on
single-bounded `months` rows (decision R3).

Implementation notes: `const maximumAllowanceYears = 10;` beside
`maximumAllowanceMonths`; pick the label key through a
`{ months, years } as const satisfies Record<…>` table (F15); if a stored years
value exceeds 10 (model-authored, contract allows 120) pass
`max={Math.max(maximumAllowanceYears, stored)}` so the field can show it.

**What the server refuses for an allowance edit** (after T6):

- anything but `""` or an integer string 0-120 per side, an unknown or repeated
  form key (`invalid-request`, action schema, unchanged);
- a requirement id not on the current version (`not-found`, unchanged);
- any allowance on a requirement whose unit is `none`: change the guard in
  `setSourcingChecklistAllowance` from `rule.kind === "judgement"` to
  `sourcingChecklistAllowanceUnit(requirement.rule) === "none"` (new: covers
  `inferred_gender`; `invalid-request`);
- a non-null `max` on a definition-referencing requirement (spec schema,
  unchanged);
- stale version or lock (`conflict`), active run (`run-active`), unchanged.

The 0-10 years range is a stepper bound, not a server rule: the contract
allows 0-120 for every unit and the action cannot know the unit without the
spec. A hand-built request can store a wider years tolerance; it is still a
valid spec.

### D2. Checklist card: definitions

**Predicate text** (`describeDefinitionPredicate`, now also given `format`).
Parts, in order, joined with " · " as today: not acquired, not public, founded
after, raised, **stage**, **headcount**, growth.

- Stage: `t("checklist.definitions.predicate.fundingStages", { stages })` where
  `stages = format.list(labels, { type: "disjunction" })` and each label is
  ``t(`checklist.definitions.stages.${stage}`)``, in contract order.
  "Series C stage", "Seed or Series A stage".
- Headcount: `headcountBoth` / `headcountMin` / `headcountMax`.
- Growth: unchanged when the floor is above 0 or when no stage/headcount is
  set (existing assertions on "headcount growth >= 20%/yr, measured while
  there" keep passing). When the floor is 0 and a stage or headcount is set,
  replace the growth part with `measuredOnly` ("measured while there"), so a
  stage-only definition reads "Series C stage · 50–200 people · measured while
  there" rather than ending in "headcount growth >= 0%/yr".
- F16: change `foundedAfter` to `{year}` and pass `String(year)`.

**Edit form** (`DefinitionRow`). No new primitive and no new dependency:
`Checkbox`, `Input`, `Label`, `Select` already exist, and `FieldSet`,
`FieldLegend`, `FieldDescription`, `FieldError` come from
`apps/web/src/components/ui/field.tsx`. There is no multi-select primitive; a
checkbox group of twelve is clearer than a combobox for a closed set this size.

- Funding stage: `<FieldSet>` with `<FieldLegend variant="label">` "Funding
  stage" and a `FieldDescription` hint. Twelve `<label>` + `<Checkbox>` pairs in
  `grid grid-cols-2 gap-2 sm:grid-cols-3`. The checkboxes are controlled by
  `useState<ReadonlySet<SourcingChecklistFundingStage>>` seeded from
  `predicate.fundingStages ?? []` and carry no `name`. One
  `<input type="hidden" name="fundingStages" value={ordered.join(",")} />`
  posts the selection in contract order (F5). None ticked posts `""` = any
  stage = `null`.
- Headcount: two `<Input type="number" inputMode="numeric" min={1} step={1}>`
  named `minHeadcount` / `maxHeadcount`, `defaultValue={predicate.x ?? ""}`,
  placeholder "Any size", in the existing two-column grid. Empty = no limit =
  `null`.
- Range check: `onSubmit` on the form reads the two values; if both are set and
  min > max it calls `event.preventDefault()`, sets a local error flag, and the
  form renders `<FieldError id={`${definition.id}-headcount-error`}>` with
  `headcountRangeError`; both inputs get `aria-invalid` and
  `aria-describedby`. The flag clears on the next change to either input.
- "Measured" select: label changes from "Growth measured" to "Measured" with a
  `FieldDescription` (`measuredHint`, "Applies to stage, size and growth.
  Results mark any figure read as of today."), because the field now governs
  stage and size too. The hint does not promise that a stage falls back to
  today's (decision R9).
- F4 fix: replace each checkbox + hidden-input + `document.getElementById`
  pair with `<Checkbox name="notAcquired" value="true" uncheckedValue="false" defaultChecked={…} />`
  (Base UI 1.7 posts `uncheckedValue` through its own hidden input). Write the
  failing test first (step 1).

**Action** (`sourcing-actions.ts`). `tuningDefinitionSchema` and
`tuningDefinitionKeys` gain three keys:

```ts
const headcountFieldSchema = z.union([
  z.literal(""),
  z.string().regex(/^[1-9][0-9]{0,6}$/u),
]);
const fundingStagesFieldSchema = z.union([
  z.literal(""),
  z
    .string()
    .max(160)
    .refine((value) => {
      const parts = value.split(",");
      return (
        new Set(parts).size === parts.length &&
        parts.every((part) =>
          (sourcingChecklistFundingStages as readonly string[]).includes(part),
        )
      );
    }),
]);
// .extend({ fundingStages, maxHeadcount, minHeadcount }).strict()
//   .refine(min/max both set → Number(min) <= Number(max))
```

Mapping into the edit: `fundingStages: "" → null`, otherwise the posted stages
re-ordered to contract order; `minHeadcount` / `maxHeadcount`: `"" → null`,
otherwise `Number(…)`. The edit still goes through
`saveSourcingChecklistTuning` → `replaceSourcingChecklistDefinition`, which
re-parses the whole spec (the contract's own `min <= max` and uniqueness checks
are the authority), appends one `human_edit` version and, when the newest
completed run is a checklist lineage, requests the rescore in the same
transaction. Nothing else changes in that path.

**Application** (`sourcing-workspace.ts`).
`SourcingChecklistDefinitionEditablePredicate` becomes the full predicate
(`SourcingChecklistDefinition["predicate"]`, nine fields, all required) and its
comment is rewritten; the merge in `replaceSourcingChecklistDefinition` stays
(harmless, and it keeps any future field safe). T1's test that passes six
fields is updated to pass nine.

### D3. Results: Why chips

`WhyChips` stays evidence-driven (F10). The badge keeps `{label} · {status}`
(plus the existing inline growth, untouched). New figures go in a caption line
under the badge (decision R2), the pattern the judged-requirement sentence
already uses, because one badge cannot wrap (F11) and a stage, a headcount and
a growth figure do not fit one line at 375 px:

```tsx
<li className="max-w-full space-y-0.5" key={item.id}>
  <Badge variant={whyBadgeVariant[item.status]}>{text}</Badge>
  {details.length === 0 ? null : (
    <p className="type-caption text-muted-foreground">{details.join(" · ")}</p>
  )}
</li>
```

`details` comes from one pure helper in the same file,
`whyDetails(t, evidence, currentYear): string[]`. It reads evidence keys only,
never the rule kind; it renders a figure only when that figure's key is
non-null; and it never adds a "while there" / "today" suffix the evidence does
not vouch for (decision R8). `WhyChips` computes `currentYear` once as
`new Date().getUTCFullYear()`, the way the card already reads the clock for the
safe-narrowing chip. Fixed order:

| Order | Detail     | Evidence keys read                                        | Text                                                                                                         | Message key                                                                   |
| ----- | ---------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| 1     | Stage      | `companyStage`, `stageMeasured`                           | "Series C while there" (`while_there`), "Series C today" (`today`), "Series C" (`stageMeasured` null)        | `results.why.stageWhileThere`, `stageToday`, `checklist.definitions.stages.*` |
| 2     | Headcount  | `companyHeadcount`, `stageMeasured`                       | "120 people while there" (`while_there`), "120 people today" (`today`), "120 people" (`stageMeasured` null)  | `results.why.headcountWhileThere`, `headcountToday`, `headcount`              |
| 3     | Age        | `estimatedAge`, `ageBasis`, `truncated`, `graduationYear` | See the age table                                                                                            | `results.why.age*`                                                            |
| 4     | Graduation | `graduationYear`, only when `estimatedAge` is null        | "Graduated 2023" when the year is this year or earlier; "Graduates 2028" when it is later than `currentYear` | `results.why.graduated`, `graduates`                                          |
| 5     | Gender     | `inferredGender`                                          | "Likely female · from first name" / "Likely male · from first name"                                          | `results.why.genderFemale`, `genderMale`                                      |

**T4's evidence rule (final; section 4.10 of
`docs/plans/people-company-attributes/pro-311-t4-company-stage-size.md`).**
`stageMeasured` is the provenance of the stage and size figures actually
written. A figure is written only if its own provenance equals `stageMeasured`;
the other is null. When stage and headcount provenance differ, the failing
operand's figure and provenance are kept if exactly one of the two failed, and
`while_there` wins otherwise. An unverified requirement carries none of the
three keys.

| Stage / headcount as evaluated by T4             | `companyStage` | `companyHeadcount` | `stageMeasured` | Caption                                         |
| ------------------------------------------------ | -------------- | ------------------ | --------------- | ----------------------------------------------- |
| Same provenance for both                         | written        | written            | that provenance | "Series C while there · 120 people while there" |
| Stage while there (pass), headcount today (pass) | written        | null               | `while_there`   | "Series C while there"                          |
| Stage while there (pass), headcount today (fail) | null           | written            | `today`         | "120 people today"                              |
| Stage while there (fail), headcount today (any)  | written        | null               | `while_there`   | "Series C while there"                          |
| Only one of the two is required or decided       | only that one  | only that one      | its provenance  | the one figure with its label                   |
| Unverified                                       | null           | null               | null            | none                                            |

So the one label is true for every non-null figure. The helper renders each
non-null figure with the `stageMeasured` suffix and nothing for a null one; it
does not reproduce T4's selection logic. A non-null figure with `stageMeasured`
null is outside T4's contract and renders bare ("Series C", "120 people"), so
the helper still never claims a provenance it was not given.

Also from T4: a past stint whose stage cannot be read is unverified ("Not
known"); today's stage decides only when the stint has no end date or today's
stage is undated. A headcount for a past stint with no history is still decided
on today's figure, labelled `today`.

Age table. The first matching row wins. Years are passed as strings so they
are never digit-grouped.

| #   | Condition                                                                       | Text                                | Key                      |
| --- | ------------------------------------------------------------------------------- | ----------------------------------- | ------------------------ |
| 1   | `truncated === true` and `ageBasis === "first_job"` (T2's lower bound)          | "at least 29 · from first job"      | `ageAtLeastFromFirstJob` |
| 2   | `ageBasis` is `degree_start` or `degree_end`, `graduationYear` <= `currentYear` | "about 24 · graduated 2024"         | `ageGraduated`           |
| 3   | `ageBasis` is `degree_start` or `degree_end`, `graduationYear` > `currentYear`  | "about 20 · graduates 2028"         | `ageGraduates`           |
| 4   | `ageBasis` is `degree_start` or `degree_end`, `graduationYear` null             | "about 24 · from degree dates"      | `ageFromDegree`          |
| 5   | `ageBasis === "high_school"`                                                    | "about 24 · from high school dates" | `ageFromHighSchool`      |
| 6   | `ageBasis === "first_job"`                                                      | "about 29 · from first job"         | `ageFromFirstJob`        |
| 7   | `ageBasis` null                                                                 | "about 24"                          | `age`                    |

T2 never writes `graduationYear` on an age requirement, so a plain age chip
reads row 4, 5, 6 or 1. Rows 2 and 3 apply only when one requirement's
evidence carries both keys.

Chip by requirement kind and status. "Badge" is the pill; "Caption" is the
line under it. `{L}` is the requirement label from the current version, or the
raw id when the version has moved on (unchanged).

| Kind                                  | Status             | Badge                                          | Caption                                                                                                                                                                                                                    |
| ------------------------------------- | ------------------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `estimated_age`                       | pass / near / fail | `{L} · Met` / `Near` / `Not met`               | "about 24 · from degree dates", "… from high school dates" or "… from first job"                                                                                                                                           |
| `estimated_age`                       | unverified         | `{L} · Not known`                              | none when there are no dates; "at least 29 · from first job" when T2 wrote a lower bound                                                                                                                                   |
| `years_since_graduation`              | pass / near / fail | `{L} · Met` / `Near` / `Not met`               | "Graduated 2023"; a current student reads "Graduates 2028"                                                                                                                                                                 |
| `years_since_graduation`              | unverified         | `{L} · Not known`                              | none                                                                                                                                                                                                                       |
| `inferred_gender`                     | pass               | `{L} · Met`                                    | "Likely female · from first name" (the person's inferred value, which equals the required one)                                                                                                                             |
| `inferred_gender`                     | fail               | `{L} · Not met`                                | "Likely male · from first name" (the person's inferred value)                                                                                                                                                              |
| `inferred_gender`                     | unverified         | `{L} · Not known`                              | none (ambiguous or unknown name: `inferredGender` null). Never `near`                                                                                                                                                      |
| `employer_definition` (stage/size)    | pass / near / fail | `{L} · Met` etc., plus inline growth if set    | Whichever of the two figures is written, each with the `stageMeasured` label: "Series C while there · 120 people while there", "Series C today · 120 people today", "Series C while there" alone, "120 people today" alone |
| `employer_definition`                 | unverified         | `{L} · Not known`                              | none: T4 writes `definitionId` only. A past stint whose stage cannot be read is this row (R9)                                                                                                                              |
| `years_of_experience` and older kinds | any                | unchanged, except unverified reads "Not known" | none                                                                                                                                                                                                                       |
| `judgement`                           | judged             | `{L} · {verdict}` (unchanged)                  | the judge's sentence (unchanged)                                                                                                                                                                                           |
| `judgement`                           | pending            | `{L} · Scoring…` or `Not judged` (unchanged)   | none                                                                                                                                                                                                                       |
| any, row awaiting judgement           | no evidence yet    | one "Scoring…" chip (unchanged)                | none                                                                                                                                                                                                                       |
| any, evidence stored as v1-v3         | any                | as its status; new keys are null (F12)         | none; v2/v3 growth still shows inline                                                                                                                                                                                      |

`pending_judgement` never applies to the new kinds; they are code-checked. A
group rule's evidence can carry more than one figure; every non-null one is
shown in the fixed order. Honesty rules: the gender text is never shown without
"Likely" and "from first name"; the age text never without "about" or "at
least"; a stage or headcount figure never carries "while there" or "today"
unless `stageMeasured` says so.

"Not known" replaces "Unverified" for every kind by changing the one key
`results.why.unverified` (decision R1). One existing unit assertion changes; no
e2e asserts the old word.

### D4. Copy

All under `Product.Role.sourcing` in `apps/web/messages/en.json`.

Changed:

| Key                                            | From                           | To                     |
| ---------------------------------------------- | ------------------------------ | ---------------------- |
| `results.why.unverified`                       | "Unverified"                   | "Not known"            |
| `checklist.definitions.fields.measured`        | "Growth measured"              | "Measured"             |
| `checklist.definitions.predicate.foundedAfter` | "founded after {year, number}" | "founded after {year}" |

New:

| Key                                                  | English                                                                                                                           |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `checklist.rule.withMinMonths`                       | `{rule} for at least {months, plural, one {# month} other {# months}}`                                                            |
| `checklist.rule.withMinYears`                        | `{rule} for at least {years, plural, one {# year} other {# years}}`                                                               |
| `checklist.inference.estimatedBadge`                 | `Estimated`                                                                                                                       |
| `checklist.inference.estimatedNote`                  | `Age is estimated from education dates, or from the first job when there are none. It can be off by 2–4 years.`                   |
| `checklist.inference.genderBadge`                    | `Inferred from first name`                                                                                                        |
| `checklist.inference.genderNote`                     | `Gender is inferred from the first name. Ambiguous or unfamiliar names read as Not known, and coverage is uneven outside the US.` |
| `checklist.allowanceEditor.minLabelYears`            | `Min (yr)`                                                                                                                        |
| `checklist.allowanceEditor.maxLabelYears`            | `Max (yr)`                                                                                                                        |
| `checklist.definitions.fields.fundingStages`         | `Funding stage`                                                                                                                   |
| `checklist.definitions.fields.fundingStagesHint`     | `Any of the ticked stages. Leave all unticked for any stage.`                                                                     |
| `checklist.definitions.fields.minHeadcount`          | `Minimum headcount`                                                                                                               |
| `checklist.definitions.fields.maxHeadcount`          | `Maximum headcount`                                                                                                               |
| `checklist.definitions.fields.headcountPlaceholder`  | `Any size`                                                                                                                        |
| `checklist.definitions.fields.headcountRangeError`   | `Minimum headcount can't be more than the maximum.`                                                                               |
| `checklist.definitions.fields.measuredHint`          | `Applies to stage, size and growth. Results mark any figure read as of today.`                                                    |
| `checklist.definitions.stages.pre_seed`              | `Pre-seed`                                                                                                                        |
| `checklist.definitions.stages.seed`                  | `Seed`                                                                                                                            |
| `checklist.definitions.stages.series_a` … `series_h` | `Series A`, `Series B`, `Series C`, `Series D`, `Series E`, `Series F`, `Series G`, `Series H`                                    |
| `checklist.definitions.stages.growth`                | `Growth`                                                                                                                          |
| `checklist.definitions.stages.ipo`                   | `IPO`                                                                                                                             |
| `checklist.definitions.predicate.fundingStages`      | `{stages} stage`                                                                                                                  |
| `checklist.definitions.predicate.headcountBoth`      | `{min, number}–{max, number} people`                                                                                              |
| `checklist.definitions.predicate.headcountMin`       | `at least {min, number} people`                                                                                                   |
| `checklist.definitions.predicate.headcountMax`       | `at most {max, number} people`                                                                                                    |
| `checklist.definitions.predicate.measuredOnly`       | `measured {measured}`                                                                                                             |
| `results.why.age`                                    | `about {age, number}`                                                                                                             |
| `results.why.ageGraduated`                           | `about {age, number} · graduated {year}`                                                                                          |
| `results.why.ageGraduates`                           | `about {age, number} · graduates {year}`                                                                                          |
| `results.why.ageFromDegree`                          | `about {age, number} · from degree dates`                                                                                         |
| `results.why.ageFromHighSchool`                      | `about {age, number} · from high school dates`                                                                                    |
| `results.why.ageFromFirstJob`                        | `about {age, number} · from first job`                                                                                            |
| `results.why.ageAtLeastFromFirstJob`                 | `at least {age, number} · from first job`                                                                                         |
| `results.why.graduated`                              | `Graduated {year}`                                                                                                                |
| `results.why.graduates`                              | `Graduates {year}`                                                                                                                |
| `results.why.genderFemale`                           | `Likely female · from first name`                                                                                                 |
| `results.why.genderMale`                             | `Likely male · from first name`                                                                                                   |
| `results.why.stageWhileThere`                        | `{stage} while there`                                                                                                             |
| `results.why.stageToday`                             | `{stage} today`                                                                                                                   |
| `results.why.headcount`                              | `{count, number} people`                                                                                                          |
| `results.why.headcountWhileThere`                    | `{count, number} people while there`                                                                                              |
| `results.why.headcountToday`                         | `{count, number} people today`                                                                                                    |

Placement, to keep the JSON merge mechanical: `checklist.inference` is a new
object inserted between `judgementSurvivorsNote` and `requirementPassedCount`;
`checklist.definitions.stages` is inserted after `definitions.measured`;
everything else is appended at the end of its existing object. T6 does not
touch `checklist.origin`, `checklist.narrowing` or `strategy.*` (T5's).

Every new key must be rendered by a literal or template `t()` call or a
literal lookup table in the same file (F15), or the catalogue test fails.

### D5. Design-system compliance

- Colour: `Badge` variants `info`, `outline`, `success`, `warning`,
  `destructive`; `text-muted-foreground`; `text-destructive` through
  `FieldError`. No literal, palette or arbitrary colour.
- Type: `type-body`, `type-caption`, `type-label` only.
- Responsive: stage grid is two columns at phone width, three from `sm`;
  headcount inputs join the existing `sm:grid-cols-2` grid; Why captions wrap.
- States: form pending ("Saving…", inputs disabled as today), success alert
  survives collapse (existing), server error alert (existing), client range
  error, empty stage selection = any stage. No new animation, so reduced motion
  is unaffected. No loading state changes: both cards keep their Suspense
  boundaries.

### D6. Ownership split with T5

T5 adds one derived pool chip, an age ceiling ("Up to N years of experience ·
safe narrowing"). It derives nothing from graduation and is implemented after
T2, stacked on it. On `main` every derived chip is rendered as a current-role
start date (F14), so T5 branches on `chip.field`. The split below is settled.

| Owner | Files and regions                                                                                                                                                                                                                                                                                                                              |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T5    | `sourcing-search-compiler.ts`; `sourcing-view-model.ts` chip view; `sourcing-checklist.tsx` lines 63-221 (`chipLabel`, `describeSafeNarrowingChipText`, `FilterChip`); `en.json` `checklist.narrowing.*`, `checklist.origin.*`, `strategy.*`; the derived-chip tests (`sourcing-checklist.test.tsx` near line 418; e2e origin/narrowing cases) |
| T6    | `sourcing-checklist.tsx` from line 238 down plus the constant at line 54; `sourcing-results.tsx` lines 150-258; `en.json` `checklist.rule.*`, `checklist.inference.*`, `checklist.allowanceEditor.*`, `checklist.definitions.*`, `results.why.*`                                                                                               |

T6 does not edit `sourcing-view-model.ts` at all.

## Proving the UI while T2-T4 are unmerged

On `main` the evaluator can only produce "Not known" for the new kinds, and a
row with two or more such requirements is Hidden (F9). Three layers:

1. **Component tests carry the full matrix.** `sourcing-results.test.tsx` and
   `sourcing-checklist.test.tsx` take plain view data, so every populated chip
   and every form state is proven there with hand-built v4 evidence. This is
   the primary proof and does not depend on any sibling.
2. **Browser, real evaluator, cases chosen to hold before and after T2-T4.**
   - Card rendering, badges, helper text, definition edit: no evaluator
     involved.
   - "Tunes and re-checks" on the `years` unit with a real band change, using
     `years_of_experience`, which `main` already evaluates: one person with 8
     years (Match) and one with 3 years against "at least 5 years" (Hidden at
     the default 1-year tolerance). Raising "Min (yr)" from 1 to 5 saves
     version 2, triggers the rescore, and `settleSourcingRescore` (real
     evaluator) reports "Re-checked 2 people: 1 still match, 1 near-misses · 0
     credits". T2 keeps this arithmetic: it adds the `years` evidence figure,
     and its truncated-history rule does not apply to these two profiles, which
     carry complete histories.
   - "Not known": a single `estimated_age` requirement and a profile with no
     school or job dates. Near-miss with "Under 25 · Not known" on `main`, and
     still unverified after T2 by T2's own acceptance. Tuning its "Max (yr)"
     shows "Version 2 saved · re-checking scanned people." and the rescore
     reports one near-miss at 0 credits.
3. **Browser, injected evidence, for the populated chips only.**
   `settleQueuedSourcingRun` gains an optional fourth parameter,
   `evidenceOverrides?: ReadonlyMap<number, { band: "match" | "near_miss"; checklistEvidence: SourcingChecklistEvidence }>`
   keyed by `providerRank`. When present for a row it replaces the evaluator's
   band and evidence before the unchanged `persist_sourcing_run_chunk` call
   (F13); each override is parsed with `sourcingChecklistEvidenceV4Schema`
   first so a contract change fails the fixture loudly. The doc comment says it
   stands in for evaluators that are not merged and names the follow-up. These
   cases give the real page, phone width, dark mode and axe over populated
   chips, and stay valid whatever order the siblings merge in, because the
   override wins.

**Decision R6: T6 merges independently of T2-T5.** Nothing in it depends on
sibling code, and none of its assertions is invalidated by a sibling merging
first or later.

### Handoff to T7 (PRO-314), first step

Text for PRO-314. Do this once T2, T3 and T4 are on `main`, before the prompt
work:

> **Replace T6's injected checklist evidence with real evaluation.**
>
> 1. In `apps/web/e2e/sourcing-fixture.ts`, delete the `evidenceOverrides`
>    parameter of `settleQueuedSourcingRun`, the lines in its `scoredRows` map
>    that apply it, and its doc comment. In
>    `apps/web/e2e/sourcing-checklist.spec.ts`, delete
>    `attributeEvidenceOverrides`.
> 2. Give `attributeRows` real profiles so the real evaluator produces the
>    same chips: `profileSchemaVersion: 3`; a `schools` entry with a bachelor's
>    `degree` and year-precision `startDate` / `endDate`; a `fullName` whose
>    first name T3's table decides as female (reuse a name from T3's own
>    tests); a second Match row that is a current student (degree end year two
>    years ahead); a Near-miss row whose only dated fact is a first job; and
>    employment at a company id present in a `companyFacts` map built to T4's
>    `CompanyFactsView` (a Series C round announced before the stint ends,
>    headcount history at the stint midpoint). Pass that map to
>    `settleQueuedSourcingRun`. Compute expected ages and years from the clock,
>    as the spec's `monthsAgo` helper does.
> 3. Keep the three cases "Shows the figures each requirement was decided on",
>    "Card and populated chips at phone width" and "Card and populated chips in
>    dark mode" with their assertions. They must pass with no override.
> 4. Add a case: raising an `estimated_age` requirement's "Max (yr)" moves a
>    person from Hidden to Near-miss after `settleSourcingRescore`, and the Run
>    card reads "Re-checked … · 0 credits".
> 5. Add a case: a current stint at a company with no round history reads
>    "Series C today"; a past stint whose stage cannot be read reads
>    "{label} · Not known" with no stage figure.
> 6. Add a case with differing provenance (stage read while there, headcount
>    known only as of today, both passing): the chip shows the stage alone,
>    "Series C while there", and no headcount.
> 7. Update the T6 paragraph in `AGENTS.md` if any chip text changed.
>
> Validation: `pnpm build:test && pnpm --filter @provena/web exec playwright test e2e/sourcing-checklist.spec.ts`
> (needs the local stack), then `pnpm check`.

## Implementation steps

Run each narrow command before moving on. `W` = `pnpm --filter @provena/web exec vitest run`.

1. **Reproduce F4.** In `sourcing-checklist.test.tsx`, beside the existing
   definition test (~line 680): open the edit form, tick "Not acquired",
   submit, and assert the posted `FormData` has `notAcquired === "true"` and no
   `notAcquiredCheckbox` key. It must fail at this point. If it passes, stop
   and report to the coordinator before touching the form; the fix in step 6
   is only applied to a reproduced defect.
   `W src/features/roles/components/sourcing/sourcing-checklist.test.tsx`
2. **Application.** `packages/application/src/sourcing-workspace.ts`: widen
   the editable predicate type (lines 1388-1399), update the merge comment
   (1428-1430), change the `not_allowed` guard (1466-1472). Tests go inside
   T1's existing `describe("PRO-308 stored audit text and the definition-edit merge")`
   block in `packages/application/test/sourcing-workspace.test.ts`, not at the
   end of the file.
   `pnpm --filter @provena/application exec vitest run test/sourcing-workspace.test.ts`
3. **Action.** `apps/web/src/features/roles/sourcing-actions.ts` lines 284-383
   and 451-467; tests in `sourcing-actions.test.ts` inside
   `describe("saveSourcingChecklistTuningAction")`.
   `W src/features/roles/sourcing-actions.test.ts`
4. **Copy.** Add and change the keys in D4. (The catalogue test fails until
   steps 5-7 render them; that is expected.)
5. **Checklist card: requirement rows.** D1.
   `W src/features/roles/components/sourcing/sourcing-checklist.test.tsx`
6. **Checklist card: definitions.** D2, including the F4 fix; step 1's test now
   passes. Same command.
7. **Results.** D3. `W src/features/roles/components/sourcing/sourcing-results.test.tsx`
8. **View-model pass-through tests** (no source change).
   `W src/features/roles/sourcing-view-model.test.ts`, then
   `W src/i18n` for the catalogue tests.
9. **Browser.** Fixture override and new cases (test plan below).
   Needs the local stack; see Validation.
10. **Docs.** Paragraphs below. `pnpm exec prettier --check AGENTS.md README.md`.
11. **Gates.** `pnpm check`; then, with the stack, `pnpm local:setup` and
    `pnpm test:e2e`.

## Test plan

**`packages/application/test/sourcing-workspace.test.ts`**

- A definition edit carrying stages and headcount stores them; one carrying
  `null` for all three clears them (replaces T1's six-field test).
- An edit with `minHeadcount > maxHeadcount` is `sourcing_workspace_invalid_spec`
  and the port is not called.
- An allowance edit on an `inferred_gender` requirement is
  `sourcing_workspace_invalid_spec`; on an `estimated_age` requirement it saves
  `{min: null, max: 3}` and the audit text reads "(±+3yr)".

**`apps/web/src/features/roles/sourcing-actions.test.ts`**

- The existing "saves a definition edit" form gains `fundingStages: ""`,
  `minHeadcount: ""`, `maxHeadcount: ""` and still expects three nulls.
- `fundingStages: "series_c,seed"`, `minHeadcount: "50"`, `maxHeadcount: "200"`
  reaches the port as `["seed", "series_c"]`, 50, 200.
- `it.each` refusals, all `invalid-request` with `createDatabase` not called:
  unknown stage, duplicate stage, trailing comma, `minHeadcount: "0"`,
  `"-5"`, `"1.5"`, eight digits, min greater than max, a missing new key, an
  extra key, a repeated `fundingStages` entry.
- A `years` allowance edit (`allowanceMax: "3"`) on an `estimated_age`
  requirement is saved with `{max: 3, min: null}`; `allowanceMax: "121"` is
  refused.

**`apps/web/src/features/roles/sourcing-view-model.test.ts`** (verification only)

- `toSourcingChecklistDefinitionsView` passes `fundingStages`, `minHeadcount`,
  `maxHeadcount` through unchanged.
- An `employer_definition` rule with `minMonths: 36` passes through with unit
  `points`.

**`sourcing-checklist.test.tsx`** (new cases beside T1's PRO-308 block and the
existing definition test; do not append at the end of the file)

- Age row: "Estimated" badge and the estimate note; no gender badge.
- Gender row: "Inferred from first name" badge and note; no stepper; no
  allowance text even if `allowanceMinMonths` is set.
- Graduation row: no inference badge.
- A group rule containing an age predicate still shows the badge.
- `minMonths: 36` reads "… for at least 3 years"; `minMonths: 18` reads "… for
  at least 18 months"; `null` is unchanged.
- "At most 25 years old": only "Max (yr)" renders, labelled, with
  `aria-describedby` pointing at the estimate note; increment posts
  `allowanceMax: "3"`, `allowanceMin: ""`.
- A 21-25 age rule shows both "Min (yr)" and "Max (yr)". A years-of-experience
  rule no longer shows "Min (mo)".
- A two-sided months rule still shows "Min (mo)" and "Max (mo)" (existing test
  unchanged); a `points` row is unchanged.
- The years stepper will not go above 10.
- Predicate text: stage only; stage and both headcounts with growth 0
  ("Series C stage · 50–200 people · measured while there"); headcount min
  only; growth above 0 keeps today's text; "founded after 2015" has no comma.
- Edit form: twelve labelled stage checkboxes inside a group named "Funding
  stage", pre-ticked from the predicate; ticking two and saving posts
  `fundingStages` in contract order; unticking all posts `""`.
- Headcount inputs are labelled and prefilled; clearing posts `""`.
- Min 500 / max 50: the action is not called, the error text is shown, both
  inputs are `aria-invalid`; fixing a value clears it.
- F4: step 1's test, and the same for "Not public"; unticked posts `"false"`.

**`sourcing-results.test.tsx`** (inside the existing checklist-runs block; one
small `evidenceDetail(overrides)` helper local to the new block)

- One case per row of the helper table and of the age table in D3: every age
  row including the lower bound ("at least 29 · from first job"), "Graduated
  2020" and "Graduates 2099" (far years, so the clock does not matter), the
  combined "about 24 · graduated 2020" and "about 20 · graduates 2099", both
  genders on pass and on fail, a stage and a headcount together with
  `stageMeasured` `while_there` and `today`, a stage alone and a headcount
  alone with each label (T4's differing-provenance rows), both figures with
  `stageMeasured` null (bare "Series C · 120 people"), all three null (no
  caption), and a stage beside inline growth.
- Unverified reads "{label} · Not known" with no caption (updates the existing
  "Unverified" assertion at line 653).
- An all-null v4 detail (what an upgraded v1-v3 row looks like) renders the
  badge only; a growth-only detail renders exactly today's text.
- A detail carrying both an age and a gender figure renders both in order.
- Judged and pending chips are unchanged.

**`apps/web/e2e/sourcing-checklist.spec.ts`** (new `test.describe` blocks
appended after the S6 blocks; new spec constants placed directly above them,
not near `companyDefinitionFacts`, which T4 edits)

| Case                                                                               | Evaluator | Viewport / theme      | Asserts                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------- | --------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Renders age, graduation, gender and stage requirements with badges and helper text | none      | desktop, light        | Rule lines, both badges, both notes, "for at least 3 years", predicate text, no stepper on gender, axe                                                                                                                                                                                                                   |
| Edits a definition's stage and headcount with the keyboard                         | none      | desktop, light        | Tab to "Series D", Space, type max headcount, Enter; "Version 2 saved"; new predicate text; survives reload; then untick all and clear headcount → version 3; ticking "Not acquired" saves                                                                                                                               |
| Refuses an inverted headcount range                                                | none      | desktop, light        | Error text, no POST, no new version                                                                                                                                                                                                                                                                                      |
| Tunes a years allowance and re-checks at zero cost                                 | real      | desktop, light        | The `years_of_experience` Hidden → Near-miss case above                                                                                                                                                                                                                                                                  |
| An age requirement with no dates reads Not known and re-checks                     | real      | desktop, light        | "Under 25 · Not known" on the Near misses tab; allowance save; rescore line                                                                                                                                                                                                                                              |
| Shows the figures each requirement was decided on                                  | injected  | desktop, light        | Matches, first row: "about 24 · from degree dates", "Graduated {this year - 2}", "Likely female · from first name", "Series C while there · 120 people while there". Matches, second row (a current student): "Graduates {this year + 2}". Near misses: "about 27 · from first job", "Series C today · 120 people today" |
| Card and populated chips at phone width                                            | injected  | 375 × 812             | No horizontal overflow; axe; edit form open with the stage grid                                                                                                                                                                                                                                                          |
| Card and populated chips in dark mode                                              | injected  | `colorScheme: "dark"` | axe (contrast) on badges, notes, captions                                                                                                                                                                                                                                                                                |

Names, so the T7 handoff can refer to them: the new blocks sit under
`test.describe("people and company attribute requirements (T6, PRO-313)")` and
its phone-width and dark-mode siblings; the constants are `attributesSpec`
(age at most 25, graduated within 5 years, gender female, an
`employer_definition` with `minMonths: 36` on a "Series C company" definition),
`attributeRows`, `attributeEvidenceOverrides`, `yearsRescoreSpec` and
`ageUnknownSpec`. `attributeEvidenceOverrides` mirrors the sibling contracts:
an age requirement carries `estimatedAge` and `ageBasis` only, a graduation
requirement `graduationYear` only, a gender requirement `inferredGender` only,
a stage requirement `companyStage`, `companyHeadcount`, `stageMeasured` and
`definitionId`, with both figures sharing one provenance as T4's table
requires (both `while_there` on the Match row, both `today` on the Near-miss
row).

**`apps/web/e2e/sourcing-fixture.ts`**: only `settleQueuedSourcingRun`'s
signature and its `scoredRows` map (lines 1099-1140) change.

## Files touched and conflict hot spots

| File                                                                     | Region                                    | Also touched by                                   | Rule                                               |
| ------------------------------------------------------------------------ | ----------------------------------------- | ------------------------------------------------- | -------------------------------------------------- |
| `apps/web/src/features/roles/components/sourcing/sourcing-checklist.tsx` | line 54; 238 to end                       | T5 (lines 63-221)                                 | Disjoint regions; do not reformat the file         |
| `…/sourcing/sourcing-checklist.test.tsx`                                 | beside T1's block (~255-340) and ~680-735 | T5 (derived-chip test ~418)                       | Insert in place, never at end of file              |
| `…/sourcing/sourcing-results.tsx`                                        | 150-258                                   | none expected                                     |                                                    |
| `…/sourcing/sourcing-results.test.tsx`                                   | checklist-runs block; line 653            | none expected                                     |                                                    |
| `apps/web/messages/en.json`                                              | keys in D4                                | T5 (`checklist.narrowing`, `strategy.*`)          | Placement rule in D4                               |
| `apps/web/src/features/roles/sourcing-actions.ts`                        | 284-383, 451-467                          | none expected                                     |                                                    |
| `apps/web/src/features/roles/sourcing-actions.test.ts`                   | tuning describe                           | none expected                                     |                                                    |
| `apps/web/src/features/roles/sourcing-view-model.test.ts`                | new cases in the checklist-views describe | T5 (chip cases)                                   | Insert beside T1's PRO-308 case                    |
| `packages/application/src/sourcing-workspace.ts`                         | 1388-1399, 1428-1430, 1466-1472           | T5 (reads save paths, may add tests)              | Three small hunks                                  |
| `packages/application/test/sourcing-workspace.test.ts`                   | inside T1's describe (~1504-1612)         | T5                                                | Do not append at end of file                       |
| `apps/web/e2e/sourcing-fixture.ts`                                       | 1099-1140                                 | T4 (company-facts shape); T2, T3 (profile fields) | One optional parameter; no other edits             |
| `apps/web/e2e/sourcing-checklist.spec.ts`                                | appended blocks                           | T4 (lines 261-348)                                | Append only                                        |
| `AGENTS.md`, `README.md`                                                 | one standalone paragraph each             | T2-T5, T7                                         | Exact text below; insert, do not rewrap neighbours |

Not touched: `packages/contracts`, `packages/database`, `packages/domain`,
`supabase/`, `sourcing-view-model.ts`, `sourcing-results-view-model.ts`,
`sourcing-results-data.ts`, `apps/workflows`.

## Migration, schema floor and prompt drift

None. No SQL, no `schema-compatibility.ts` change, no prompt migration
(`20261004020000` stays unused by T6), no Prisma projection change. The strict
chat JSON schema is generated from `packages/contracts`, which T6 does not
edit.

## Documentation changes

`AGENTS.md`: insert as its own paragraph immediately before "Verify this
boundary in the code and `README.md`":

> The Sourcing tab renders and tunes the people-and-company attribute
> requirements (T6, PRO-313). On the Checklist card an estimated-age
> requirement carries an "Estimated" badge and a gender requirement an
> "Inferred from first name" badge, each with one line saying how the value is
> derived; a years-unit allowance (years of experience, estimated age, years
> since graduation) has its own "Min (yr)" / "Max (yr)" stepper, shown only for
> the bound the rule sets; a gender requirement has no allowance and
> `setSourcingChecklistAllowance` refuses one; an `employer_definition` rule
> names its minimum stint. The definition edit form adds a funding-stage
> checkbox group and minimum and maximum headcount, posted through the same
> strict `saveSourcingChecklistTuningAction` (`fundingStages` as one
> comma-joined field) and saved by `replaceSourcingChecklistDefinition`, so an
> edit appends a `human_edit` version and requests the zero-cost rescore like
> any other tuning edit. In the results table a requirement's Why chip keeps
> its status as a word, an unverified requirement reads "Not known", and the
> figure it was decided on sits beneath the chip: "about 24 · from degree
> dates", "Graduated 2023", "Graduates 2028", "Likely female · from first
> name", "Series C while there", "120 people today". The chips render whatever
> checklist evidence v4 carries and compute nothing: a figure appears only when
> its evidence key is set, and a stage or headcount carries the evidence's own
> "while there" or "today" label. A row stored with older evidence shows no
> figure. This slice added no migration, prompt version or provider call.

`README.md`: insert as its own paragraph after the paragraph that ends with the
prompt v15 sentence (near line 1560):

> The Checklist card labels an estimated-age requirement "Estimated" and a
> gender requirement "Inferred from first name", tunes years-unit allowances,
> and edits a company definition's funding stages and headcount range; the
> results table's Why chips show the estimate or inference each requirement was
> decided on and read "Not known" when it could not be checked (PRO-313).

`docs/plans/people-company-attributes/` gets no other file from T6; the
project plan lands with T7.

## Validation

| Command                                                                                                                            | Needs the local Supabase stack | Proves                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------- |
| `pnpm --filter @provena/application exec vitest run test/sourcing-workspace.test.ts`                                               | No                             | Edit and refusal rules                                          |
| `pnpm --filter @provena/web exec vitest run src/features/roles src/i18n`                                                           | No                             | Components, action, view model, catalogue                       |
| `pnpm exec tsx --test scripts/database/sourcing-chat-prompt-schema-drift.test.ts`                                                  | No                             | Prompt schema untouched                                         |
| `pnpm check`                                                                                                                       | No                             | Format, lint, dependency-cruiser, types, all unit tests, builds |
| `pnpm local:setup`                                                                                                                 | **Yes** (resets local data)    | Prepares logins for the browser suite                           |
| `pnpm build:test && pnpm --filter @provena/web exec playwright test e2e/sourcing-checklist.spec.ts`                                | **Yes**                        | The narrow run for this ticket's spec                           |
| `pnpm --filter @provena/web exec playwright test e2e/sourcing-lineage.spec.ts e2e/sourcing-scan.spec.ts e2e/sourcing-chat.spec.ts` | **Yes**                        | Neighbours that share the card and fixture                      |
| `pnpm test:e2e`                                                                                                                    | **Yes**                        | Full browser matrix before handoff                              |

Only one stack runs across all worktrees: serialize the four **Yes** rows with
the sibling tickets, and run `pnpm local:setup` immediately before them.
`pnpm check:database:core` and `pnpm check:foundation` are not required (no
database object or background job changes).

Use Node `24.19.0`. On the planning machine the shell default was Node 20,
under which `pnpm` 11 fails before running anything (`node:sqlite` missing);
put `~/.nvm/versions/node/v24.19.0/bin` first on `PATH`.

### Visual evidence for the pull request

Attach to the PR description (Playwright screenshots; nothing committed):

1. Checklist card, desktop light: age, graduation, gender and stage rows with
   badges, notes and steppers.
2. The same card at 375 px and in dark mode.
3. Definition edit form open: stage grid, headcount inputs, the range error.
4. Results table with populated captions (injected evidence, say so in the
   caption), Matches and Near misses, desktop, 375 px and dark.
5. A "Not known" chip from the real evaluator.

## Risks and rollback

- Filtering on inferred sex and estimated age is an owner-accepted risk; the
  UI risk is an inference shown without its label. The honesty rule in D3 and
  the badge tests guard that.
- F4 is asserted from reading code, not from a run. Step 1 settles it before
  any fix.
- The side-hiding rule changes single-bounded `months` rows too (decision R3).
- "Not known" changes a word on existing rows (decision R1).
- When stage and headcount provenance differ, T4 writes one figure, so a chip
  can show a stage with no headcount or the reverse. That is T4's rule, not a
  rendering gap.
- Injected evidence could drift from what T2-T4 write. It is parsed with the
  v4 schema, the component matrix is the primary proof, and the follow-up
  removes it.
- A hand-built request can store a years tolerance above 10; valid spec,
  displayed as stored.
- Rollback: revert the pull request. No data migration. Versions saved with
  stage or headcount remain valid specs and are still described by the stored
  audit text T1 shipped; after a revert the form would again leave those fields
  untouched on save (T1's merge).

## Resolved decisions

The owner ruled on every open question on 2026-10-03. Nothing below is left to
the implementer.

| #   | Decision                                                                                                                                                                                                                                                                                      | Applied in                        |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| R1  | "Not known" replaces "Unverified" on every requirement kind                                                                                                                                                                                                                                   | D3, D4                            |
| R2  | New figures go in a caption under the chip; the existing inline growth text stays as it is                                                                                                                                                                                                    | D3                                |
| R3  | The allowance editor hides the side a rule has no bound for, including on existing months rows                                                                                                                                                                                                | D1                                |
| R4  | The years stepper is capped at 10 in the UI; the server keeps the contract's 0-120                                                                                                                                                                                                            | D1                                |
| R5  | `minMonths` is display-only                                                                                                                                                                                                                                                                   | D1                                |
| R6  | T6 merges independently of T2-T5; swapping injected evidence for real profiles is the first step of T7 (PRO-314)                                                                                                                                                                              | "Proving the UI", "Handoff to T7" |
| R7  | T6 fixes F4 (reproduced first, step 1) and F16                                                                                                                                                                                                                                                | D2, steps 1 and 6                 |
| R8  | The chip helper depends only on evidence keys, renders a figure only when its key is non-null, and labels every non-null stage or headcount figure with `stageMeasured`. T4's rule (section 4.10 of its plan, recorded in D3) guarantees that label is true for whichever figures are written | D3                                |
| R9  | A past stint whose stage cannot be read is "Not known", not decided on today's stage                                                                                                                                                                                                          | D2 (`measuredHint`), D3           |
| R10 | A graduation year in the future reads "Graduates {year}" (a current student counts as 0 years since graduation, T2)                                                                                                                                                                           | D3, D4                            |

Where a ruling changed what the ticket text says:

- The ticket shows stage and size side by side. They appear together only
  when both figures share one provenance; when they differ, T4 writes one
  figure and the chip shows one (R8).
- The ticket's "about 24 · graduated 2024" on an age chip does not arise from
  a plain age requirement: T2 writes `graduationYear` only on a graduation
  requirement, so an age chip reads "about 24 · from degree dates". The
  combined form is kept for evidence that carries both keys.
- The project description's D3 ("falling back to today's figure, labelled")
  is narrowed by R9: a past stint's stage is never decided on today's stage,
  while a headcount with no history still is, labelled "today". `measuredHint`
  therefore says only that figures read as of today are marked.
