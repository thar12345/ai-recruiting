"use client";

import {
  Fragment,
  startTransition,
  useActionState,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useFormatter, useTranslations } from "next-intl";
import { MinusIcon, PencilIcon, XIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  FieldDescription,
  FieldError,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "@/components/ui/number-field";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import {
  removeSourcingStrategyFilterAction,
  saveSourcingChecklistTuningAction,
} from "@/features/roles/sourcing-actions";
import {
  idleSourcingActionState,
  idleSourcingChecklistTuningActionState,
  type SourcingActionErrorCode,
  type SourcingActionState,
  type SourcingChecklistTuningActionState,
} from "@/features/roles/sourcing-action-state";
import type {
  SourcingChecklistDefinitionView,
  SourcingChecklistRequirementView,
  SourcingChipView,
  SourcingRankingCriterionView,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";
import {
  sourcingChecklistFundingStages,
  sourcingSearchCriterionWeights,
  type SourcingChecklistFundingStage,
  type SourcingChecklistRule,
  type SourcingSearchCriterionWeight,
} from "@provena/contracts";
import { cn } from "@/lib/utils";
import { useSourcingPollHold } from "./sourcing-status-poller";

const maximumAllowanceMonths = 120;
/** The years stepper stops at ten: a tolerance wider than a decade stops
 * meaning anything for an age or an experience figure. The contract and the
 * action still accept 0-120, so a stored wider value is shown, not clipped. */
const maximumAllowanceYears = 10;
/** Mirrors the contract's bound on a definition's raised-within window. */
const maximumRaisedWithinMonths = 120;

// `useTranslations` is generic over the namespace it is called with; without
// pinning that namespace here, `ReturnType<typeof useTranslations>` resolves
// against the whole message tree instead of `Product.Role.sourcing`, the same
// reason `sourcing-strategy.tsx` pins it.
type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;
type Format = ReturnType<typeof useFormatter>;

/**
 * Renders a search-pool chip's label from plain field/value data through
 * `t()`. Duplicated identically in `sourcing-strategy.tsx`: see that file's
 * own copy for why (`catalog-usage.test.ts` resolves a dynamic
 * `t(\`...${x}\`)` key only within the file that calls `useTranslations`).
 */
function chipLabel(t: Translate, chip: SourcingChipView): string {
  switch (chip.format) {
    case "value":
      return chip.value ?? "";
    case "range": {
      const fieldLabel = t(`strategy.fields.${chip.field}`);
      const range =
        chip.min !== null && chip.max !== null
          ? t("strategy.chipFormat.rangeBoth", {
              max: chip.max,
              min: chip.min,
            })
          : chip.min !== null
            ? t("strategy.chipFormat.rangeMinOnly", { min: chip.min })
            : t("strategy.chipFormat.rangeMaxOnly", { max: chip.max ?? 0 });
      return `${fieldLabel}: ${range}`;
    }
    case "months": {
      const fieldLabel = t(`strategy.fields.${chip.field}`);
      const months =
        chip.min !== null && chip.max !== null
          ? t("strategy.chipFormat.monthsBoth", {
              max: chip.max,
              min: chip.min,
            })
          : chip.min !== null
            ? t("strategy.chipFormat.monthsMinOnly", { min: chip.min })
            : t("strategy.chipFormat.monthsMaxOnly", { max: chip.max ?? 0 });
      return `${fieldLabel}: ${months}`;
    }
    case "radius": {
      const fieldLabel = t(`strategy.fields.${chip.field}`);
      return `${fieldLabel}: ${t("strategy.chipFormat.radius", {
        radius: chip.radiusKm ?? 0,
        value: chip.value ?? "",
      })}`;
    }
    case "flag":
      return t(`strategy.fields.${chip.field}`);
  }
}

/**
 * S4 (PRO-304), T5 (PRO-312), PRO-460. A derived chip's own text. A company
 * chip (`current_company`, `past_company`, `any_company`) names one company
 * and the scope it was matched in. A `years_of_experience` chip reads its stored ceiling and says people with no
 * recorded figure are kept. A `current_role_tenure_months` chip is computed
 * from its stored month bounds and today's date rather than shown as a raw
 * month range: "Current role started after Sep 2021" (a `max`
 * bound narrows how long ago the role could have started -- a *larger*
 * `max` moves the "after" date earlier, admitting more of the pool, which is
 * exactly `deriveSafeNarrowing`'s own widening direction) and/or "...before
 * {date}" for a `min` bound. Day-of-month is normalized to the 1st before
 * subtracting so the result never overflows into the wrong month.
 */
function describeSafeNarrowingChipText(
  t: Translate,
  format: Format,
  chip: SourcingChipView,
): string {
  if (chip.field === "years_of_experience") {
    return t("checklist.narrowing.experienceMax", { max: chip.max ?? 0 });
  }
  if (chip.field === "current_company") {
    return t("checklist.narrowing.currentCompany", { value: chip.value ?? "" });
  }
  if (chip.field === "past_company") {
    return t("checklist.narrowing.pastCompany", { value: chip.value ?? "" });
  }
  if (chip.field === "any_company") {
    return t("checklist.narrowing.anyCompany", { value: chip.value ?? "" });
  }
  const monthsAgo = (months: number): Date => {
    const date = new Date();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - months);
    return date;
  };
  const after =
    chip.max === null
      ? null
      : format.dateTime(monthsAgo(chip.max), "monthYear");
  const before =
    chip.min === null
      ? null
      : format.dateTime(monthsAgo(chip.min), "monthYear");
  if (after !== null && before !== null) {
    return t("checklist.narrowing.between", { after, before });
  }
  if (after !== null) return t("checklist.narrowing.after", { date: after });
  return t("checklist.narrowing.before", { date: before ?? "" });
}

function FilterChip({
  canRemove,
  chip,
  format,
  isPending,
  t,
}: {
  canRemove: boolean;
  chip: SourcingChipView;
  format: Format;
  isPending: boolean;
  t: Translate;
}) {
  const excluded = chip.mode === "exclude";
  const label = chip.derived
    ? describeSafeNarrowingChipText(t, format, chip)
    : chipLabel(t, chip);
  const badgeText = chip.derived
    ? t("checklist.origin.safeNarrowing")
    : chip.origin === "assumed"
      ? t("checklist.origin.assumed")
      : chip.origin === "chosen" || chip.origin === "member"
        ? t("checklist.origin.chosen")
        : null;

  return (
    <li
      className={cn(
        "inline-flex h-auto min-h-8 max-w-full items-center gap-1.5 rounded-lg border py-1 pr-1 pl-2.5 type-control font-semibold",
        excluded
          ? "border-dashed border-destructive/40 bg-destructive/5 text-destructive"
          : "border-primary/30 bg-primary/10 text-foreground",
      )}
    >
      {excluded ? (
        <MinusIcon aria-hidden="true" className="size-3.5 shrink-0" />
      ) : null}
      <span className="truncate">
        {excluded ? (
          <>
            <span className="sr-only">
              {t("strategy.excludedValue", { value: label })}
            </span>
            <span aria-hidden="true">{label}</span>
          </>
        ) : (
          label
        )}
      </span>
      {badgeText === null ? null : (
        <Badge className="shrink-0" variant="outline">
          {badgeText}
        </Badge>
      )}
      {canRemove && !chip.derived ? (
        <Button
          type="submit"
          name="chipKey"
          value={chip.key}
          variant="ghost"
          size="icon-xs"
          aria-label={
            isPending
              ? t("strategy.removingFilter", { value: label })
              : t("strategy.removeFilter", { value: label })
          }
          className="text-current hover:bg-foreground/10"
          disabled={isPending}
        >
          <XIcon aria-hidden="true" />
        </Button>
      ) : null}
    </li>
  );
}

const WEIGHT_BADGE_VARIANT = {
  high: "info",
  medium: "secondary",
  low: "outline",
} as const satisfies Record<SourcingRankingCriterionView["weight"], string>;

/**
 * S1 (PRO-300). `rule` is passed through from `toSourcingChecklistView`
 * unmodified -- plain data closed by `sourcingChecklistRuleSchema` -- so this
 * is the one place a requirement's rule tree becomes English, through `t()`
 * rather than a stored string, mirroring `chipLabel`'s own approach to a
 * legacy filter chip. `definitionNames` resolves an `employer_definition`
 * predicate's name (S3, PRO-302); a definition no longer on the current
 * version (a race with another save) falls back to its raw id.
 */
function describeChecklistRule(
  t: Translate,
  rule: SourcingChecklistRule,
  definitionNames: ReadonlyMap<string, string>,
): string {
  if (rule.kind === "group") {
    const parts = rule.rules.map((child) =>
      describeChecklistRule(t, child, definitionNames),
    );
    if (rule.op === "not") {
      return t("checklist.rule.groupNot", { rule: parts[0] ?? "" });
    }
    return parts.join(
      rule.op === "and"
        ? t("checklist.rule.groupAnd")
        : t("checklist.rule.groupOr"),
    );
  }
  switch (rule.kind) {
    case "employer": {
      const values = rule.values.join(", ");
      const key =
        rule.quantifier === "current"
          ? "checklist.rule.employerCurrent"
          : rule.quantifier === "past"
            ? "checklist.rule.employerPast"
            : "checklist.rule.employerAny";
      return t(key, { values });
    }
    case "employer_definition": {
      const name = definitionNames.get(rule.definitionId) ?? rule.definitionId;
      const key =
        rule.quantifier === "current"
          ? "checklist.rule.employerDefinitionCurrent"
          : rule.quantifier === "past"
            ? "checklist.rule.employerDefinitionPast"
            : "checklist.rule.employerDefinitionAny";
      const base = t(key, { name });
      // Display only: the stored audit text keeps the months figure.
      if (rule.minMonths === null) return base;
      return rule.minMonths % 12 === 0
        ? t("checklist.rule.withMinYears", {
            rule: base,
            years: rule.minMonths / 12,
          })
        : t("checklist.rule.withMinMonths", {
            months: rule.minMonths,
            rule: base,
          });
    }
    case "role_tenure_months":
      return describeBoundedRule(t, "roleTenure", rule.min, rule.max);
    case "company_tenure_months":
      return describeBoundedRule(t, "companyTenure", rule.min, rule.max);
    case "years_of_experience":
      return describeBoundedRule(t, "yearsOfExperience", rule.min, rule.max);
    case "promotion_count":
      return describeBoundedRule(t, "promotionCount", rule.min, rule.max);
    case "title_held": {
      const values = rule.values.join(", ");
      return rule.scope === "current"
        ? t("checklist.rule.titleHeldCurrent", { values })
        : t("checklist.rule.titleHeldAny", { values });
    }
    case "school":
      return t("checklist.rule.school", { values: rule.values.join(", ") });
    case "estimated_age":
      return describeBoundedRule(t, "estimatedAge", rule.min, rule.max);
    case "years_since_graduation":
      return describeBoundedRule(t, "yearsSinceGraduation", rule.min, rule.max);
    case "inferred_gender":
      return t("checklist.rule.inferredGender", {
        value:
          rule.value === "male"
            ? t("checklist.rule.inferredGenderMale")
            : t("checklist.rule.inferredGenderFemale"),
      });
    case "judgement":
      return t("checklist.rule.judgement", { text: rule.text });
  }
}

function describeBoundedRule(
  t: Translate,
  prefix:
    | "roleTenure"
    | "companyTenure"
    | "yearsOfExperience"
    | "promotionCount"
    | "estimatedAge"
    | "yearsSinceGraduation",
  min: number | null,
  max: number | null,
): string {
  if (min !== null && max !== null) {
    return t(`checklist.rule.${prefix}Both`, { max, min });
  }
  if (min !== null) return t(`checklist.rule.${prefix}Min`, { min });
  return t(`checklist.rule.${prefix}Max`, { max: max ?? 0 });
}

/** Whether a requirement's rule tree contains a predicate of this kind, so a
 * group that nests an age or gender predicate still carries the inference
 * label. */
function ruleUsesKind(
  rule: SourcingChecklistRule,
  kind: "estimated_age" | "inferred_gender",
): boolean {
  if (rule.kind === "group") {
    return rule.rules.some((child) => ruleUsesKind(child, kind));
  }
  return rule.kind === kind;
}

/** Which allowance sides mean something. `allowance.min` is tolerance below
 * a floor and `allowance.max` tolerance above a ceiling, so on a rule that
 * sets only one bound the other side edits nothing -- unless a value is
 * already stored for it, which stays visible and editable. A group keeps
 * both sides because its nested bounds are not one requirement's own. */
function allowanceSides(
  requirement: SourcingChecklistRequirementView,
): Readonly<{ max: boolean; min: boolean }> {
  const rule = requirement.rule;
  switch (rule.kind) {
    case "role_tenure_months":
    case "company_tenure_months":
    case "years_of_experience":
    case "promotion_count":
    case "estimated_age":
    case "years_since_graduation":
      return {
        max: rule.max !== null || requirement.allowanceMaxMonths !== null,
        min: rule.min !== null || requirement.allowanceMinMonths !== null,
      };
    default:
      return { max: true, min: true };
  }
}

/** Looked up rather than written as a ternary inside `t()`: the lint rule
 * guarding catalog-backed copy flags two key literals in one call. */
const allowanceLabelKeys = {
  months: {
    max: "checklist.allowanceEditor.maxLabel",
    min: "checklist.allowanceEditor.minLabel",
  },
  years: {
    max: "checklist.allowanceEditor.maxLabelYears",
    min: "checklist.allowanceEditor.minLabelYears",
  },
} as const satisfies Record<"months" | "years", { max: string; min: string }>;

/** S3 (PRO-302): `allowanceUnit` picks the "mo"/"pts" copy family; every
 * predicate before `employer_definition` only ever used months. */
function describeAllowance(
  t: Translate,
  requirement: SourcingChecklistRequirementView,
): string | null {
  const {
    allowanceMaxMonths: max,
    allowanceMinMonths: min,
    allowanceUnit,
  } = requirement;
  if (min === null && max === null) return null;
  // A "none" requirement has no tolerance, so a stray stored value is never
  // read back as months.
  if (allowanceUnit === "none") return null;
  if (allowanceUnit === "points") {
    return t("checklist.allowance.points", { points: min ?? 0 });
  }
  if (allowanceUnit === "years") {
    if (min !== null && max !== null && min === max) {
      return t("checklist.allowance.yearsSymmetric", { years: min });
    }
    if (min !== null && max !== null) {
      return t("checklist.allowance.yearsAsymmetric", { max, min });
    }
    if (min !== null) return t("checklist.allowance.yearsMinOnly", { min });
    return t("checklist.allowance.yearsMaxOnly", { max: max ?? 0 });
  }
  if (min !== null && max !== null && min === max) {
    return t("checklist.allowance.symmetric", { months: min });
  }
  if (min !== null && max !== null) {
    return t("checklist.allowance.asymmetric", { max, min });
  }
  if (min !== null) return t("checklist.allowance.minOnly", { min });
  return t("checklist.allowance.maxOnly", { max: max ?? 0 });
}

const actionErrorFeedbackKey = {
  conflict: "actionFeedback.conflict",
  "invalid-request": "actionFeedback.invalidRequest",
  "not-found": "actionFeedback.notFound",
  "role-brain-not-approved": "actionFeedback.roleBrainNotApproved",
  "role-locked": "actionFeedback.roleLocked",
  "run-active": "actionFeedback.runActive",
  unavailable: "actionFeedback.unavailable",
} as const satisfies Record<SourcingActionErrorCode, string>;

function actionFeedback(
  t: Translate,
  state: SourcingActionState,
): Readonly<{ text: string; variant: "destructive" | "success" }> | null {
  if (state.status === "idle") return null;
  if (state.status === "success") {
    return Object.freeze({
      text: t("actionFeedback.saved", { number: state.versionNumber }),
      variant: "success" as const,
    });
  }
  return Object.freeze({
    text: t(actionErrorFeedbackKey[state.code]),
    variant: "destructive" as const,
  });
}

/**
 * S5a (PRO-303). Mirrors `actionFeedback`, but a successful tuning save also
 * names whether it triggered a zero-cost rescore of the Role's newest
 * completed checklist run ("Version N saved · re-checking scanned people"),
 * and its own `run-active` error reads as the refusal reason it actually is
 * -- a tuning save is refused outright while a search is in flight, never
 * silently retried.
 */
function tuningActionFeedback(
  t: Translate,
  state: SourcingChecklistTuningActionState,
): Readonly<{ text: string; variant: "destructive" | "success" }> | null {
  if (state.status === "idle") return null;
  if (state.status === "success") {
    return Object.freeze({
      text: state.rescoreTriggered
        ? t("actionFeedback.tuningSavedRescoring", {
            number: state.versionNumber,
          })
        : t("actionFeedback.tuningSaved", { number: state.versionNumber }),
      variant: "success" as const,
    });
  }
  return Object.freeze({
    text: t(actionErrorFeedbackKey[state.code]),
    variant: "destructive" as const,
  });
}

/** The open editor shows only a refusal: a success closes it, and the row
 * carries that message from then on. */
function tuningErrorFeedback(
  t: Translate,
  state: SourcingChecklistTuningActionState,
): ReturnType<typeof tuningActionFeedback> {
  return state.status === "error" ? tuningActionFeedback(t, state) : null;
}

function RemoveButton({
  isPending,
  label,
  name,
  removingLabel,
  value,
}: {
  isPending: boolean;
  label: string;
  name: "chipKey";
  removingLabel: string;
  value: string;
}) {
  return (
    <Button
      type="submit"
      name={name}
      value={value}
      variant="ghost"
      size="icon-xs"
      aria-label={isPending ? removingLabel : label}
      className="text-current hover:bg-foreground/10"
      disabled={isPending}
    >
      <XIcon aria-hidden="true" />
    </Button>
  );
}

/**
 * S2 (PRO-301): the current run's own per-requirement pass count, shown only
 * when that run's pinned strategy version still equals the one being edited
 * (otherwise the requirement ids may not even correspond) and it has scanned
 * at least one page.
 */
function requirementPassedCount(
  view: SourcingWorkspaceView,
  requirementId: string,
): number | null {
  const run = view.latestRun;
  if (
    run === null ||
    run.strategyVersionId !== view.currentVersionId ||
    run.scannedCount === null ||
    run.scannedCount <= 0
  ) {
    return null;
  }
  return (
    run.requirementPassCounts.find((entry) => entry.id === requirementId)
      ?.passedCount ?? 0
  );
}

/**
 * Each tuning editor's save state lives in its row, outside the popover:
 * `PopoverContent` unmounts on close, and the success message ("Version N
 * saved") has to outlive the popover that produced it.
 *
 * HTML forbids nesting a `<form>` inside another, and every row already sits
 * inside the Requirements or Preferences section's own chip-removal `<form>`
 * (a definition's save form lives in its own section below both for the same
 * reason). `formAction` (from `useActionState`) is therefore called directly
 * with a manually built `FormData` instead of being wired to a
 * `<form action=...>`. The dispatch must run in a transition, or
 * `useActionState` never reports `isPending` and React warns in development.
 */
function useTuningEditor() {
  const [open, setOpen] = useState(false);
  const [closedState, setClosedState] =
    useState<SourcingChecklistTuningActionState | null>(null);
  const [state, formAction, isPending] = useActionState(
    (previousState: SourcingChecklistTuningActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return saveSourcingChecklistTuningAction(previousState, formData);
    },
    idleSourcingChecklistTuningActionState,
  );
  useSourcingPollHold(isPending);

  // Close once per saved result, as `DefinitionRow` does: a success stays in
  // the action state until the next save, so closing on every render that
  // sees one would shut the popover again the moment it is reopened.
  if (state.status === "success" && open && closedState !== state) {
    setClosedState(state);
    setOpen(false);
  }

  return {
    dispatch: (data: FormData) => startTransition(() => formAction(data)),
    isPending,
    open,
    setOpen,
    state,
  };
}

type TuningEditor = ReturnType<typeof useTuningEditor>;

/**
 * S5a (PRO-303). One requirement's allowance stepper, the body of its Edit
 * popover: a "months" unit requirement (every predicate but
 * `employer_definition`) edits both `min` and `max`; a "points" unit
 * requirement (`employer_definition`'s growth tolerance) edits `min` only,
 * since `sourcingSearchSpecSchema` refuses a non-null `allowance.max` on a
 * definition-referencing requirement -- `saveSourcingChecklistTuningAction`
 * always posts an empty `allowanceMax` for it. Saving posts through
 * `saveSourcingChecklistTuningAction`, which may itself trigger a zero-cost
 * rescore of the Role's newest completed checklist run in the same
 * transaction. The popover unmounts on close, so a reopened editor starts
 * from the saved values again.
 */
function AllowanceEditor({
  currentVersionId,
  describedBy,
  editor,
  lockVersion,
  requirement,
  roleId,
  threadId,
  t,
}: {
  currentVersionId: string | null;
  /** Ids of the inference notes that qualify the value being tuned. */
  describedBy: string | undefined;
  editor: TuningEditor;
  lockVersion: string | null;
  requirement: SourcingChecklistRequirementView;
  roleId: string;
  threadId: string;
  t: Translate;
}) {
  const [min, setMin] = useState<number | null>(requirement.allowanceMinMonths);
  const [max, setMax] = useState<number | null>(requirement.allowanceMaxMonths);
  const isPoints = requirement.allowanceUnit === "points";
  const sides = isPoints
    ? { max: false, min: true }
    : allowanceSides(requirement);
  const labelKeys =
    requirement.allowanceUnit === "years"
      ? allowanceLabelKeys.years
      : allowanceLabelKeys.months;
  const unitCeiling =
    requirement.allowanceUnit === "years"
      ? maximumAllowanceYears
      : maximumAllowanceMonths;
  const dirty =
    min !== requirement.allowanceMinMonths ||
    (!isPoints && max !== requirement.allowanceMaxMonths);
  const feedback = tuningErrorFeedback(t, editor.state);
  const minId = `${requirement.id}-allowance-min`;
  const maxId = `${requirement.id}-allowance-max`;

  const save = () => {
    const data = new FormData();
    data.set("kind", "allowance");
    data.set("roleId", roleId);
    data.set("threadId", threadId);
    data.set("currentVersionId", currentVersionId ?? "");
    data.set("lockVersion", lockVersion ?? "");
    data.set("requirementId", requirement.id);
    data.set("allowanceMin", min === null ? "" : String(min));
    data.set("allowanceMax", isPoints || max === null ? "" : String(max));
    editor.dispatch(data);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        {sides.min ? (
          <div className="flex flex-col gap-1">
            <label
              className="type-caption text-muted-foreground"
              htmlFor={minId}
            >
              {isPoints
                ? t("checklist.allowanceEditor.pointsLabel")
                : t(labelKeys.min)}
            </label>
            <NumberField
              id={minId}
              disabled={editor.isPending}
              max={Math.max(unitCeiling, requirement.allowanceMinMonths ?? 0)}
              min={0}
              onValueChange={setMin}
              value={min}
            >
              <NumberFieldGroup>
                <NumberFieldDecrement />
                <NumberFieldInput aria-describedby={describedBy} />
                <NumberFieldIncrement />
              </NumberFieldGroup>
            </NumberField>
          </div>
        ) : null}
        {sides.max ? (
          <div className="flex flex-col gap-1">
            <label
              className="type-caption text-muted-foreground"
              htmlFor={maxId}
            >
              {t(labelKeys.max)}
            </label>
            <NumberField
              id={maxId}
              disabled={editor.isPending}
              max={Math.max(unitCeiling, requirement.allowanceMaxMonths ?? 0)}
              min={0}
              onValueChange={setMax}
              value={max}
            >
              <NumberFieldGroup>
                <NumberFieldDecrement />
                <NumberFieldInput aria-describedby={describedBy} />
                <NumberFieldIncrement />
              </NumberFieldGroup>
            </NumberField>
          </div>
        ) : null}
      </div>
      {feedback === null ? null : (
        <Alert role="alert" variant={feedback.variant}>
          <AlertDescription>{feedback.text}</AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        <Button
          onClick={() => editor.setOpen(false)}
          size="sm"
          type="button"
          variant="outline"
        >
          {t("checklist.editorClose")}
        </Button>
        <Button
          aria-label={t("checklist.allowanceEditor.saveLabel", {
            label: requirement.label,
          })}
          disabled={editor.isPending || !dirty}
          onClick={save}
          size="sm"
          type="button"
        >
          {editor.isPending
            ? t("checklist.allowanceEditor.saving")
            : t("checklist.allowanceEditor.save")}
        </Button>
      </div>
    </div>
  );
}

/** Whether the rule sentence adds anything to the label above it. A label is
 * the model's own phrasing of the rule, so "5–10 years of experience" and
 * "5-10 years of experience" are the same sentence. */
function repeatsLabel(label: string, ruleText: string): boolean {
  const normalise = (text: string) =>
    text.toLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
  return normalise(label) === normalise(ruleText);
}

const captionSeparator = " · ";

function RequirementRow({
  canRemove,
  currentVersionId,
  definitionNames,
  isPending,
  lockVersion,
  passedCount,
  requirement,
  roleId,
  threadId,
  t,
}: {
  canRemove: boolean;
  currentVersionId: string | null;
  definitionNames: ReadonlyMap<string, string>;
  isPending: boolean;
  lockVersion: string | null;
  /** S2 (PRO-301): how many of the current run's scanned rows passed this
   * requirement on its own, independent of the other requirements. Null
   * when no run has scanned this exact version yet. */
  passedCount: number | null;
  requirement: SourcingChecklistRequirementView;
  roleId: string;
  threadId: string;
  t: Translate;
}) {
  const editor = useTuningEditor();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const allowanceText = describeAllowance(t, requirement);
  const ruleText = describeChecklistRule(t, requirement.rule, definitionNames);
  // S6 (PRO-305): a judgement requirement is read by the AI judge, never a
  // number a Member can widen -- its allowance is fixed, so no editor.
  const isJudged = requirement.rule.kind === "judgement";
  const canEditAllowance =
    canRemove && !isJudged && requirement.allowanceUnit !== "none";
  // Each part keeps its own element so the pass count stays a text node of
  // its own.
  const captionParts = [
    {
      key: "rule",
      text: repeatsLabel(requirement.label, ruleText) ? null : ruleText,
    },
    { key: "allowance", text: allowanceText },
    {
      key: "passed",
      text:
        passedCount === null
          ? null
          : t("checklist.requirementPassedCount", { passedCount }),
    },
  ].filter((part) => part.text !== null);
  const usesEstimatedAge = ruleUsesKind(requirement.rule, "estimated_age");
  const usesInferredGender = ruleUsesKind(requirement.rule, "inferred_gender");
  const estimateNoteId = `${requirement.id}-estimate-note`;
  const genderNoteId = `${requirement.id}-gender-note`;
  const noteIds = [
    usesEstimatedAge ? estimateNoteId : null,
    usesInferredGender ? genderNoteId : null,
  ].filter((id) => id !== null);
  const originBadge =
    requirement.origin === "assumed"
      ? t("checklist.origin.assumed")
      : requirement.origin === "chosen" || requirement.origin === "member"
        ? t("checklist.origin.chosen")
        : null;
  const feedback = editor.open ? null : tuningActionFeedback(t, editor.state);

  return (
    <li className="flex items-start justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2.5">
      <div className="min-w-0 flex-1 space-y-1 type-body">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          {requirement.label}
          {isJudged ? (
            <Badge variant="info">{t("checklist.aiJudged")}</Badge>
          ) : null}
          {usesEstimatedAge ? (
            <Badge variant="info">
              {t("checklist.inference.estimatedBadge")}
            </Badge>
          ) : null}
          {usesInferredGender ? (
            <Badge variant="info">{t("checklist.inference.genderBadge")}</Badge>
          ) : null}
          {originBadge === null ? null : (
            <Badge variant="outline">{originBadge}</Badge>
          )}
        </p>
        {captionParts.length === 0 ? null : (
          <p className="type-caption text-muted-foreground">
            {captionParts.map((part, index) => (
              <Fragment key={part.key}>
                {index === 0 ? null : (
                  <span aria-hidden="true">{captionSeparator}</span>
                )}
                <span>{part.text}</span>
              </Fragment>
            ))}
          </p>
        )}
        {usesEstimatedAge ? (
          <p className="type-caption text-muted-foreground" id={estimateNoteId}>
            {t("checklist.inference.estimatedNote")}
          </p>
        ) : null}
        {usesInferredGender ? (
          <p className="type-caption text-muted-foreground" id={genderNoteId}>
            {t("checklist.inference.genderNote")}
          </p>
        ) : null}
        {isJudged ? (
          <p className="type-caption text-muted-foreground">
            {t("checklist.judgementSurvivorsNote")}
          </p>
        ) : null}
        {feedback === null ? null : (
          <Alert role="alert" variant={feedback.variant}>
            <AlertDescription>{feedback.text}</AlertDescription>
          </Alert>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {canEditAllowance ? (
          <Popover onOpenChange={editor.setOpen} open={editor.open}>
            <PopoverTrigger
              ref={triggerRef}
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("checklist.editAllowance", {
                    label: requirement.label,
                  })}
                />
              }
            >
              <PencilIcon aria-hidden="true" />
            </PopoverTrigger>
            <PopoverContent align="end" finalFocus={triggerRef}>
              <PopoverHeader>
                <PopoverTitle className="type-overlay-title">
                  {t("checklist.allowanceEditor.title")}
                </PopoverTitle>
                <PopoverDescription>{ruleText}</PopoverDescription>
              </PopoverHeader>
              <AllowanceEditor
                currentVersionId={currentVersionId}
                describedBy={
                  noteIds.length === 0 ? undefined : noteIds.join(" ")
                }
                editor={editor}
                lockVersion={lockVersion}
                requirement={requirement}
                roleId={roleId}
                threadId={threadId}
                t={t}
              />
            </PopoverContent>
          </Popover>
        ) : null}
        {canRemove ? (
          <RemoveButton
            isPending={isPending}
            label={t("checklist.removeRequirement", {
              label: requirement.label,
            })}
            name="chipKey"
            removingLabel={t("checklist.removingRequirement", {
              label: requirement.label,
            })}
            value={`requirement|${requirement.id}`}
          />
        ) : null}
      </div>
    </li>
  );
}

/**
 * S5a (PRO-303). One preference's weight `Select` plus Save, the body of its
 * Edit popover, mirroring `AllowanceEditor`. Saving posts through
 * `saveSourcingChecklistTuningAction` with `kind: "weight"`, which may itself
 * trigger a zero-cost rescore.
 */
function WeightEditor({
  criterion,
  currentVersionId,
  editor,
  label,
  lockVersion,
  roleId,
  threadId,
  t,
}: {
  criterion: SourcingRankingCriterionView;
  currentVersionId: string | null;
  editor: TuningEditor;
  label: string;
  lockVersion: string | null;
  roleId: string;
  threadId: string;
  t: Translate;
}) {
  const [weight, setWeight] = useState<SourcingSearchCriterionWeight>(
    criterion.weight,
  );
  const dirty = weight !== criterion.weight;
  const feedback = tuningErrorFeedback(t, editor.state);
  const selectId = `${criterion.key}-weight`;

  const save = () => {
    const data = new FormData();
    data.set("kind", "weight");
    data.set("roleId", roleId);
    data.set("threadId", threadId);
    data.set("currentVersionId", currentVersionId ?? "");
    data.set("lockVersion", lockVersion ?? "");
    data.set("criterionKey", criterion.key);
    data.set("weight", weight);
    editor.dispatch(data);
  };

  return (
    <div className="flex flex-col gap-3">
      <label className="sr-only" htmlFor={selectId}>
        {t("checklist.weightEditor.label")}
      </label>
      <Select
        disabled={editor.isPending}
        onValueChange={(value) =>
          setWeight(value as SourcingSearchCriterionWeight)
        }
        value={weight}
      >
        <SelectTrigger className="w-full" id={selectId} size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {sourcingSearchCriterionWeights.map((option) => (
            <SelectItem key={option} value={option}>
              {t(`strategy.weight.${option}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {feedback === null ? null : (
        <Alert role="alert" variant={feedback.variant}>
          <AlertDescription>{feedback.text}</AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        <Button
          onClick={() => editor.setOpen(false)}
          size="sm"
          type="button"
          variant="outline"
        >
          {t("checklist.editorClose")}
        </Button>
        <Button
          aria-label={t("checklist.weightEditor.saveLabel", { label })}
          disabled={editor.isPending || !dirty}
          onClick={save}
          size="sm"
          type="button"
        >
          {editor.isPending
            ? t("checklist.weightEditor.saving")
            : t("checklist.weightEditor.save")}
        </Button>
      </div>
    </div>
  );
}

function PreferenceRow({
  canRemove,
  criterion,
  currentVersionId,
  isPending,
  lockVersion,
  roleId,
  threadId,
  t,
}: {
  canRemove: boolean;
  criterion: SourcingRankingCriterionView;
  currentVersionId: string | null;
  isPending: boolean;
  lockVersion: string | null;
  roleId: string;
  threadId: string;
  t: Translate;
}) {
  const editor = useTuningEditor();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const label =
    criterion.kind === "signal" && criterion.signal !== null
      ? t(`strategy.signals.${criterion.signal}`)
      : (criterion.text ?? "");
  const feedback = editor.open ? null : tuningActionFeedback(t, editor.state);
  return (
    <li className="flex flex-col gap-1.5 rounded-lg border border-border bg-background px-3 py-2.5">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1 type-body">
          {label}
          {criterion.kind === "judgement" ? (
            <>
              {" "}
              <Badge variant="info">{t("checklist.aiJudged")}</Badge>
            </>
          ) : null}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <Badge variant={WEIGHT_BADGE_VARIANT[criterion.weight]}>
            {t(`strategy.weight.${criterion.weight}`)}
          </Badge>
          {canRemove ? (
            <Popover onOpenChange={editor.setOpen} open={editor.open}>
              <PopoverTrigger
                ref={triggerRef}
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("checklist.editWeight", { label })}
                  />
                }
              >
                <PencilIcon aria-hidden="true" />
              </PopoverTrigger>
              <PopoverContent align="end" finalFocus={triggerRef}>
                <PopoverHeader>
                  <PopoverTitle className="type-overlay-title">
                    {t("checklist.weightEditor.title")}
                  </PopoverTitle>
                  <PopoverDescription>{label}</PopoverDescription>
                </PopoverHeader>
                <WeightEditor
                  criterion={criterion}
                  currentVersionId={currentVersionId}
                  editor={editor}
                  label={label}
                  lockVersion={lockVersion}
                  roleId={roleId}
                  threadId={threadId}
                  t={t}
                />
              </PopoverContent>
            </Popover>
          ) : null}
          {canRemove ? (
            <RemoveButton
              isPending={isPending}
              label={t("checklist.removePreference", { label })}
              name="chipKey"
              removingLabel={t("checklist.removingPreference", { label })}
              value={`preference|${criterion.key}`}
            />
          ) : null}
        </div>
      </div>
      {feedback === null ? null : (
        <Alert role="alert" variant={feedback.variant}>
          <AlertDescription>{feedback.text}</AlertDescription>
        </Alert>
      )}
    </li>
  );
}

/** S3 (PRO-302): plain-text rendering of a definition's structured
 * predicate, e.g. "Private (no IPO, not acquired) · raised >= $20M ·
 * Series C stage · 50–200 people · headcount growth >= 20 %/yr, measured
 * while there". PRO-313 adds the stage and headcount parts; PRO-318 adds the
 * milestone part ("raised Series C in the last 12 months"), which replaces
 * the held-stage part and is read from round dates, so `measured` governs
 * only the size and growth that follow it. */
function describeDefinitionPredicate(
  t: Translate,
  format: Format,
  predicate: SourcingChecklistDefinitionView["predicate"],
): string {
  const parts: string[] = [];
  if (predicate.notAcquired) {
    parts.push(t("checklist.definitions.predicate.notAcquired"));
  }
  if (predicate.notPublic) {
    parts.push(t("checklist.definitions.predicate.notPublic"));
  }
  if (predicate.foundedAfter !== null) {
    // A string, so a year is never digit-grouped ("2,015").
    parts.push(
      t("checklist.definitions.predicate.foundedAfter", {
        year: String(predicate.foundedAfter),
      }),
    );
  }
  if (predicate.minTotalRaisedUsd > 0) {
    parts.push(
      t("checklist.definitions.predicate.minRaised", {
        millions: Math.round(predicate.minTotalRaisedUsd / 1_000_000),
      }),
    );
  }
  const stages = sourcingChecklistFundingStages.filter((stage) =>
    (predicate.fundingStages ?? []).includes(stage),
  );
  const raisedWithin = predicate.raisedWithinMonths;
  if (raisedWithin !== null) {
    const namesIpo = stages.includes("ipo");
    const roundStages = stages.filter((stage) => stage !== "ipo");
    const list = format.list(
      roundStages.map((stage) => t(`checklist.definitions.stages.${stage}`)),
      { type: "disjunction" },
    );
    parts.push(
      roundStages.length === 0
        ? namesIpo
          ? t("checklist.definitions.predicate.wentPublicWithin", {
              months: raisedWithin,
            })
          : t("checklist.definitions.predicate.raisedAnyWithin", {
              months: raisedWithin,
            })
        : namesIpo
          ? t("checklist.definitions.predicate.raisedOrWentPublicWithin", {
              months: raisedWithin,
              stages: list,
            })
          : t("checklist.definitions.predicate.raisedWithin", {
              months: raisedWithin,
              stages: list,
            }),
    );
  } else if (stages.length > 0) {
    parts.push(
      t("checklist.definitions.predicate.fundingStages", {
        stages: format.list(
          stages.map((stage) => t(`checklist.definitions.stages.${stage}`)),
          { type: "disjunction" },
        ),
      }),
    );
  }
  const { maxHeadcount, minHeadcount } = predicate;
  if (minHeadcount !== null && maxHeadcount !== null) {
    parts.push(
      t("checklist.definitions.predicate.headcountBoth", {
        max: maxHeadcount,
        min: minHeadcount,
      }),
    );
  } else if (minHeadcount !== null) {
    parts.push(
      t("checklist.definitions.predicate.headcountMin", { min: minHeadcount }),
    );
  } else if (maxHeadcount !== null) {
    parts.push(
      t("checklist.definitions.predicate.headcountMax", { max: maxHeadcount }),
    );
  }
  const measured = t(`checklist.definitions.measured.${predicate.measured}`);
  const hasHeadcount = minHeadcount !== null || maxHeadcount !== null;
  // A growth floor of 0 filters nothing, so beside a stage or headcount the
  // definition ends in how those were measured, not in "growth >= 0%/yr". A
  // milestone window is read from round dates, so only a headcount is left
  // for `measured` to describe.
  if (predicate.minHeadcountGrowthPctPerYear > 0) {
    parts.push(
      t("checklist.definitions.predicate.growth", {
        measured,
        percent: predicate.minHeadcountGrowthPctPerYear,
      }),
    );
  } else if (raisedWithin !== null) {
    if (hasHeadcount) {
      parts.push(
        t("checklist.definitions.predicate.sizeMeasuredOnly", { measured }),
      );
    }
  } else if (stages.length > 0 || hasHeadcount) {
    parts.push(t("checklist.definitions.predicate.measuredOnly", { measured }));
  } else {
    parts.push(
      t("checklist.definitions.predicate.growth", {
        measured,
        percent: predicate.minHeadcountGrowthPctPerYear,
      }),
    );
  }
  return parts.join(" · ");
}

function DefinitionRow({
  canEdit,
  currentVersionId,
  definition,
  format,
  lockVersion,
  roleId,
  threadId,
  t,
}: {
  canEdit: boolean;
  currentVersionId: string | null;
  definition: SourcingChecklistDefinitionView;
  format: Format;
  lockVersion: string | null;
  roleId: string;
  threadId: string;
  t: Translate;
}) {
  const [editing, setEditing] = useState(false);
  // The ticked stages live in state so one hidden field can post them joined
  // and in contract order: `exactFormData` admits each key exactly once, so a
  // checkbox group cannot post a repeated name.
  const [stages, setStages] = useState<
    ReadonlySet<SourcingChecklistFundingStage>
  >(new Set(definition.predicate.fundingStages ?? []));
  const [headcountRangeInvalid, setHeadcountRangeInvalid] = useState(false);
  const [closedState, setClosedState] =
    useState<SourcingChecklistTuningActionState | null>(null);
  const [state, formAction, isPending] = useActionState(
    (previousState: SourcingChecklistTuningActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return saveSourcingChecklistTuningAction(previousState, formData);
    },
    idleSourcingChecklistTuningActionState,
  );
  useSourcingPollHold(isPending);
  const feedback = tuningActionFeedback(t, state);

  // Close once per saved result. Closing on every render where the state is a
  // success would shut the form again the moment it is reopened, because a
  // success stays in the action state until the next save.
  if (state.status === "success" && editing && closedState !== state) {
    setClosedState(state);
    setEditing(false);
  }

  // Rendered in both branches below: closing the form on success (above)
  // must not also discard the very feedback that success produced.
  const feedbackNode =
    feedback === null ? null : (
      <Alert variant={feedback.variant} role="alert">
        <AlertDescription>{feedback.text}</AlertDescription>
      </Alert>
    );

  if (!editing) {
    return (
      <li className="flex flex-col gap-1 rounded-lg border border-border bg-background px-3 py-2.5">
        {feedbackNode}
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 flex-1 type-body font-medium">
            {definition.name}
          </p>
          {canEdit ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t("checklist.definitions.edit", {
                name: definition.name,
              })}
              onClick={() => {
                setStages(new Set(definition.predicate.fundingStages ?? []));
                setHeadcountRangeInvalid(false);
                setEditing(true);
              }}
            >
              <PencilIcon aria-hidden="true" />
            </Button>
          ) : null}
        </div>
        <p className="type-caption text-muted-foreground">
          {describeDefinitionPredicate(t, format, definition.predicate)}
        </p>
        {definition.predicate.raisedWithinMonths === null ? null : (
          <p className="type-caption text-muted-foreground">
            {t("checklist.definitions.raisedWithinNote")}
          </p>
        )}
        <p className="type-caption text-muted-foreground">
          {t("checklist.definitions.usedBy", { count: definition.usedByCount })}
        </p>
      </li>
    );
  }

  const predicate = definition.predicate;
  const headcountErrorId = `${definition.id}-headcount-error`;
  const headcountDescribedBy = headcountRangeInvalid
    ? headcountErrorId
    : undefined;
  const orderedStages = sourcingChecklistFundingStages.filter((stage) =>
    stages.has(stage),
  );
  // Both bounds are checked here so a wrong range never leaves the browser;
  // the action and the contract refuse it again.
  const checkHeadcountRange = (event: React.FormEvent<HTMLFormElement>) => {
    const data = new FormData(event.currentTarget);
    const min = String(data.get("minHeadcount") ?? "");
    const max = String(data.get("maxHeadcount") ?? "");
    if (min !== "" && max !== "" && Number(min) > Number(max)) {
      event.preventDefault();
      setHeadcountRangeInvalid(true);
    }
  };
  return (
    <li className="rounded-lg border border-border bg-background p-3">
      <form
        action={formAction}
        className="flex flex-col gap-3"
        onSubmit={checkHeadcountRange}
      >
        <input type="hidden" name="kind" value="definition" />
        <input type="hidden" name="roleId" value={roleId} />
        <input type="hidden" name="threadId" value={threadId} />
        <input
          type="hidden"
          name="currentVersionId"
          value={currentVersionId ?? ""}
        />
        <input type="hidden" name="lockVersion" value={lockVersion ?? ""} />
        <input type="hidden" name="definitionId" value={definition.id} />

        {feedbackNode}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${definition.id}-name`}>
            {t("checklist.definitions.fields.name")}
          </Label>
          <Input
            id={`${definition.id}-name`}
            name="name"
            defaultValue={definition.name}
            maxLength={80}
            required
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${definition.id}-raised`}>
              {t("checklist.definitions.fields.minRaised")}
            </Label>
            <Input
              id={`${definition.id}-raised`}
              name="minTotalRaisedUsdMillions"
              type="number"
              min={0}
              inputMode="numeric"
              defaultValue={Math.round(predicate.minTotalRaisedUsd / 1_000_000)}
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${definition.id}-growth`}>
              {t("checklist.definitions.fields.minGrowth")}
            </Label>
            <Input
              id={`${definition.id}-growth`}
              name="minHeadcountGrowthPctPerYear"
              type="number"
              min={0}
              max={500}
              inputMode="numeric"
              defaultValue={predicate.minHeadcountGrowthPctPerYear}
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${definition.id}-founded`}>
              {t("checklist.definitions.fields.foundedAfter")}
            </Label>
            <Input
              id={`${definition.id}-founded`}
              name="foundedAfter"
              type="number"
              inputMode="numeric"
              defaultValue={predicate.foundedAfter ?? ""}
              placeholder={t(
                "checklist.definitions.fields.foundedAfterPlaceholder",
              )}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${definition.id}-measured`}>
              {t("checklist.definitions.fields.measured")}
            </Label>
            <Select name="measured" defaultValue={predicate.measured}>
              <SelectTrigger
                aria-describedby={`${definition.id}-measured-hint`}
                id={`${definition.id}-measured`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="while_there">
                  {t("checklist.definitions.measured.while_there")}
                </SelectItem>
                <SelectItem value="today">
                  {t("checklist.definitions.measured.today")}
                </SelectItem>
              </SelectContent>
            </Select>
            <FieldDescription id={`${definition.id}-measured-hint`}>
              {t("checklist.definitions.fields.measuredHint")}
            </FieldDescription>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${definition.id}-min-headcount`}>
              {t("checklist.definitions.fields.minHeadcount")}
            </Label>
            <Input
              aria-describedby={headcountDescribedBy}
              aria-invalid={headcountRangeInvalid ? true : undefined}
              defaultValue={predicate.minHeadcount ?? ""}
              id={`${definition.id}-min-headcount`}
              inputMode="numeric"
              min={1}
              name="minHeadcount"
              onChange={() => setHeadcountRangeInvalid(false)}
              placeholder={t(
                "checklist.definitions.fields.headcountPlaceholder",
              )}
              step={1}
              type="number"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${definition.id}-max-headcount`}>
              {t("checklist.definitions.fields.maxHeadcount")}
            </Label>
            <Input
              aria-describedby={headcountDescribedBy}
              aria-invalid={headcountRangeInvalid ? true : undefined}
              defaultValue={predicate.maxHeadcount ?? ""}
              id={`${definition.id}-max-headcount`}
              inputMode="numeric"
              min={1}
              name="maxHeadcount"
              onChange={() => setHeadcountRangeInvalid(false)}
              placeholder={t(
                "checklist.definitions.fields.headcountPlaceholder",
              )}
              step={1}
              type="number"
            />
          </div>
        </div>
        {headcountRangeInvalid ? (
          <FieldError id={headcountErrorId}>
            {t("checklist.definitions.fields.headcountRangeError")}
          </FieldError>
        ) : null}

        <FieldSet className="gap-1.5">
          <FieldLegend variant="label">
            {t("checklist.definitions.fields.fundingStages")}
          </FieldLegend>
          <FieldDescription>
            {t("checklist.definitions.fields.fundingStagesHint")}
          </FieldDescription>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {sourcingChecklistFundingStages.map((stage) => (
              <label key={stage} className="flex items-center gap-2 type-body">
                <Checkbox
                  checked={stages.has(stage)}
                  onCheckedChange={(checked) =>
                    setStages((previous) => {
                      const next = new Set(previous);
                      if (checked) next.add(stage);
                      else next.delete(stage);
                      return next;
                    })
                  }
                />
                {t(`checklist.definitions.stages.${stage}`)}
              </label>
            ))}
          </div>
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
          <input
            type="hidden"
            name="fundingStages"
            value={orderedStages.join(",")}
          />
        </FieldSet>

        <div className="flex flex-col gap-2 sm:flex-row sm:gap-4">
          <label className="flex items-center gap-2 type-body">
            <Checkbox
              defaultChecked={predicate.notAcquired}
              name="notAcquired"
              uncheckedValue="false"
              value="true"
            />
            {t("checklist.definitions.fields.notAcquired")}
          </label>
          <label className="flex items-center gap-2 type-body">
            <Checkbox
              defaultChecked={predicate.notPublic}
              name="notPublic"
              uncheckedValue="false"
              value="true"
            />
            {t("checklist.definitions.fields.notPublic")}
          </label>
        </div>

        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={() => setEditing(false)}
          >
            {t("checklist.definitions.cancel")}
          </Button>
          <Button type="submit" disabled={isPending}>
            {isPending
              ? t("checklist.definitions.saving")
              : t("checklist.definitions.save")}
          </Button>
        </div>
      </form>
    </li>
  );
}

/**
 * S1 (PRO-300). A checklist version's Sourcing card: three always-visible
 * sections -- Search pool (the same recall-safe filter chips a legacy
 * version shows), Requirements (code-checked at run time, near-miss banded)
 * and Preferences (ranks what passes) -- in place of
 * `sourcing-strategy.tsx`'s Filters/Ranking tabs, which remain the reader for
 * a legacy version. Every row shares one remove action and one pending/alert
 * region, following `SourcingStrategy`'s own "one request in flight" choice.
 */
export function SourcingChecklist({
  archived: roleArchived,
  footer = null,
  view,
}: {
  archived: boolean;
  footer?: ReactNode;
  view: SourcingWorkspaceView;
}) {
  // PRO-327: an archived chat is as read-only as an archived Role.
  const archived = roleArchived || view.threadArchived;
  const t = useTranslations("Product.Role.sourcing");
  const format = useFormatter();
  const [state, formAction, isPending] = useActionState(
    (previousState: SourcingActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return removeSourcingStrategyFilterAction(previousState, formData);
    },
    idleSourcingActionState,
  );
  useSourcingPollHold(isPending);
  const canRemove = !archived && view.brainApproved;
  const definitionNames = new Map(
    view.checklistDefinitions.map((definition) => [
      definition.id,
      definition.name,
    ]),
  );
  const feedback = actionFeedback(t, state);

  return (
    <Card className="gap-0 overflow-clip py-0">
      <div className="border-b px-4 py-3">
        <h2 className="type-section-title">{t("checklist.title")}</h2>
      </div>

      {feedback === null ? null : (
        <div className="px-4 pt-3">
          <Alert variant={feedback.variant} role="alert">
            <AlertDescription>{feedback.text}</AlertDescription>
          </Alert>
        </div>
      )}

      <div className="flex flex-col gap-6 p-4">
        <form action={formAction} className="flex flex-col gap-6">
          <input type="hidden" name="roleId" value={view.roleId} />
          <input type="hidden" name="threadId" value={view.threadId ?? ""} />
          <input
            type="hidden"
            name="currentVersionId"
            value={view.currentVersionId ?? ""}
          />
          <input
            type="hidden"
            name="lockVersion"
            value={view.lockVersion ?? ""}
          />

          <section aria-labelledby="checklist-pool-heading">
            <h3
              id="checklist-pool-heading"
              className="pb-1 type-label font-medium"
            >
              {t("checklist.sections.pool")}
            </h3>
            <p className="pb-3 type-caption text-muted-foreground">
              {t("checklist.sections.poolDescription")}
            </p>
            {view.filterGroups.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-center type-body text-muted-foreground">
                {t("strategy.filtersEmpty")}
              </p>
            ) : (
              <dl className="flex flex-col gap-3">
                {view.filterGroups.map((group) => (
                  <div
                    key={group.group}
                    className="grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-4"
                  >
                    <dt className="type-label text-muted-foreground sm:h-8">
                      {t(`strategy.groups.${group.group}`)}
                    </dt>
                    <dd>
                      <ul className="flex flex-wrap gap-2">
                        {group.chips.map((chip) => (
                          <FilterChip
                            key={chip.key}
                            chip={chip}
                            canRemove={canRemove}
                            format={format}
                            isPending={isPending}
                            t={t}
                          />
                        ))}
                      </ul>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          <section aria-labelledby="checklist-requirements-heading">
            <h3
              id="checklist-requirements-heading"
              className="pb-1 type-label font-medium"
            >
              {t("checklist.sections.requirements")}
            </h3>
            <p className="pb-3 type-caption text-muted-foreground">
              {t("checklist.sections.requirementsDescription")}
            </p>
            {view.checklistRequirements.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-center type-body text-muted-foreground">
                {t("checklist.requirementsEmpty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {view.checklistRequirements.map((requirement) => (
                  <RequirementRow
                    key={requirement.id}
                    canRemove={canRemove}
                    currentVersionId={view.currentVersionId}
                    definitionNames={definitionNames}
                    isPending={isPending}
                    lockVersion={view.lockVersion}
                    passedCount={requirementPassedCount(view, requirement.id)}
                    requirement={requirement}
                    roleId={view.roleId}
                    threadId={view.threadId ?? ""}
                    t={t}
                  />
                ))}
              </ul>
            )}
          </section>
        </form>

        {/* S3 (PRO-302): a definition edit posts through its own form -- HTML
          forbids nesting a `<form>` inside the one above, and the removal
          action's field set (`chipKey`) does not fit the structured edit
          fields anyway. */}
        {view.checklistDefinitions.length === 0 ? null : (
          <section aria-labelledby="checklist-definitions-heading">
            <h3
              id="checklist-definitions-heading"
              className="pb-1 type-label font-medium"
            >
              {t("checklist.definitions.title")}
            </h3>
            <p className="pb-3 type-caption text-muted-foreground">
              {t("checklist.definitions.description")}
            </p>
            <ul className="flex flex-col gap-2">
              {view.checklistDefinitions.map((definition) => (
                <DefinitionRow
                  key={definition.id}
                  canEdit={canRemove}
                  definition={definition}
                  format={format}
                  roleId={view.roleId}
                  threadId={view.threadId ?? ""}
                  currentVersionId={view.currentVersionId}
                  lockVersion={view.lockVersion}
                  t={t}
                />
              ))}
            </ul>
          </section>
        )}

        <form action={formAction} className="flex flex-col gap-6">
          <input type="hidden" name="roleId" value={view.roleId} />
          <input type="hidden" name="threadId" value={view.threadId ?? ""} />
          <input
            type="hidden"
            name="currentVersionId"
            value={view.currentVersionId ?? ""}
          />
          <input
            type="hidden"
            name="lockVersion"
            value={view.lockVersion ?? ""}
          />

          <section aria-labelledby="checklist-preferences-heading">
            <h3
              id="checklist-preferences-heading"
              className="pb-1 type-label font-medium"
            >
              {t("checklist.sections.preferences")}
            </h3>
            <p className="pb-3 type-caption text-muted-foreground">
              {t("checklist.sections.preferencesDescription")}
            </p>
            {view.ranking.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-center type-body text-muted-foreground">
                {t("checklist.preferencesEmpty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {view.ranking.map((criterion) => (
                  <PreferenceRow
                    key={criterion.key}
                    canRemove={canRemove}
                    criterion={criterion}
                    currentVersionId={view.currentVersionId}
                    isPending={isPending}
                    lockVersion={view.lockVersion}
                    roleId={view.roleId}
                    threadId={view.threadId ?? ""}
                    t={t}
                  />
                ))}
              </ul>
            )}
          </section>
        </form>
      </div>

      {view.hasStrategy && !canRemove ? (
        <p className="px-4 pb-4 type-caption text-muted-foreground">
          {roleArchived
            ? t("strategy.notEditableArchived")
            : view.threadArchived
              ? t("strategy.notEditableThreadArchived")
              : t("strategy.notEditableBrainNotApproved")}
        </p>
      ) : null}

      {view.versionMeta === null ? null : (
        <p className="border-t px-4 py-2 type-caption text-muted-foreground">
          {view.versionMeta.source === "prompt_generated"
            ? t("strategy.versionMetaFromChat", {
                number: view.versionMeta.versionNumber,
              })
            : view.versionMeta.createdByName === null
              ? t("strategy.versionMetaUnknownAuthor", {
                  number: view.versionMeta.versionNumber,
                })
              : t("strategy.versionMeta", {
                  name: view.versionMeta.createdByName,
                  number: view.versionMeta.versionNumber,
                })}
        </p>
      )}

      {footer}
    </Card>
  );
}
