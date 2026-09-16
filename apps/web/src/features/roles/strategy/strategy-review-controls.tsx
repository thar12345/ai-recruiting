"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";

import type {
  StrategyWorkspaceSnapshot,
  StrategyWorkspaceVersionSnapshot,
} from "@provena/application";
import {
  strategyBooleanGroupV1Schema,
  strategyBooleanGroupV2Schema,
  strategyBooleanGroupV3Schema,
  strategyCriterionV1Schema,
  strategyDirectEditV1Schema,
  strategyDirectEditV2Schema,
  strategyDirectEditV3Schema,
  strategyEmploymentFields,
  strategyEmploymentFieldsV2,
  strategyEmploymentPredicateGroupV1Schema,
  strategyEmploymentPredicateGroupV2Schema,
  strategyEmploymentPredicateGroupV3Schema,
  strategyFilterLeafV1Schema,
  strategyFilterLeafV3Schema,
  strategyFiltersV1Schema,
  strategyFiltersV2Schema,
  strategyFiltersV3Schema,
  strategySetFields,
  strategyTextFields,
  type StrategyBooleanGroupV3,
  type StrategyContentV1,
  type StrategyContentV2,
  type StrategyContentV3,
  type StrategyCriteriaV1,
  type StrategyCriterionV1,
  type StrategyEmploymentFilterLeafV3,
  type StrategyEmploymentPredicateGroupV3,
  type StrategyEmploymentScopeV1,
  type StrategyEnumSetFieldV3,
  type StrategyFilterLeafV3,
  type StrategyHardConstraintV3,
  type StrategySameEmploymentGroupV3,
  type StrategySameEmploymentHardConstraintV3,
} from "@provena/contracts/browser";
import {
  compareStrategyContentV2,
  compareStrategyContentV3,
  evaluateStrategyDirectEditV1,
  normalizeStrategyReason,
  strategyBooleanFieldsV3,
  strategyEmploymentFieldsV3,
  strategyEnumSetFieldsV3,
  strategyEnumSetMaximumValuesV3,
  strategyEnumSetVocabularyV3,
  strategyIntegerBoundFieldsV3,
  strategyRecencyFieldsV3,
  strategyTextFieldsV3,
  type StrategyRouteV3,
} from "@provena/domain";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckCircle2Icon,
  PencilIcon,
  PlusIcon,
  ShieldAlertIcon,
  Trash2Icon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StrategyRoutesSummary } from "@/features/roles/strategy/strategy-routes-summary";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  idleStrategyApprovalActionState,
  idleStrategyEditActionState,
  type StrategyReviewActionErrorCode,
} from "@/features/roles/strategy/strategy-review-action-state";
import {
  approveStrategyAction,
  editStrategyAction,
} from "@/features/roles/strategy/strategy-review-actions";

type EditorMode = "criteria" | "filters" | "hard_exclusion_bundle";
type FiltersSchemaVersion = 1 | 2 | 3;
type VersionedStrategyContent =
  StrategyContentV1 | StrategyContentV2 | StrategyContentV3;
type StrategyEditableVersion = Omit<
  StrategyWorkspaceVersionSnapshot,
  "content" | "filtersSchemaVersion"
> &
  (
    | Readonly<{ content: StrategyContentV1; filtersSchemaVersion: 1 }>
    | Readonly<{ content: StrategyContentV2; filtersSchemaVersion: 2 }>
    | Readonly<{ content: StrategyContentV3; filtersSchemaVersion: 3 }>
  );
type StrategyEditableFilters = Readonly<{
  hardConstraints: readonly StrategyHardConstraintV3[];
  root: StrategyBooleanGroupV3;
  routes?: readonly StrategyRouteV3[];
  schemaVersion: FiltersSchemaVersion;
}>;
type StrategyEditableContent = Readonly<{
  criteria: StrategyCriteriaV1;
  filters: StrategyEditableFilters;
}>;
type StrategyEditSession = Readonly<{
  idempotencyKey: string;
  mode: EditorMode;
  version: StrategyEditableVersion;
  workspace: StrategyWorkspaceSnapshot;
}>;
type StrategyApprovalSession = Readonly<{
  idempotencyKey: string;
  version: StrategyWorkspaceVersionSnapshot;
  workspace: StrategyWorkspaceSnapshot;
}>;
type DocumentChild = StrategyBooleanGroupV3["children"][number];
type PredicateChild = StrategyEmploymentPredicateGroupV3["children"][number];
type LeafKind = StrategyFilterLeafV3["kind"];
type LeafContext = "hard" | "root";

const legacyLeafKinds = [
  "text",
  "set",
  "integer_bound",
  "tenure_months",
  "radius",
  "boolean",
] as const satisfies readonly LeafKind[];
const leafKindsV3 = [
  "text",
  "set",
  "enum_set",
  "integer_bound",
  "tenure_months",
  "recency_months",
  "radius",
  "boolean",
] as const satisfies readonly LeafKind[];
const yearsBoundFields = new Set<string>([
  "current_company_tenure_years",
  "years_of_experience",
]);
const comparisonValues = ["gt", "gte", "lt", "lte"] as const;
const employmentScopes = [
  "current",
  "past",
  "any",
] as const satisfies readonly StrategyEmploymentScopeV1[];
const selectClassName =
  "h-8 w-full rounded-lg border border-input bg-background px-2 type-control outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const fieldMessageKeys = Object.freeze({
  any_company_domain: "anyCompanyDomain",
  any_company_industry: "anyCompanyIndustry",
  any_company_name: "anyCompanyName",
  any_function: "anyFunction",
  any_seniority: "anySeniority",
  any_title: "anyTitle",
  current_company_domain: "currentCompanyDomain",
  current_company_headcount: "currentCompanyHeadcount",
  current_company_industry: "currentCompanyIndustry",
  current_company_name: "currentCompanyName",
  current_company_status: "currentCompanyStatus",
  current_company_tenure_years: "currentCompanyTenureYears",
  current_company_type: "currentCompanyType",
  current_function: "currentFunction",
  current_role_description: "currentRoleDescription",
  current_role_is_primary: "currentRoleIsPrimary",
  current_role_tenure: "currentRoleTenure",
  current_seniority: "currentSeniority",
  current_title: "currentTitle",
  education_field_of_study: "educationFieldOfStudy",
  headline: "headline",
  no_current_employment: "noCurrentEmployment",
  open_to_work: "openToWork",
  past_company_domain: "pastCompanyDomain",
  past_company_headcount: "pastCompanyHeadcount",
  past_company_industry: "pastCompanyIndustry",
  past_company_name: "pastCompanyName",
  past_function: "pastFunction",
  past_role_ended_within: "pastRoleEndedWithin",
  past_seniority: "pastSeniority",
  past_title: "pastTitle",
  person_city: "personCity",
  person_country: "personCountry",
  person_location: "personLocation",
  person_region: "personRegion",
  profile_summary: "profileSummary",
  profile_updated_within: "profileUpdatedWithin",
  recently_changed_jobs: "recentlyChangedJobs",
  skill: "skill",
  years_of_experience: "yearsOfExperience",
} as const);
type FilterField = keyof typeof fieldMessageKeys;

function nextKey(prefix: "criterion" | "filter" | "group"): string {
  return `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
}

function compareUtf8(left: string, right: string): number {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  const sharedLength = Math.min(leftBytes.length, rightBytes.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const difference = (leftBytes[index] ?? 0) - (rightBytes[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return leftBytes.length - rightBytes.length;
}

function normalizedReason(value: string): string | null {
  return normalizeStrategyReason(value);
}

function hasFiltersVersion<Version extends FiltersSchemaVersion>(
  content: VersionedStrategyContent,
  schemaVersion: Version,
): content is Extract<
  VersionedStrategyContent,
  Readonly<{ filters: Readonly<{ schemaVersion: Version }> }>
> {
  return content.filters.schemaVersion === schemaVersion;
}

function editableVersion(
  version: StrategyWorkspaceVersionSnapshot,
): StrategyEditableVersion | null {
  const content: VersionedStrategyContent | null = version.content;
  const filtersSchemaVersion: number | null = version.filtersSchemaVersion;
  if (content === null) return null;
  if (filtersSchemaVersion === 1 && hasFiltersVersion(content, 1)) {
    return Object.freeze({ ...version, content, filtersSchemaVersion: 1 });
  }
  if (filtersSchemaVersion === 2 && hasFiltersVersion(content, 2)) {
    return Object.freeze({ ...version, content, filtersSchemaVersion: 2 });
  }
  if (filtersSchemaVersion === 3 && hasFiltersVersion(content, 3)) {
    return Object.freeze({ ...version, content, filtersSchemaVersion: 3 });
  }
  return null;
}

/**
 * Persisted display text is also used as an audit representation, so it may
 * carry stable filter references that are useful to the system but noisy for
 * a reviewer. Keep that durable text intact and remove only those references
 * from the product-facing summary. Named routes have their own readable list
 * below the Filters block, so their canonical lines would be duplicate detail.
 */
function readableStrategyDisplayText(
  text: string,
  mode: "criteria" | "filters",
  labels: Readonly<{
    comparisons: Readonly<Record<(typeof comparisonValues)[number], string>>;
    criteria: Readonly<{
      hardExclude: string;
      penaltyHigh: string;
      penaltyLow: string;
      penaltyMedium: string;
      positiveHigh: string;
      positiveLow: string;
      positiveMedium: string;
    }>;
  }>,
): string {
  return text
    .split("\n")
    .filter((line) => mode !== "filters" || !line.startsWith("Route: "))
    .map((line) => {
      let readableLine = line;
      const hardSuffix = readableLine.indexOf(" [hard: ");
      if (hardSuffix >= 0 && readableLine.endsWith("]")) {
        readableLine = readableLine.slice(0, hardSuffix);
      }
      const hardExclude = readableLine.indexOf("[hard exclude: ");
      if (hardExclude >= 0) {
        const referenceEnd = readableLine.indexOf("]", hardExclude);
        if (referenceEnd >= 0) {
          readableLine = `${readableLine.slice(0, hardExclude)}${labels.criteria.hardExclude}${readableLine.slice(referenceEnd + 1)}`;
        }
      }
      const readableTokens = [
        ["[positive: low]", labels.criteria.positiveLow],
        ["[positive: medium]", labels.criteria.positiveMedium],
        ["[positive: high]", labels.criteria.positiveHigh],
        ["[penalty: low]", labels.criteria.penaltyLow],
        ["[penalty: medium]", labels.criteria.penaltyMedium],
        ["[penalty: heavy]", labels.criteria.penaltyHigh],
        ...comparisonValues.map((comparison) => [
          ` ${comparison} `,
          ` ${labels.comparisons[comparison].toLocaleLowerCase()} `,
        ]),
      ] as const;
      return readableTokens.reduce(
        (readable, [technical, friendly]) =>
          readable.split(technical).join(friendly),
        readableLine,
      );
    })
    .join("\n");
}

function isComparison(
  value: string,
): value is (typeof comparisonValues)[number] {
  return comparisonValues.some((comparison) => comparison === value);
}

function isDocumentGroup(node: DocumentChild): node is StrategyBooleanGroupV3 {
  return (node.kind === "all" || node.kind === "any") && "children" in node;
}

function isPredicateGroup(
  node: PredicateChild,
): node is StrategyEmploymentPredicateGroupV3 {
  return (node.kind === "all" || node.kind === "any") && "children" in node;
}

function predicateLeafCount(group: StrategyEmploymentPredicateGroupV3): number {
  return group.children.reduce(
    (count, child) =>
      count + (isPredicateGroup(child) ? predicateLeafCount(child) : 1),
    0,
  );
}

function documentLeafCount(group: StrategyBooleanGroupV3): number {
  return group.children.reduce((count, child) => {
    if (isDocumentGroup(child)) return count + documentLeafCount(child);
    if (child.kind === "same_employment") {
      return count + predicateLeafCount(child.predicate);
    }
    return count + 1;
  }, 0);
}

function filtersLeafCount(filters: StrategyEditableFilters): number {
  return (
    documentLeafCount(filters.root) +
    filters.hardConstraints.reduce(
      (count, constraint) =>
        count +
        (constraint.kind === "same_employment_hard"
          ? predicateLeafCount(constraint.predicate)
          : 1),
      0,
    )
  );
}

function pickField<Field extends string>(
  fields: readonly Field[],
  value: string,
): Field | null {
  return fields.find((field) => field === value) ?? null;
}

function titleField(scope: StrategyEmploymentScopeV1) {
  if (scope === "past") return "past_title" as const;
  if (scope === "any") return "any_title" as const;
  return "current_title" as const;
}

function defaultLeaf(
  kind: LeafKind,
  context: LeafContext,
  scope?: StrategyEmploymentScopeV1,
  stableId?: string,
  personFieldDefaults = false,
): StrategyFilterLeafV3 {
  const id = stableId ?? nextKey("filter");
  if (kind === "text") {
    return Object.freeze({
      field: scope === undefined ? "headline" : titleField(scope),
      id,
      kind,
      match: context === "hard" ? "phrase" : "all_words",
      polarity: context === "hard" ? "exclude" : "include",
      value: "",
    });
  }
  if (kind === "set") {
    return Object.freeze({
      field: scope === undefined ? "person_country" : titleField(scope),
      id,
      kind,
      polarity: context === "hard" ? "exclude" : "include",
      values: Object.freeze([]),
    });
  }
  if (kind === "enum_set") {
    return Object.freeze({
      field:
        scope === "current"
          ? "current_seniority"
          : scope === "past"
            ? "past_seniority"
            : "any_seniority",
      id,
      kind,
      values: Object.freeze([]),
    });
  }
  if (kind === "integer_bound") {
    return personFieldDefaults
      ? Object.freeze({
          comparison: "gte",
          field: "years_of_experience",
          id,
          kind,
          value: 0,
        })
      : Object.freeze({
          comparison: "lte",
          field:
            scope === "past"
              ? "past_company_headcount"
              : "current_company_headcount",
          id,
          kind,
          value: 1,
        });
  }
  if (kind === "recency_months") {
    return Object.freeze({
      field:
        scope === "past" ? "past_role_ended_within" : "profile_updated_within",
      id,
      kind,
      months: 12,
    });
  }
  if (kind === "tenure_months") {
    return Object.freeze({
      comparison: "gte",
      field: "current_role_tenure",
      id,
      kind,
      months: 0,
    });
  }
  if (kind === "radius") {
    return Object.freeze({
      center: Object.freeze({ kind: "label", value: "" }),
      field: "person_location",
      id,
      kind,
      radiusKm: 25,
      relation: context === "hard" ? "outside" : "within",
    });
  }
  return Object.freeze({
    field: personFieldDefaults ? "open_to_work" : "current_role_is_primary",
    id,
    kind: "boolean",
    value: true,
  });
}

function defaultEmploymentLeaf(
  scope: StrategyEmploymentScopeV1,
): StrategyEmploymentFilterLeafV3 {
  return defaultLeaf("text", "root", scope) as StrategyEmploymentFilterLeafV3;
}

function moveItem<T>(values: readonly T[], index: number, offset: -1 | 1) {
  const target = index + offset;
  if (target < 0 || target >= values.length) return values;
  const changed = [...values];
  const current = changed[index];
  const replacement = changed[target];
  if (current === undefined || replacement === undefined) return values;
  changed[index] = replacement;
  changed[target] = current;
  return Object.freeze(changed);
}

function orderedCriteria(items: readonly StrategyCriterionV1[]) {
  return Object.freeze(
    items.map((item, ordinal) => Object.freeze({ ...item, ordinal })),
  );
}

function weightLabel(effect: "penalty" | "positive", magnitude: 1 | 2 | 3) {
  if (magnitude === 1) return "low" as const;
  if (magnitude === 2) return "medium" as const;
  return effect === "penalty" ? ("heavy" as const) : ("high" as const);
}

function compatibleTextMatch(
  polarity: "exclude" | "include",
  current: "all_words" | "phrase",
) {
  return polarity === "exclude" ? ("phrase" as const) : current;
}

function scoredEffect(effect: StrategyCriterionV1["effect"]) {
  return effect === "penalty" ? ("penalty" as const) : ("positive" as const);
}

function scopedFields<Field extends FilterField>(
  fields: readonly Field[],
  filtersSchemaVersion: FiltersSchemaVersion,
  scope: StrategyEmploymentScopeV1 | undefined,
  personOnly: boolean,
): readonly Field[] {
  const employmentFields: readonly string[] =
    filtersSchemaVersion === 3
      ? strategyEmploymentFieldsV3
      : filtersSchemaVersion === 2
        ? strategyEmploymentFieldsV2
        : strategyEmploymentFields;
  return fields.filter((field) =>
    scope === undefined
      ? !personOnly || !employmentFields.includes(field)
      : employmentFields.includes(field) && field.startsWith(`${scope}_`),
  );
}

/** Top-level V3 hard numbers, recency and signals may only use person-scope fields. */
function leafFieldOptions(
  kind: LeafKind,
  context: LeafContext,
  filtersSchemaVersion: FiltersSchemaVersion,
  scope: StrategyEmploymentScopeV1 | undefined,
): readonly FilterField[] {
  const personOnly = context === "hard" && scope === undefined;
  if (kind === "text") {
    return scopedFields<FilterField>(
      filtersSchemaVersion === 3 ? strategyTextFieldsV3 : strategyTextFields,
      filtersSchemaVersion,
      scope,
      false,
    );
  }
  if (kind === "set") {
    return scopedFields(strategySetFields, filtersSchemaVersion, scope, false);
  }
  if (kind === "enum_set") {
    return scopedFields(
      strategyEnumSetFieldsV3,
      filtersSchemaVersion,
      scope,
      false,
    );
  }
  if (kind === "integer_bound") {
    return scopedFields(
      strategyIntegerBoundFieldsV3,
      filtersSchemaVersion,
      scope,
      personOnly,
    );
  }
  if (kind === "recency_months") {
    return scopedFields(
      strategyRecencyFieldsV3,
      filtersSchemaVersion,
      scope,
      personOnly,
    );
  }
  if (kind === "boolean") {
    return scopedFields(
      strategyBooleanFieldsV3,
      filtersSchemaVersion,
      scope,
      personOnly,
    );
  }
  return [];
}

function leafWithField(
  leaf: StrategyFilterLeafV3,
  value: string,
): StrategyFilterLeafV3 | null {
  if (leaf.kind === "text") {
    const field = pickField(strategyTextFieldsV3, value);
    if (field === null) return null;
    return field === "education_field_of_study"
      ? Object.freeze({
          ...leaf,
          field,
          match: "all_words" as const,
          polarity: "include" as const,
        })
      : Object.freeze({ ...leaf, field });
  }
  if (leaf.kind === "set") {
    const field = pickField(strategySetFields, value);
    return field === null ? null : Object.freeze({ ...leaf, field });
  }
  if (leaf.kind === "enum_set") {
    const field = pickField(strategyEnumSetFieldsV3, value);
    if (field === null) return null;
    const vocabulary = strategyEnumSetVocabularyV3(field);
    return Object.freeze({
      ...leaf,
      field,
      values: Object.freeze(
        leaf.values.filter((item) => vocabulary.includes(item)),
      ),
    });
  }
  if (leaf.kind === "integer_bound") {
    const field = pickField(strategyIntegerBoundFieldsV3, value);
    return field === null ? null : Object.freeze({ ...leaf, field });
  }
  if (leaf.kind === "recency_months") {
    const field = pickField(strategyRecencyFieldsV3, value);
    return field === null ? null : Object.freeze({ ...leaf, field });
  }
  if (leaf.kind === "boolean") {
    const field = pickField(strategyBooleanFieldsV3, value);
    return field === null ? null : Object.freeze({ ...leaf, field });
  }
  return null;
}

function availableLeafKinds(
  context: LeafContext,
  filtersSchemaVersion: FiltersSchemaVersion,
  scope: StrategyEmploymentScopeV1 | undefined,
): readonly LeafKind[] {
  if (filtersSchemaVersion !== 3) {
    return context === "hard" && scope === undefined
      ? ["text", "set", "radius"]
      : scope === "past" || scope === "any"
        ? ["text", "set"]
        : scope === "current"
          ? ["text", "set", "integer_bound", "tenure_months", "boolean"]
          : legacyLeafKinds;
  }
  if (scope === "current") {
    return [
      "text",
      "set",
      "enum_set",
      "integer_bound",
      "tenure_months",
      "boolean",
    ];
  }
  if (scope === "past") {
    return ["text", "set", "enum_set", "integer_bound", "recency_months"];
  }
  if (scope === "any") return ["text", "set", "enum_set"];
  return context === "hard"
    ? ["text", "set", "integer_bound", "recency_months", "radius", "boolean"]
    : leafKindsV3;
}

function EnumValueLabel({
  field,
  value,
}: Readonly<{ field: StrategyEnumSetFieldV3; value: string }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  if (field !== "current_company_status") return value;
  if (value === "active") return t("companyStatuses.active");
  if (value === "deleted") return t("companyStatuses.deleted");
  return value;
}

function LeafEditor({
  context,
  filtersSchemaVersion,
  leaf,
  onChange,
  scope,
}: Readonly<{
  context: LeafContext;
  filtersSchemaVersion: FiltersSchemaVersion;
  leaf: StrategyFilterLeafV3;
  onChange: (leaf: StrategyFilterLeafV3) => void;
  scope?: StrategyEmploymentScopeV1;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  const availableKinds = availableLeafKinds(
    context,
    filtersSchemaVersion,
    scope,
  );
  const fieldOptions = leafFieldOptions(
    leaf.kind,
    context,
    filtersSchemaVersion,
    scope,
  );
  const showFieldSelect =
    leaf.kind === "text" ||
    leaf.kind === "set" ||
    (filtersSchemaVersion === 3 &&
      (leaf.kind === "enum_set" ||
        leaf.kind === "integer_bound" ||
        leaf.kind === "recency_months" ||
        leaf.kind === "boolean"));
  const fieldOfStudy =
    leaf.kind === "text" && leaf.field === "education_field_of_study";
  const yearsBound =
    leaf.kind === "integer_bound" && yearsBoundFields.has(leaf.field);
  const leafSchema =
    filtersSchemaVersion === 3
      ? strategyFilterLeafV3Schema
      : strategyFilterLeafV1Schema;
  const inputId = useId();
  const leafErrorId = `${inputId}-error`;
  const valuesHelpId = `${inputId}-values-help`;
  const leafIsValid = leafSchema.safeParse(leaf).success;
  const valueIsValid = leafSchema.safeParse(
    leaf.kind === "radius"
      ? {
          ...leaf,
          center: { kind: "label", value: "Valid location" },
        }
      : leaf,
  ).success;
  const centerIsValid = leafSchema.safeParse(
    leaf.kind === "radius" ? { ...leaf, radiusKm: 1 } : leaf,
  ).success;
  const invalidValueProps = valueIsValid
    ? {}
    : ({
        "aria-describedby": leafErrorId,
        "aria-invalid": true,
      } as const);
  const invalidCenterProps = centerIsValid
    ? {}
    : ({
        "aria-describedby": leafErrorId,
        "aria-invalid": true,
      } as const);
  const setValueDescriptionIds = valueIsValid
    ? valuesHelpId
    : `${valuesHelpId} ${leafErrorId}`;

  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${inputId}-kind`}>{t("conditionType")}</Label>
        <select
          className={selectClassName}
          id={`${inputId}-kind`}
          onChange={(event) => {
            const kind = availableKinds.find(
              (value) => value === event.target.value,
            );
            if (kind === undefined) return;
            if (!confirm(t("replaceConditionConfirm"))) return;
            onChange(
              defaultLeaf(
                kind,
                context,
                scope,
                leaf.id,
                filtersSchemaVersion === 3 && scope === undefined,
              ),
            );
          }}
          value={leaf.kind}
        >
          {availableKinds.map((kind) => (
            <option key={kind} value={kind}>
              {filtersSchemaVersion === 3
                ? t(`conditionTypesV3.${kind}`)
                : t(`conditionTypes.${kind}`)}
            </option>
          ))}
        </select>
      </div>

      {showFieldSelect ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${inputId}-field`}>{t("field")}</Label>
          <select
            className={selectClassName}
            id={`${inputId}-field`}
            onChange={(event) => {
              if (!fieldOptions.some((field) => field === event.target.value)) {
                return;
              }
              const changed = leafWithField(leaf, event.target.value);
              if (changed !== null) onChange(changed);
            }}
            value={leaf.field}
          >
            {fieldOptions.map((field) => (
              <option key={field} value={field}>
                {t(`fields.${fieldMessageKeys[field]}`)}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {(leaf.kind === "text" || leaf.kind === "set") && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${inputId}-polarity`}>{t("polarity")}</Label>
          <select
            className={selectClassName}
            id={`${inputId}-polarity`}
            onChange={(event) => {
              const polarity = event.target.value;
              if (polarity !== "include" && polarity !== "exclude") return;
              if (context === "root" && polarity === "exclude") return;
              if (fieldOfStudy && polarity === "exclude") return;
              if (leaf.kind === "text") {
                onChange(
                  Object.freeze({
                    ...leaf,
                    match: compatibleTextMatch(polarity, leaf.match),
                    polarity,
                  }),
                );
              } else {
                onChange(Object.freeze({ ...leaf, polarity }));
              }
            }}
            value={leaf.polarity}
          >
            <option value="include">{t("include")}</option>
            {context === "hard" && !fieldOfStudy ? (
              <option value="exclude">{t("exclude")}</option>
            ) : null}
          </select>
        </div>
      )}

      {leaf.kind === "text" ? (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${inputId}-match`}>{t("match")}</Label>
            <select
              className={selectClassName}
              id={`${inputId}-match`}
              onChange={(event) => {
                const match = event.target.value;
                if (
                  match === "all_words" ||
                  (match === "phrase" && !fieldOfStudy)
                ) {
                  onChange(Object.freeze({ ...leaf, match }));
                }
              }}
              value={leaf.match}
            >
              {leaf.polarity === "include" ? (
                <option value="all_words">{t("allWords")}</option>
              ) : null}
              {fieldOfStudy ? null : (
                <option value="phrase">{t("phrase")}</option>
              )}
            </select>
            {fieldOfStudy ? (
              <p className="type-caption text-muted-foreground">
                {t("fieldOfStudyHelp")}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1 md:col-span-2">
            <Label htmlFor={`${inputId}-value`}>{t("value")}</Label>
            <Input
              {...invalidValueProps}
              id={`${inputId}-value`}
              onChange={(event) =>
                onChange(Object.freeze({ ...leaf, value: event.target.value }))
              }
              required
              value={leaf.value}
            />
          </div>
        </>
      ) : null}

      {leaf.kind === "set" ? (
        <fieldset className="flex flex-col gap-2 md:col-span-2">
          <legend className="type-label">{t("values")}</legend>
          {leaf.values.map((value, index) => {
            const valueId = `${inputId}-value-${index}`;
            return (
              <div className="flex items-end gap-2" key={index}>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Label htmlFor={valueId}>
                    {t("setValueLabel", { number: index + 1 })}
                  </Label>
                  <Input
                    aria-describedby={setValueDescriptionIds}
                    aria-invalid={!valueIsValid}
                    id={valueId}
                    onBlur={() => {
                      const isDomain = leaf.field.endsWith("_company_domain");
                      const normalized = leaf.values
                        .map((item) => item.normalize("NFC").trim())
                        .filter((item) => item.length > 0)
                        .map((item) => (isDomain ? item.toLowerCase() : item))
                        .filter(
                          (item, itemIndex, all) =>
                            all.indexOf(item) === itemIndex,
                        )
                        .sort(compareUtf8);
                      onChange(
                        Object.freeze({
                          ...leaf,
                          values: Object.freeze(normalized),
                        }),
                      );
                    }}
                    onChange={(event) => {
                      const values = leaf.values.map((item, itemIndex) =>
                        itemIndex === index ? event.target.value : item,
                      );
                      onChange(
                        Object.freeze({
                          ...leaf,
                          values: Object.freeze(values),
                        }),
                      );
                    }}
                    required
                    value={value}
                  />
                </div>
                <Button
                  aria-label={t("removeSetValue", { number: index + 1 })}
                  onClick={() =>
                    onChange(
                      Object.freeze({
                        ...leaf,
                        values: Object.freeze(
                          leaf.values.filter(
                            (_, valueIndex) => valueIndex !== index,
                          ),
                        ),
                      }),
                    )
                  }
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <Trash2Icon aria-hidden="true" />
                </Button>
              </div>
            );
          })}
          <Button
            className="self-start"
            disabled={leaf.values.length >= 25}
            onClick={() =>
              onChange(
                Object.freeze({
                  ...leaf,
                  values: Object.freeze([...leaf.values, ""]),
                }),
              )
            }
            size="sm"
            type="button"
            variant="outline"
          >
            <PlusIcon aria-hidden="true" />
            {t("addSetValue")}
          </Button>
          <p className="type-caption text-muted-foreground" id={valuesHelpId}>
            {t("valuesHelp")}
          </p>
        </fieldset>
      ) : null}

      {leaf.kind === "enum_set" ? (
        <fieldset
          aria-describedby={setValueDescriptionIds}
          className="flex flex-col gap-2 md:col-span-2"
        >
          <legend className="type-label">{t("values")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {strategyEnumSetVocabularyV3(leaf.field).map((label, index) => {
              const optionId = `${inputId}-enum-${index}`;
              const checked = leaf.values.includes(label);
              return (
                <div className="flex items-center gap-2" key={label}>
                  <input
                    checked={checked}
                    className="size-4 accent-primary"
                    disabled={
                      !checked &&
                      leaf.values.length >= strategyEnumSetMaximumValuesV3
                    }
                    id={optionId}
                    onChange={() =>
                      onChange(
                        Object.freeze({
                          ...leaf,
                          values: Object.freeze(
                            (checked
                              ? leaf.values.filter((value) => value !== label)
                              : [...leaf.values, label]
                            ).sort(compareUtf8),
                          ),
                        }),
                      )
                    }
                    type="checkbox"
                  />
                  <Label htmlFor={optionId}>
                    <EnumValueLabel field={leaf.field} value={label} />
                  </Label>
                </div>
              );
            })}
          </div>
          <p className="type-caption text-muted-foreground" id={valuesHelpId}>
            {t("enumValuesHelp", { maximum: strategyEnumSetMaximumValuesV3 })}
          </p>
        </fieldset>
      ) : null}

      {leaf.kind === "integer_bound" || leaf.kind === "tenure_months" ? (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${inputId}-comparison`}>{t("comparison")}</Label>
            <select
              className={selectClassName}
              id={`${inputId}-comparison`}
              onChange={(event) => {
                if (!isComparison(event.target.value)) return;
                onChange(
                  leaf.kind === "integer_bound"
                    ? Object.freeze({ ...leaf, comparison: event.target.value })
                    : Object.freeze({
                        ...leaf,
                        comparison: event.target.value,
                      }),
                );
              }}
              value={leaf.comparison}
            >
              {comparisonValues.map((comparison) => (
                <option key={comparison} value={comparison}>
                  {t(`comparisons.${comparison}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${inputId}-number`}>
              {leaf.kind === "integer_bound"
                ? yearsBound
                  ? t("years")
                  : t("people")
                : t("months")}
            </Label>
            <Input
              {...invalidValueProps}
              id={`${inputId}-number`}
              inputMode="numeric"
              max={
                leaf.kind === "integer_bound"
                  ? yearsBound
                    ? 60
                    : 10_000_000
                  : 600
              }
              min={leaf.kind === "integer_bound" && !yearsBound ? 1 : 0}
              onChange={(event) => {
                const number =
                  event.target.value === ""
                    ? Number.NaN
                    : Number(event.target.value);
                onChange(
                  leaf.kind === "integer_bound"
                    ? Object.freeze({ ...leaf, value: number })
                    : Object.freeze({ ...leaf, months: number }),
                );
              }}
              required
              step={1}
              type="number"
              value={
                Number.isFinite(
                  leaf.kind === "integer_bound" ? leaf.value : leaf.months,
                )
                  ? leaf.kind === "integer_bound"
                    ? leaf.value
                    : leaf.months
                  : ""
              }
            />
          </div>
        </>
      ) : null}

      {leaf.kind === "recency_months" ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${inputId}-recency`}>{t("withinMonths")}</Label>
          <Input
            {...invalidValueProps}
            id={`${inputId}-recency`}
            inputMode="numeric"
            max={120}
            min={1}
            onChange={(event) =>
              onChange(
                Object.freeze({
                  ...leaf,
                  months:
                    event.target.value === ""
                      ? Number.NaN
                      : Number(event.target.value),
                }),
              )
            }
            required
            step={1}
            type="number"
            value={Number.isFinite(leaf.months) ? leaf.months : ""}
          />
        </div>
      ) : null}

      {leaf.kind === "radius" ? (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${inputId}-center-kind`}>{t("centerKind")}</Label>
            <select
              className={selectClassName}
              id={`${inputId}-center-kind`}
              onChange={(event) => {
                const kind = event.target.value;
                if (kind !== "label" && kind !== "coordinates") return;
                if (!confirm(t("replaceCenterConfirm"))) return;
                onChange(
                  Object.freeze({
                    ...leaf,
                    center:
                      kind === "label"
                        ? Object.freeze({ kind: "label" as const, value: "" })
                        : Object.freeze({
                            kind: "coordinates" as const,
                            latitude: Number.NaN,
                            longitude: Number.NaN,
                          }),
                  }),
                );
              }}
              value={leaf.center.kind}
            >
              <option value="label">{t("centerKinds.label")}</option>
              <option value="coordinates">
                {t("centerKinds.coordinates")}
              </option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${inputId}-relation`}>{t("relation")}</Label>
            <select
              className={selectClassName}
              id={`${inputId}-relation`}
              onChange={(event) => {
                const relation = event.target.value;
                if (relation !== "within" && relation !== "outside") return;
                if (context === "root" && relation === "outside") return;
                onChange(Object.freeze({ ...leaf, relation }));
              }}
              value={leaf.relation}
            >
              <option value="within">{t("within")}</option>
              {context === "hard" ? (
                <option value="outside">{t("outside")}</option>
              ) : null}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${inputId}-radius`}>{t("radiusKm")}</Label>
            <Input
              {...invalidValueProps}
              id={`${inputId}-radius`}
              max={500}
              min={1}
              onChange={(event) =>
                onChange(
                  Object.freeze({
                    ...leaf,
                    radiusKm:
                      event.target.value === ""
                        ? Number.NaN
                        : Number(event.target.value),
                  }),
                )
              }
              required
              step="any"
              type="number"
              value={Number.isFinite(leaf.radiusKm) ? leaf.radiusKm : ""}
            />
          </div>
          {leaf.center.kind === "label" ? (
            <div className="flex flex-col gap-1 md:col-span-2">
              <Label htmlFor={`${inputId}-center`}>{t("location")}</Label>
              <Input
                {...invalidCenterProps}
                id={`${inputId}-center`}
                onChange={(event) =>
                  onChange(
                    Object.freeze({
                      ...leaf,
                      center: Object.freeze({
                        kind: "label" as const,
                        value: event.target.value,
                      }),
                    }),
                  )
                }
                required
                value={leaf.center.value}
              />
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${inputId}-latitude`}>{t("latitude")}</Label>
                <Input
                  {...invalidCenterProps}
                  id={`${inputId}-latitude`}
                  max={90}
                  min={-90}
                  onChange={(event) =>
                    onChange(
                      Object.freeze({
                        ...leaf,
                        center: Object.freeze({
                          ...leaf.center,
                          latitude:
                            event.target.value === ""
                              ? Number.NaN
                              : Number(event.target.value),
                        }),
                      }),
                    )
                  }
                  required
                  step="0.000001"
                  type="number"
                  value={
                    Number.isFinite(leaf.center.latitude)
                      ? leaf.center.latitude
                      : ""
                  }
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${inputId}-longitude`}>{t("longitude")}</Label>
                <Input
                  {...invalidCenterProps}
                  id={`${inputId}-longitude`}
                  max={180}
                  min={-180}
                  onChange={(event) =>
                    onChange(
                      Object.freeze({
                        ...leaf,
                        center: Object.freeze({
                          ...leaf.center,
                          longitude:
                            event.target.value === ""
                              ? Number.NaN
                              : Number(event.target.value),
                        }),
                      }),
                    )
                  }
                  required
                  step="0.000001"
                  type="number"
                  value={
                    Number.isFinite(leaf.center.longitude)
                      ? leaf.center.longitude
                      : ""
                  }
                />
              </div>
            </>
          )}
        </>
      ) : null}

      {leaf.kind === "boolean" ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${inputId}-boolean-value`}>
            {t("requiredValue")}
          </Label>
          <select
            className={selectClassName}
            disabled
            id={`${inputId}-boolean-value`}
            value="true"
          >
            <option value="true">{t("yes")}</option>
          </select>
          <p className="type-caption text-muted-foreground">
            {leaf.field === "open_to_work"
              ? t("booleanHelp.openToWork")
              : leaf.field === "recently_changed_jobs"
                ? t("booleanHelp.recentlyChangedJobs")
                : leaf.field === "no_current_employment"
                  ? t("booleanHelp.noCurrentEmployment")
                  : t("primaryRoleTrueOnly")}
          </p>
        </div>
      ) : null}

      {!leafIsValid ? (
        <p
          className="type-caption text-destructive md:col-span-2"
          id={leafErrorId}
        >
          {t("conditionError")}
        </p>
      ) : null}
    </div>
  );
}

function RowActions({
  canMoveDown,
  canMoveUp,
  canRemove = true,
  onMoveDown,
  onMoveUp,
  onRemove,
}: Readonly<{
  canMoveDown: boolean;
  canMoveUp: boolean;
  canRemove?: boolean;
  onMoveDown: () => void;
  onMoveUp: () => void;
  onRemove: () => void;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  return (
    <div className="flex flex-wrap gap-1">
      <Button
        aria-label={t("moveUp")}
        disabled={!canMoveUp}
        onClick={onMoveUp}
        size="icon-xs"
        type="button"
        variant="ghost"
      >
        <ArrowUpIcon aria-hidden="true" />
      </Button>
      <Button
        aria-label={t("moveDown")}
        disabled={!canMoveDown}
        onClick={onMoveDown}
        size="icon-xs"
        type="button"
        variant="ghost"
      >
        <ArrowDownIcon aria-hidden="true" />
      </Button>
      <Button
        aria-label={t("remove")}
        disabled={!canRemove}
        onClick={onRemove}
        size="icon-xs"
        type="button"
        variant="ghost"
      >
        <Trash2Icon aria-hidden="true" />
      </Button>
    </div>
  );
}

function PredicateGroupEditor({
  depth,
  filtersSchemaVersion,
  group,
  onChange,
  predicateTotalLeafCount,
  scope,
  totalLeafCount,
}: Readonly<{
  depth: number;
  filtersSchemaVersion: FiltersSchemaVersion;
  group: StrategyEmploymentPredicateGroupV3;
  onChange: (group: StrategyEmploymentPredicateGroupV3) => void;
  predicateTotalLeafCount: number;
  scope: StrategyEmploymentScopeV1;
  totalLeafCount: number;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  const labelId = useId();
  const groupErrorId = `${labelId}-error`;
  const groupIsValid = (
    filtersSchemaVersion === 3
      ? strategyEmploymentPredicateGroupV3Schema
      : filtersSchemaVersion === 2
        ? strategyEmploymentPredicateGroupV2Schema
        : strategyEmploymentPredicateGroupV1Schema
  ).safeParse(group).success;
  const children = group.children;
  const updateChild = (index: number, child: PredicateChild) =>
    onChange(
      Object.freeze({
        ...group,
        children: Object.freeze(
          children.map((value, childIndex) =>
            childIndex === index ? child : value,
          ),
        ),
      }),
    );

  return (
    <fieldset
      aria-describedby={groupIsValid ? undefined : groupErrorId}
      aria-invalid={!groupIsValid}
      className="flex flex-col gap-3 rounded-md border p-3"
    >
      <legend className="px-1 type-label font-semibold" id={labelId}>
        {t("predicateGroup")}
      </legend>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-32 flex-col gap-1">
          <Label htmlFor={`${labelId}-operator`}>{t("operator")}</Label>
          <select
            className={selectClassName}
            id={`${labelId}-operator`}
            onChange={(event) => {
              const kind = event.target.value;
              if (kind === "all" || kind === "any") {
                onChange(Object.freeze({ ...group, kind }));
              }
            }}
            value={group.kind}
          >
            <option value="all">{t("all")}</option>
            <option value="any">{t("any")}</option>
          </select>
        </div>
        <Button
          disabled={
            children.length >= 20 ||
            predicateTotalLeafCount >= 20 ||
            totalLeafCount >= 40
          }
          onClick={() =>
            onChange(
              Object.freeze({
                ...group,
                children: Object.freeze([
                  ...children,
                  defaultEmploymentLeaf(scope),
                ]),
              }),
            )
          }
          size="sm"
          type="button"
          variant="outline"
        >
          <PlusIcon aria-hidden="true" />
          {t("addCondition")}
        </Button>
        <Button
          disabled={
            depth >= 4 ||
            children.length >= 20 ||
            predicateTotalLeafCount >= 20 ||
            totalLeafCount >= 40
          }
          onClick={() =>
            onChange(
              Object.freeze({
                ...group,
                children: Object.freeze([
                  ...children,
                  Object.freeze({
                    children: Object.freeze([defaultEmploymentLeaf(scope)]),
                    id: nextKey("group"),
                    kind: "all" as const,
                  }),
                ]),
              }),
            )
          }
          size="sm"
          type="button"
          variant="outline"
        >
          <PlusIcon aria-hidden="true" />
          {t("addGroup")}
        </Button>
      </div>
      <ol className="flex flex-col gap-3">
        {children.map((child, index) => (
          <li className="rounded-md bg-muted/40 p-3" key={child.id}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <Badge variant="outline">
                {isPredicateGroup(child) ? t("group") : t("condition")}
              </Badge>
              <RowActions
                canMoveDown={index < children.length - 1}
                canMoveUp={index > 0}
                canRemove={
                  children.length > 1 &&
                  predicateTotalLeafCount -
                    (isPredicateGroup(child) ? predicateLeafCount(child) : 1) >=
                    2
                }
                onMoveDown={() =>
                  onChange(
                    Object.freeze({
                      ...group,
                      children: moveItem(children, index, 1),
                    }),
                  )
                }
                onMoveUp={() =>
                  onChange(
                    Object.freeze({
                      ...group,
                      children: moveItem(children, index, -1),
                    }),
                  )
                }
                onRemove={() => {
                  if (!confirm(t("removeConfirm"))) return;
                  onChange(
                    Object.freeze({
                      ...group,
                      children: Object.freeze(
                        children.filter(
                          (_, childIndex) => childIndex !== index,
                        ),
                      ),
                    }),
                  );
                }}
              />
            </div>
            {isPredicateGroup(child) ? (
              <PredicateGroupEditor
                depth={depth + 1}
                filtersSchemaVersion={filtersSchemaVersion}
                group={child}
                onChange={(changed) => updateChild(index, changed)}
                predicateTotalLeafCount={predicateTotalLeafCount}
                scope={scope}
                totalLeafCount={totalLeafCount}
              />
            ) : (
              <LeafEditor
                context="root"
                filtersSchemaVersion={filtersSchemaVersion}
                leaf={child}
                onChange={(changed) =>
                  updateChild(index, changed as StrategyEmploymentFilterLeafV3)
                }
                scope={scope}
              />
            )}
          </li>
        ))}
      </ol>
      {!groupIsValid ? (
        <p className="type-caption text-destructive" id={groupErrorId}>
          {t("predicateGroupError")}
        </p>
      ) : null}
    </fieldset>
  );
}

function SameEmploymentEditor({
  depth,
  filtersSchemaVersion,
  group,
  onChange,
  totalLeafCount,
}: Readonly<{
  depth: number;
  filtersSchemaVersion: FiltersSchemaVersion;
  group: StrategySameEmploymentGroupV3;
  onChange: (group: StrategySameEmploymentGroupV3) => void;
  totalLeafCount: number;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  const id = useId();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-scope`}>{t("employmentScope")}</Label>
        <select
          className={selectClassName}
          disabled
          id={`${id}-scope`}
          value={group.scope}
        >
          <option value={group.scope}>{t(`scopes.${group.scope}`)}</option>
        </select>
        <p className="type-caption text-muted-foreground">
          {t("scopeChangeHelp")}
        </p>
      </div>
      <PredicateGroupEditor
        depth={depth + 1}
        filtersSchemaVersion={filtersSchemaVersion}
        group={group.predicate}
        onChange={(predicate) =>
          onChange(Object.freeze({ ...group, predicate }))
        }
        predicateTotalLeafCount={predicateLeafCount(group.predicate)}
        scope={group.scope}
        totalLeafCount={totalLeafCount}
      />
    </div>
  );
}

function DocumentGroupEditor({
  depth,
  filtersSchemaVersion,
  group,
  onChange,
  totalLeafCount,
}: Readonly<{
  depth: number;
  filtersSchemaVersion: FiltersSchemaVersion;
  group: StrategyBooleanGroupV3;
  onChange: (group: StrategyBooleanGroupV3) => void;
  totalLeafCount: number;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  const id = useId();
  const [newEmploymentScope, setNewEmploymentScope] =
    useState<StrategyEmploymentScopeV1>("current");
  const groupErrorId = `${id}-error`;
  const groupIsValid = (
    filtersSchemaVersion === 3
      ? strategyBooleanGroupV3Schema
      : filtersSchemaVersion === 2
        ? strategyBooleanGroupV2Schema
        : strategyBooleanGroupV1Schema
  ).safeParse(group).success;
  const children = group.children;
  const updateChild = (index: number, child: DocumentChild) =>
    onChange(
      Object.freeze({
        ...group,
        children: Object.freeze(
          children.map((value, childIndex) =>
            childIndex === index ? child : value,
          ),
        ),
      }),
    );

  return (
    <fieldset
      aria-describedby={groupIsValid ? undefined : groupErrorId}
      aria-invalid={!groupIsValid}
      className="flex flex-col gap-3 rounded-md border p-3"
    >
      <legend className="px-1 type-label font-semibold">
        {t("filterGroup")}
      </legend>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-32 flex-col gap-1">
          <Label htmlFor={`${id}-operator`}>{t("operator")}</Label>
          <select
            className={selectClassName}
            id={`${id}-operator`}
            onChange={(event) => {
              const kind = event.target.value;
              if (kind === "all" || kind === "any") {
                onChange(Object.freeze({ ...group, kind }));
              }
            }}
            value={group.kind}
          >
            <option value="all">{t("all")}</option>
            <option value="any">{t("any")}</option>
          </select>
        </div>
        <Button
          disabled={children.length >= 20 || totalLeafCount >= 40}
          onClick={() =>
            onChange(
              Object.freeze({
                ...group,
                children: Object.freeze([
                  ...children,
                  defaultLeaf("set", "root"),
                ]),
              }),
            )
          }
          size="sm"
          type="button"
          variant="outline"
        >
          <PlusIcon aria-hidden="true" />
          {t("addCondition")}
        </Button>
        <Button
          disabled={depth >= 4 || children.length >= 20 || totalLeafCount >= 40}
          onClick={() =>
            onChange(
              Object.freeze({
                ...group,
                children: Object.freeze([
                  ...children,
                  Object.freeze({
                    children: Object.freeze([defaultLeaf("set", "root")]),
                    id: nextKey("group"),
                    kind: "all" as const,
                  }),
                ]),
              }),
            )
          }
          size="sm"
          type="button"
          variant="outline"
        >
          <PlusIcon aria-hidden="true" />
          {t("addGroup")}
        </Button>
        <div className="flex min-w-44 flex-col gap-1">
          <Label htmlFor={`${id}-new-employment-scope`}>
            {t("newEmploymentScope")}
          </Label>
          <select
            className={selectClassName}
            id={`${id}-new-employment-scope`}
            onChange={(event) => {
              const scope = employmentScopes.find(
                (value) => value === event.target.value,
              );
              if (scope !== undefined) setNewEmploymentScope(scope);
            }}
            value={newEmploymentScope}
          >
            {employmentScopes.map((scope) => (
              <option key={scope} value={scope}>
                {t(`scopes.${scope}`)}
              </option>
            ))}
          </select>
        </div>
        <Button
          disabled={depth >= 4 || children.length >= 20 || totalLeafCount > 38}
          onClick={() => {
            onChange(
              Object.freeze({
                ...group,
                children: Object.freeze([
                  ...children,
                  Object.freeze({
                    id: nextKey("group"),
                    kind: "same_employment" as const,
                    predicate: Object.freeze({
                      children: Object.freeze([
                        defaultEmploymentLeaf(newEmploymentScope),
                        defaultEmploymentLeaf(newEmploymentScope),
                      ]),
                      id: nextKey("group"),
                      kind: "all" as const,
                    }),
                    scope: newEmploymentScope,
                  }),
                ]),
              }),
            );
          }}
          size="sm"
          type="button"
          variant="outline"
        >
          <PlusIcon aria-hidden="true" />
          {t("addEmploymentGroup")}
        </Button>
      </div>
      <ol className="flex flex-col gap-3">
        {children.map((child, index) => (
          <li className="rounded-md bg-muted/40 p-3" key={child.id}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <Badge variant="outline">
                {isDocumentGroup(child)
                  ? t("group")
                  : child.kind === "same_employment"
                    ? t("sameEmployment")
                    : t("condition")}
              </Badge>
              <RowActions
                canMoveDown={index < children.length - 1}
                canMoveUp={index > 0}
                canRemove={children.length > 1}
                onMoveDown={() =>
                  onChange(
                    Object.freeze({
                      ...group,
                      children: moveItem(children, index, 1),
                    }),
                  )
                }
                onMoveUp={() =>
                  onChange(
                    Object.freeze({
                      ...group,
                      children: moveItem(children, index, -1),
                    }),
                  )
                }
                onRemove={() => {
                  if (!confirm(t("removeConfirm"))) return;
                  onChange(
                    Object.freeze({
                      ...group,
                      children: Object.freeze(
                        children.filter(
                          (_, childIndex) => childIndex !== index,
                        ),
                      ),
                    }),
                  );
                }}
              />
            </div>
            {isDocumentGroup(child) ? (
              <DocumentGroupEditor
                depth={depth + 1}
                filtersSchemaVersion={filtersSchemaVersion}
                group={child}
                onChange={(changed) => updateChild(index, changed)}
                totalLeafCount={totalLeafCount}
              />
            ) : child.kind === "same_employment" ? (
              <SameEmploymentEditor
                depth={depth}
                filtersSchemaVersion={filtersSchemaVersion}
                group={child}
                onChange={(changed) => updateChild(index, changed)}
                totalLeafCount={totalLeafCount}
              />
            ) : (
              <LeafEditor
                context="root"
                filtersSchemaVersion={filtersSchemaVersion}
                leaf={child}
                onChange={(changed) => updateChild(index, changed)}
              />
            )}
          </li>
        ))}
      </ol>
      {!groupIsValid ? (
        <p className="type-caption text-destructive" id={groupErrorId}>
          {t("filterGroupError")}
        </p>
      ) : null}
    </fieldset>
  );
}

function CriteriaItemEditor({
  allowEffectChange,
  canChangeToPenalty,
  item,
  onChange,
}: Readonly<{
  allowEffectChange: boolean;
  canChangeToPenalty: boolean;
  item: StrategyCriterionV1;
  onChange: (item: StrategyCriterionV1) => void;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  const id = useId();
  const labelIsValid = strategyCriterionV1Schema.safeParse({
    ...item,
    description: "Valid criterion description",
  }).success;
  const descriptionIsValid = strategyCriterionV1Schema.safeParse({
    ...item,
    label: "Valid criterion",
  }).success;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-label`}>{t("criterionLabel")}</Label>
        <Input
          aria-describedby={labelIsValid ? undefined : `${id}-label-error`}
          aria-invalid={!labelIsValid}
          id={`${id}-label`}
          onChange={(event) =>
            onChange(Object.freeze({ ...item, label: event.target.value }))
          }
          required
          value={item.label}
        />
        {!labelIsValid ? (
          <p className="type-caption text-destructive" id={`${id}-label-error`}>
            {t("criterionLabelError")}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-effect`}>{t("effect")}</Label>
        <select
          className={selectClassName}
          disabled={!allowEffectChange || item.effect === "hard_exclude"}
          id={`${id}-effect`}
          onChange={(event) => {
            const effect = event.target.value;
            if (effect !== "positive" && effect !== "penalty") return;
            const magnitude = item.magnitude ?? 1;
            onChange(
              Object.freeze({
                ...item,
                effect,
                hardConstraintFilterIds: Object.freeze([]),
                magnitude,
                weightLabel: weightLabel(effect, magnitude),
              }),
            );
          }}
          value={item.effect}
        >
          <option value="positive">{t("effects.positive")}</option>
          <option disabled={!canChangeToPenalty} value="penalty">
            {t("effects.penalty")}
          </option>
          {item.effect === "hard_exclude" ? (
            <option value="hard_exclude">{t("effects.hard_exclude")}</option>
          ) : null}
        </select>
      </div>
      <div className="flex flex-col gap-1 md:col-span-2">
        <Label htmlFor={`${id}-description`}>{t("criterionDescription")}</Label>
        <Textarea
          aria-describedby={
            descriptionIsValid ? undefined : `${id}-description-error`
          }
          aria-invalid={!descriptionIsValid}
          id={`${id}-description`}
          onChange={(event) =>
            onChange(
              Object.freeze({ ...item, description: event.target.value }),
            )
          }
          required
          rows={3}
          value={item.description}
        />
        {!descriptionIsValid ? (
          <p
            className="type-caption text-destructive"
            id={`${id}-description-error`}
          >
            {t("criterionDescriptionError")}
          </p>
        ) : null}
      </div>
      {item.effect !== "hard_exclude" ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-magnitude`}>{t("magnitude")}</Label>
          <select
            className={selectClassName}
            id={`${id}-magnitude`}
            onChange={(event) => {
              const numeric = Number(event.target.value);
              if (numeric !== 1 && numeric !== 2 && numeric !== 3) return;
              const effect = scoredEffect(item.effect);
              onChange(
                Object.freeze({
                  ...item,
                  magnitude: numeric,
                  weightLabel: weightLabel(effect, numeric),
                }),
              );
            }}
            value={item.magnitude ?? 1}
          >
            <option value={1}>{t("magnitudes.1")}</option>
            <option value={2}>{t("magnitudes.2")}</option>
            <option value={3}>
              {item.effect === "penalty"
                ? t("magnitudes.penalty3")
                : t("magnitudes.positive3")}
            </option>
          </select>
        </div>
      ) : (
        <p className="type-caption text-muted-foreground md:col-span-2">
          {t("hardReferences", {
            count: item.hardConstraintFilterIds.length,
          })}
        </p>
      )}
    </div>
  );
}

function CriteriaEditor({
  criteria,
  onChange,
}: Readonly<{
  criteria: StrategyCriteriaV1;
  onChange: (criteria: StrategyCriteriaV1) => void;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  const items = criteria.items;
  const positiveCount = items.filter(
    (item) => item.effect === "positive",
  ).length;
  const updateItems = (next: readonly StrategyCriterionV1[]) =>
    onChange(
      Object.freeze({
        items: orderedCriteria(next),
        schemaVersion: 1 as const,
      }),
    );
  return (
    <div className="flex flex-col gap-3">
      <Button
        className="self-start"
        disabled={items.length >= 20}
        onClick={() =>
          updateItems([
            ...items,
            Object.freeze({
              description: "",
              effect: "positive" as const,
              hardConstraintFilterIds: Object.freeze([]),
              id: nextKey("criterion"),
              label: "",
              magnitude: 1 as const,
              ordinal: items.length,
              weightLabel: "low" as const,
            }),
          ])
        }
        size="sm"
        type="button"
        variant="outline"
      >
        <PlusIcon aria-hidden="true" />
        {t("addCriterion")}
      </Button>
      <ol className="flex flex-col gap-3">
        {items.map((item, index) => (
          <li className="rounded-md border p-3" key={item.id}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <Badge variant="outline">
                {t("criterionNumber", { number: index + 1 })}
              </Badge>
              <RowActions
                canMoveDown={index < items.length - 1}
                canMoveUp={index > 0}
                canRemove={
                  items.length > 1 &&
                  item.effect !== "hard_exclude" &&
                  (item.effect !== "positive" || positiveCount > 1)
                }
                onMoveDown={() => updateItems(moveItem(items, index, 1))}
                onMoveUp={() => updateItems(moveItem(items, index, -1))}
                onRemove={() => {
                  if (!confirm(t("removeConfirm"))) return;
                  updateItems(
                    items.filter((_, itemIndex) => itemIndex !== index),
                  );
                }}
              />
            </div>
            <CriteriaItemEditor
              allowEffectChange
              canChangeToPenalty={
                item.effect !== "positive" || positiveCount > 1
              }
              item={item}
              onChange={(changed) =>
                updateItems(
                  items.map((value, itemIndex) =>
                    itemIndex === index ? changed : value,
                  ),
                )
              }
            />
          </li>
        ))}
      </ol>
    </div>
  );
}

function collectSameEmployment(
  group: StrategyBooleanGroupV3,
): readonly StrategySameEmploymentGroupV3[] {
  return group.children.flatMap((child) =>
    isDocumentGroup(child)
      ? collectSameEmployment(child)
      : child.kind === "same_employment"
        ? [child]
        : [],
  );
}

function removeSameEmployment(
  group: StrategyBooleanGroupV3,
  id: string,
): StrategyBooleanGroupV3 {
  return Object.freeze({
    ...group,
    children: Object.freeze(
      group.children.flatMap((child) => {
        if (child.kind === "same_employment" && child.id === id) return [];
        return [
          isDocumentGroup(child) ? removeSameEmployment(child, id) : child,
        ];
      }),
    ),
  });
}

function allAncestorLeafIds(
  group: StrategyEmploymentPredicateGroupV3,
  allAncestors = true,
): readonly string[] {
  const pathIsAll = allAncestors && group.kind === "all";
  return group.children.flatMap((child) =>
    isPredicateGroup(child)
      ? allAncestorLeafIds(child, pathIsAll)
      : pathIsAll
        ? [child.id]
        : [],
  );
}

function logicalHardIds(constraint: StrategyHardConstraintV3) {
  return constraint.kind === "same_employment_hard"
    ? constraint.hardLeafIds
    : [constraint.id];
}

function FilterLeafSummary({ leaf }: Readonly<{ leaf: StrategyFilterLeafV3 }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  const field = t(`fields.${fieldMessageKeys[leaf.field]}`);
  if (leaf.kind === "set" || leaf.kind === "enum_set") {
    return (
      <div className="flex flex-col gap-1">
        <span>
          {leaf.kind === "set"
            ? t("structureSetLeaf", {
                field,
                polarity:
                  leaf.polarity === "include" ? t("include") : t("exclude"),
              })
            : t("structureEnumSetLeaf", { field })}
        </span>
        {leaf.values.length === 0 ? (
          <span className="text-muted-foreground">{t("incompleteValue")}</span>
        ) : (
          <ul className="list-disc pl-5">
            {leaf.values.map((value, index) => (
              <li key={`${index}:${value}`}>
                {leaf.kind === "enum_set" ? (
                  <EnumValueLabel field={leaf.field} value={value} />
                ) : (
                  value || t("incompleteValue")
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  const detail =
    leaf.kind === "text"
      ? t("structureTextDetail", {
          match: leaf.match === "all_words" ? t("allWords") : t("phrase"),
          polarity: leaf.polarity === "include" ? t("include") : t("exclude"),
          value: leaf.value || t("incompleteValue"),
        })
      : leaf.kind === "integer_bound"
        ? yearsBoundFields.has(leaf.field)
          ? t("correlatedYearsDetail", {
              comparison: t(`comparisons.${leaf.comparison}`),
              value: Number.isFinite(leaf.value)
                ? String(leaf.value)
                : t("incompleteValue"),
            })
          : t("correlatedNumberDetail", {
              comparison: t(`comparisons.${leaf.comparison}`),
              value: Number.isFinite(leaf.value)
                ? String(leaf.value)
                : t("incompleteValue"),
            })
        : leaf.kind === "recency_months"
          ? t("structureRecencyDetail", {
              months: Number.isFinite(leaf.months)
                ? String(leaf.months)
                : t("incompleteValue"),
            })
          : leaf.kind === "tenure_months"
            ? t("correlatedTenureDetail", {
                comparison: t(`comparisons.${leaf.comparison}`),
                months: Number.isFinite(leaf.months)
                  ? String(leaf.months)
                  : t("incompleteValue"),
              })
            : leaf.kind === "radius"
              ? t("structureRadiusDetail", {
                  center:
                    leaf.center.kind === "label"
                      ? leaf.center.value || t("incompleteValue")
                      : t("structureCoordinates", {
                          latitude: Number.isFinite(leaf.center.latitude)
                            ? String(leaf.center.latitude)
                            : t("incompleteValue"),
                          longitude: Number.isFinite(leaf.center.longitude)
                            ? String(leaf.center.longitude)
                            : t("incompleteValue"),
                        }),
                  radius: Number.isFinite(leaf.radiusKm)
                    ? String(leaf.radiusKm)
                    : t("incompleteValue"),
                  relation:
                    leaf.relation === "within" ? t("within") : t("outside"),
                })
              : t("correlatedBooleanDetail", { value: t("yes") });
  return <span>{t("correlatedLeaf", { detail, field })}</span>;
}

function PredicateStructure({
  group,
}: Readonly<{ group: StrategyEmploymentPredicateGroupV3 }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  return (
    <div className="flex flex-col gap-1 rounded-md border p-2">
      <Badge className="self-start" variant="outline">
        {group.kind === "all" ? t("all") : t("any")}
      </Badge>
      <ol className="flex flex-col gap-1 pl-3">
        {group.children.map((child) => (
          <li key={child.id}>
            {isPredicateGroup(child) ? (
              <PredicateStructure group={child} />
            ) : (
              <FilterLeafSummary leaf={child} />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function DocumentStructure({
  group,
}: Readonly<{ group: StrategyBooleanGroupV3 }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  return (
    <div className="flex flex-col gap-1 rounded-md border p-2">
      <Badge className="self-start" variant="outline">
        {group.kind === "all" ? t("all") : t("any")}
      </Badge>
      <ol className="flex flex-col gap-1 pl-3">
        {group.children.map((child) => (
          <li key={child.id}>
            {isDocumentGroup(child) ? (
              <DocumentStructure group={child} />
            ) : child.kind === "same_employment" ? (
              <div className="flex flex-col gap-1">
                <span className="type-caption font-semibold">
                  {t("correlatedCandidate", {
                    scope: t(`scopes.${child.scope}`),
                  })}
                </span>
                <PredicateStructure group={child.predicate} />
              </div>
            ) : (
              <FilterLeafSummary leaf={child} />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function FilterStructurePreview({
  filters,
}: Readonly<{ filters: StrategyEditableFilters }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  return (
    <div className="mt-2 flex flex-col gap-2 type-caption">
      <span className="font-semibold">{t("targetingStructure")}</span>
      <DocumentStructure group={filters.root} />
      <span className="font-semibold">{t("hardStructure")}</span>
      {filters.hardConstraints.length === 0 ? (
        <span className="text-muted-foreground">{t("noHardExclusions")}</span>
      ) : (
        <ol className="flex flex-col gap-1">
          {filters.hardConstraints.map((constraint) => (
            <li className="rounded-md border p-2" key={constraint.id}>
              {constraint.kind === "same_employment_hard" ? (
                <div className="flex flex-col gap-1">
                  <span className="font-semibold">
                    {t("correlatedCandidate", {
                      scope: t(`scopes.${constraint.scope}`),
                    })}
                  </span>
                  <PredicateStructure group={constraint.predicate} />
                </div>
              ) : (
                <FilterLeafSummary leaf={constraint} />
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function removeHardCriteriaReferences(
  criteria: StrategyCriteriaV1,
  removedIds: readonly string[],
): StrategyCriteriaV1 {
  const removed = new Set(removedIds);
  return Object.freeze({
    items: orderedCriteria(
      criteria.items.flatMap((item) => {
        if (item.effect !== "hard_exclude") return [item];
        const ids = item.hardConstraintFilterIds.filter(
          (id) => !removed.has(id),
        );
        return ids.length === 0
          ? []
          : [
              Object.freeze({
                ...item,
                hardConstraintFilterIds: Object.freeze(ids),
              }),
            ];
      }),
    ),
    schemaVersion: 1,
  });
}

function removingHardCriterionReferencesDeletesRow(
  criteria: StrategyCriteriaV1,
  removedIds: readonly string[],
): boolean {
  const removed = new Set(removedIds);
  return criteria.items.some(
    (item) =>
      item.effect === "hard_exclude" &&
      item.hardConstraintFilterIds.some((id) => removed.has(id)) &&
      item.hardConstraintFilterIds.every((id) => removed.has(id)),
  );
}

function removeHardCriterionReference(
  criteria: StrategyCriteriaV1,
  removedId: string,
): StrategyCriteriaV1 {
  return Object.freeze({
    items: orderedCriteria(
      criteria.items.flatMap((item) => {
        if (item.effect !== "hard_exclude") return [item];
        const remaining = item.hardConstraintFilterIds.filter(
          (id) => id !== removedId,
        );
        return remaining.length === 0
          ? []
          : [
              Object.freeze({
                ...item,
                hardConstraintFilterIds: Object.freeze(remaining),
              }),
            ];
      }),
    ),
    schemaVersion: 1,
  });
}

function appendHardCriterion(
  criteria: StrategyCriteriaV1,
  ids: readonly string[],
): StrategyCriteriaV1 {
  return Object.freeze({
    items: orderedCriteria([
      ...criteria.items,
      Object.freeze({
        description: "",
        effect: "hard_exclude" as const,
        hardConstraintFilterIds: Object.freeze([...ids].sort(compareUtf8)),
        id: nextKey("criterion"),
        label: "",
        magnitude: null,
        ordinal: criteria.items.length,
        weightLabel: null,
      }),
    ]),
    schemaVersion: 1,
  });
}

function CorrelatedLeafSelection({
  canToggle,
  eligible,
  leaf,
  onToggle,
  selected,
}: Readonly<{
  canToggle: boolean;
  eligible: boolean;
  leaf: StrategyEmploymentFilterLeafV3;
  onToggle: (id: string) => void;
  selected: boolean;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  const id = useId();
  const field = t(`fields.${fieldMessageKeys[leaf.field]}`);

  return (
    <div className="flex items-start gap-2 rounded-md bg-muted/40 p-2">
      <input
        aria-describedby={`${id}-status`}
        aria-label={t("selectHardLeaf", { field })}
        checked={selected}
        className="mt-1 size-4 accent-primary"
        disabled={!eligible || !canToggle}
        id={id}
        onChange={() => onToggle(leaf.id)}
        type="checkbox"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Label className="leading-snug break-words" htmlFor={id}>
          {t("selectHardLeaf", { field })}
        </Label>
        <FilterLeafSummary leaf={leaf} />
        <span
          className="type-caption text-muted-foreground"
          id={`${id}-status`}
        >
          {eligible ? t("eligibleHardLeaf") : t("contextOnlyLeaf")}
        </span>
      </div>
    </div>
  );
}

function CorrelatedPredicateSelection({
  canToggle = () => true,
  eligibleIds,
  group,
  onToggle,
  selectedIds,
}: Readonly<{
  canToggle?: (id: string) => boolean;
  eligibleIds: ReadonlySet<string>;
  group: StrategyEmploymentPredicateGroupV3;
  onToggle: (id: string) => void;
  selectedIds: ReadonlySet<string>;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  return (
    <fieldset className="flex flex-col gap-2 rounded-md border p-2">
      <legend className="px-1 type-caption font-semibold">
        {group.kind === "all" ? t("all") : t("any")}
      </legend>
      <ol className="flex flex-col gap-2">
        {group.children.map((child) => (
          <li key={child.id}>
            {isPredicateGroup(child) ? (
              <CorrelatedPredicateSelection
                canToggle={canToggle}
                eligibleIds={eligibleIds}
                group={child}
                onToggle={onToggle}
                selectedIds={selectedIds}
              />
            ) : (
              <CorrelatedLeafSelection
                canToggle={canToggle(child.id)}
                eligible={eligibleIds.has(child.id)}
                leaf={child}
                onToggle={onToggle}
                selected={selectedIds.has(child.id)}
              />
            )}
          </li>
        ))}
      </ol>
    </fieldset>
  );
}

function filtersSchemaFor(schemaVersion: FiltersSchemaVersion) {
  if (schemaVersion === 3) return strategyFiltersV3Schema;
  return schemaVersion === 2
    ? strategyFiltersV2Schema
    : strategyFiltersV1Schema;
}

function correlatedPromotionPreservesValidFilters(
  filters: StrategyEditableFilters,
  candidate: StrategySameEmploymentGroupV3,
): boolean {
  const firstEligibleId = allAncestorLeafIds(candidate.predicate)[0];
  if (firstEligibleId === undefined) return false;
  const proposed = {
    ...filters,
    hardConstraints: [
      ...filters.hardConstraints,
      {
        hardLeafIds: [firstEligibleId],
        id: candidate.id,
        kind: "same_employment_hard",
        predicate: candidate.predicate,
        scope: candidate.scope,
      },
    ],
    root: removeSameEmployment(filters.root, candidate.id),
  };
  return filtersSchemaFor(filters.schemaVersion).safeParse(proposed).success;
}

function CorrelatedPromotionCard({
  candidate,
  canPromote,
  filters,
  maximumSelection,
  onPromote,
}: Readonly<{
  candidate: StrategySameEmploymentGroupV3;
  canPromote: boolean;
  filters: StrategyEditableFilters;
  maximumSelection: number;
  onPromote: (constraint: StrategySameEmploymentHardConstraintV3) => void;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  const eligibleIds = new Set(allAncestorLeafIds(candidate.predicate));
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const selected = [...selectedIds].sort(compareUtf8);
  const promoted = Object.freeze({
    hardLeafIds: Object.freeze(selected),
    id: candidate.id,
    kind: "same_employment_hard" as const,
    predicate: candidate.predicate,
    scope: candidate.scope,
  });
  const afterFilters = Object.freeze({
    ...filters,
    hardConstraints: Object.freeze([...filters.hardConstraints, promoted]),
    root: removeSameEmployment(filters.root, candidate.id),
  });

  return (
    <div className="flex flex-col gap-3 rounded-md border p-3">
      <div className="flex flex-col gap-1">
        <span className="type-label font-semibold">
          {t("correlatedCandidate", {
            scope: t(`scopes.${candidate.scope}`),
          })}
        </span>
        <p className="type-caption text-muted-foreground">
          {t("promotionBefore", { scope: t(`scopes.${candidate.scope}`) })}
        </p>
      </div>
      <CorrelatedPredicateSelection
        canToggle={(id) =>
          selectedIds.has(id) || selectedIds.size < maximumSelection
        }
        eligibleIds={eligibleIds}
        group={candidate.predicate}
        onToggle={(id) => {
          setSelectedIds((current) => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          });
        }}
        selectedIds={selectedIds}
      />
      <p className="type-caption text-muted-foreground">
        {t("promotionAfter", { count: selected.length })}
      </p>
      {selected.length > 0 ? (
        <div className="rounded-md bg-muted/40 p-2">
          <FilterStructurePreview filters={afterFilters} />
        </div>
      ) : null}
      <Button
        className="self-start"
        disabled={!canPromote || selected.length === 0}
        onClick={() => onPromote(promoted)}
        size="sm"
        type="button"
        variant="outline"
      >
        {t("makeHard")}
      </Button>
    </div>
  );
}

function HardExclusionBundleEditor({
  baseFilters,
  content,
  onChange,
}: Readonly<{
  baseFilters: StrategyEditableFilters;
  content: StrategyEditableContent;
  onChange: (content: StrategyEditableContent) => void;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review.editor");
  const candidates = collectSameEmployment(content.filters.root);
  const hardCriteria = content.criteria.items.filter(
    (item) => item.effect === "hard_exclude",
  );
  const logicalHardLeafCount = content.filters.hardConstraints.reduce(
    (count, constraint) => count + logicalHardIds(constraint).length,
    0,
  );
  const canAddHard =
    content.filters.hardConstraints.length < 20 &&
    logicalHardLeafCount < 20 &&
    filtersLeafCount(content.filters) < 40 &&
    content.criteria.items.length < 20;
  const updateHardCriterion = (id: string, changed: StrategyCriterionV1) => {
    onChange(
      Object.freeze({
        ...content,
        criteria: Object.freeze({
          ...content.criteria,
          items: orderedCriteria(
            content.criteria.items.map((item) =>
              item.id === id ? changed : item,
            ),
          ),
        }),
      }),
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <Alert variant="warning">
        <ShieldAlertIcon aria-hidden="true" />
        <AlertTitle>{t("hardBundleTitle")}</AlertTitle>
        <AlertDescription>{t("hardBundleDescription")}</AlertDescription>
      </Alert>
      <div className="grid gap-3 md:grid-cols-2">
        <section
          aria-labelledby="hard-before-title"
          className="rounded-md border p-3"
        >
          <h4 className="type-label font-semibold" id="hard-before-title">
            {t("beforeStructure")}
          </h4>
          <FilterStructurePreview filters={baseFilters} />
        </section>
        <section
          aria-labelledby="hard-after-title"
          className="rounded-md border p-3"
        >
          <h4 className="type-label font-semibold" id="hard-after-title">
            {t("afterStructure")}
          </h4>
          <FilterStructurePreview filters={content.filters} />
        </section>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!canAddHard}
          onClick={() => {
            const constraint = defaultLeaf("text", "hard");
            onChange(
              Object.freeze({
                criteria: appendHardCriterion(content.criteria, [
                  constraint.id,
                ]),
                filters: Object.freeze({
                  ...content.filters,
                  hardConstraints: Object.freeze([
                    ...content.filters.hardConstraints,
                    constraint,
                  ]),
                }),
              }),
            );
          }}
          size="sm"
          type="button"
          variant="outline"
        >
          <PlusIcon aria-hidden="true" />
          {t("addHardExclusion")}
        </Button>
      </div>

      {candidates.length > 0 ? (
        <section
          aria-labelledby="hard-promotion-title"
          className="flex flex-col gap-2"
        >
          <h4 className="type-label font-semibold" id="hard-promotion-title">
            {t("correlatedCandidates")}
          </h4>
          {candidates.map((candidate) => (
            <CorrelatedPromotionCard
              candidate={candidate}
              canPromote={
                content.criteria.items.length < 20 &&
                correlatedPromotionPreservesValidFilters(
                  content.filters,
                  candidate,
                )
              }
              filters={content.filters}
              key={candidate.id}
              maximumSelection={20 - logicalHardLeafCount}
              onPromote={(promoted) => {
                onChange(
                  Object.freeze({
                    criteria: appendHardCriterion(
                      content.criteria,
                      promoted.hardLeafIds,
                    ),
                    filters: Object.freeze({
                      ...content.filters,
                      hardConstraints: Object.freeze([
                        ...content.filters.hardConstraints,
                        promoted,
                      ]),
                      root: removeSameEmployment(
                        content.filters.root,
                        candidate.id,
                      ),
                    }),
                  }),
                );
              }}
            />
          ))}
        </section>
      ) : null}

      <section
        aria-labelledby="hard-list-title"
        className="flex flex-col gap-3"
      >
        <h4 className="type-label font-semibold" id="hard-list-title">
          {t("hardList")}
        </h4>
        {content.filters.hardConstraints.length === 0 ? (
          <p className="text-muted-foreground">{t("noHardExclusions")}</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {content.filters.hardConstraints.map((constraint) => {
              const ids = logicalHardIds(constraint);
              const demotedFilters =
                constraint.kind === "same_employment_hard"
                  ? Object.freeze({
                      ...content.filters,
                      hardConstraints: Object.freeze(
                        content.filters.hardConstraints.filter(
                          (item) => item.id !== constraint.id,
                        ),
                      ),
                      root: Object.freeze({
                        ...content.filters.root,
                        children: Object.freeze([
                          ...content.filters.root.children,
                          Object.freeze({
                            id: constraint.id,
                            kind: "same_employment" as const,
                            predicate: constraint.predicate,
                            scope: constraint.scope,
                          }),
                        ]),
                      }),
                    })
                  : null;
              const canDemote =
                demotedFilters !== null &&
                filtersSchemaFor(content.filters.schemaVersion).safeParse(
                  demotedFilters,
                ).success;
              const demotionErrorId = `hard-demote-${constraint.id}`;
              return (
                <li className="rounded-md border p-3" key={constraint.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-col gap-1">
                      <Badge variant="outline">
                        {constraint.kind === "same_employment_hard"
                          ? t("correlatedHard")
                          : t("hardCondition")}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {constraint.kind === "same_employment_hard" ? (
                        <Button
                          aria-describedby={
                            canDemote ? undefined : demotionErrorId
                          }
                          disabled={!canDemote}
                          onClick={() => {
                            if (demotedFilters === null) return;
                            if (
                              removingHardCriterionReferencesDeletesRow(
                                content.criteria,
                                constraint.hardLeafIds,
                              ) &&
                              !confirm(t("demoteHardConfirm"))
                            ) {
                              return;
                            }
                            onChange(
                              Object.freeze({
                                criteria: removeHardCriteriaReferences(
                                  content.criteria,
                                  constraint.hardLeafIds,
                                ),
                                filters: demotedFilters,
                              }),
                            );
                          }}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          {t("makeFlexible")}
                        </Button>
                      ) : null}
                      <Button
                        onClick={() => {
                          if (!confirm(t("removeHardConfirm"))) return;
                          onChange(
                            Object.freeze({
                              criteria: removeHardCriteriaReferences(
                                content.criteria,
                                ids,
                              ),
                              filters: Object.freeze({
                                ...content.filters,
                                hardConstraints: Object.freeze(
                                  content.filters.hardConstraints.filter(
                                    (item) => item.id !== constraint.id,
                                  ),
                                ),
                              }),
                            }),
                          );
                        }}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        <Trash2Icon aria-hidden="true" />
                        {t("removeHard")}
                      </Button>
                    </div>
                  </div>
                  {constraint.kind === "same_employment_hard" && !canDemote ? (
                    <p
                      className="mt-2 type-caption text-muted-foreground"
                      id={demotionErrorId}
                    >
                      {t("demotionUnavailable")}
                    </p>
                  ) : null}
                  {constraint.kind === "same_employment_hard" ? (
                    <div className="mt-3 flex flex-col gap-2 rounded-md bg-muted/40 p-3">
                      <p className="type-caption text-muted-foreground">
                        {t("correlatedMovePreview", {
                          scope: t(`scopes.${constraint.scope}`),
                        })}
                      </p>
                      <p className="type-caption text-muted-foreground">
                        {t("hardLeafCriterionHelp")}
                      </p>
                      <CorrelatedPredicateSelection
                        canToggle={(id) =>
                          constraint.hardLeafIds.includes(id)
                            ? constraint.hardLeafIds.length > 1
                            : logicalHardLeafCount < 20 &&
                              content.criteria.items.length < 20
                        }
                        eligibleIds={
                          new Set(allAncestorLeafIds(constraint.predicate))
                        }
                        group={constraint.predicate}
                        onToggle={(id) => {
                          const removing = constraint.hardLeafIds.includes(id);
                          if (
                            removing &&
                            removingHardCriterionReferencesDeletesRow(
                              content.criteria,
                              [id],
                            ) &&
                            !confirm(t("removeHardLeafConfirm"))
                          ) {
                            return;
                          }
                          const replacementIds = removing
                            ? constraint.hardLeafIds.filter(
                                (currentId) => currentId !== id,
                              )
                            : [...constraint.hardLeafIds, id].sort(compareUtf8);
                          if (replacementIds.length === 0) return;
                          onChange(
                            Object.freeze({
                              criteria: removing
                                ? removeHardCriterionReference(
                                    content.criteria,
                                    id,
                                  )
                                : appendHardCriterion(content.criteria, [id]),
                              filters: Object.freeze({
                                ...content.filters,
                                hardConstraints: Object.freeze(
                                  content.filters.hardConstraints.map((item) =>
                                    item.id === constraint.id
                                      ? Object.freeze({
                                          ...constraint,
                                          hardLeafIds:
                                            Object.freeze(replacementIds),
                                        })
                                      : item,
                                  ),
                                ),
                              }),
                            }),
                          );
                        }}
                        selectedIds={new Set(constraint.hardLeafIds)}
                      />
                    </div>
                  ) : (
                    <div className="mt-3">
                      <LeafEditor
                        context="hard"
                        filtersSchemaVersion={content.filters.schemaVersion}
                        leaf={constraint}
                        onChange={(changed) =>
                          onChange(
                            Object.freeze({
                              ...content,
                              filters: Object.freeze({
                                ...content.filters,
                                hardConstraints: Object.freeze(
                                  content.filters.hardConstraints.map((item) =>
                                    item.id === constraint.id ? changed : item,
                                  ),
                                ),
                              }),
                            }),
                          )
                        }
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section
        aria-labelledby="hard-criteria-title"
        className="flex flex-col gap-3"
      >
        <h4 className="type-label font-semibold" id="hard-criteria-title">
          {t("hardCriteria")}
        </h4>
        {hardCriteria.length === 0 ? (
          <p className="text-muted-foreground">{t("noHardCriteria")}</p>
        ) : (
          hardCriteria.map((item) => (
            <div className="rounded-md border p-3" key={item.id}>
              <CriteriaItemEditor
                allowEffectChange={false}
                canChangeToPenalty={false}
                item={item}
                onChange={(changed) => updateHardCriterion(item.id, changed)}
              />
            </div>
          ))
        )}
      </section>
    </div>
  );
}

function actionErrorKey(code: StrategyReviewActionErrorCode) {
  const keys = {
    conflict: "conflict",
    inactive: "inactive",
    invalid: "invalid",
    not_found: "notFound",
    unavailable: "unavailable",
    unsupported: "unsupported",
    upstream_stale: "upstreamStale",
  } as const satisfies Record<StrategyReviewActionErrorCode, string>;
  return keys[code];
}

function changesOnlyEditedBlocks(
  mode: EditorMode,
  comparison: Readonly<{
    changedBlocks: readonly string[];
    kind: "changed" | "no_change";
  }>,
): boolean {
  return (
    comparison.kind === "changed" &&
    (mode === "hard_exclusion_bundle"
      ? comparison.changedBlocks.length === 2
      : comparison.changedBlocks.length === 1 &&
        comparison.changedBlocks[0] === mode)
  );
}

function StrategyEditDialog({
  idempotencyKey,
  mode,
  onOpenChange,
  open,
  version,
  workspace,
}: Readonly<{
  idempotencyKey: string;
  mode: EditorMode | null;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  version: StrategyEditableVersion;
  workspace: StrategyWorkspaceSnapshot;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review");
  const format = useFormatter();
  const router = useRouter();
  const feedbackRef = useRef<HTMLDivElement>(null);
  const successHandledRef = useRef(false);
  const reasonId = useId();
  const reasonHelpId = `${reasonId}-help`;
  const reasonErrorId = `${reasonId}-error`;
  const [state, action, pending] = useActionState(
    editStrategyAction,
    idleStrategyEditActionState,
  );
  const [reason, setReason] = useState("");
  const [filters, setFilters] = useState<StrategyEditableFilters>(() =>
    structuredClone(version.content.filters),
  );
  const [criteria, setCriteria] = useState<StrategyCriteriaV1>(() =>
    structuredClone(version.content.criteria),
  );

  const resetDraft = () => {
    setFilters(structuredClone(version.content.filters));
    setCriteria(structuredClone(version.content.criteria));
    setReason("");
  };
  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && pending) return;
    if (!nextOpen) resetDraft();
    onOpenChange(nextOpen);
  };

  useEffect(() => {
    if (state.status === "error") feedbackRef.current?.focus();
    if (state.status === "success" && !successHandledRef.current) {
      successHandledRef.current = true;
      onOpenChange(false);
      // editStrategyAction does not revalidate the route, so this refresh is
      // the only way the new version reaches the page.
      router.refresh();
      document.getElementById("sourcing-strategy-title")?.focus();
    }
  }, [onOpenChange, router, state]);

  const baseContent = version.content;
  if (mode === null) return null;
  const edit =
    filters.schemaVersion === 1
      ? mode === "criteria"
        ? Object.freeze({ changeKind: mode, criteria, schemaVersion: 1 })
        : mode === "filters"
          ? Object.freeze({ changeKind: mode, filters, schemaVersion: 1 })
          : Object.freeze({
              changeKind: mode,
              criteria,
              filters,
              schemaVersion: 1,
            })
      : mode === "criteria"
        ? Object.freeze({ changeKind: mode, criteria, schemaVersion: 1 })
        : mode === "filters"
          ? Object.freeze({ changeKind: mode, filters, schemaVersion: 1 })
          : Object.freeze({
              changeKind: mode,
              criteria,
              filters,
              schemaVersion: 1,
            });
  const original =
    mode === "filters"
      ? version.content?.filters
      : mode === "criteria"
        ? version.content?.criteria
        : version.content;
  const current =
    mode === "filters"
      ? filters
      : mode === "criteria"
        ? criteria
        : { criteria, filters };
  const changed = JSON.stringify(original) !== JSON.stringify(current);
  const proposedContent =
    mode === "filters"
      ? { criteria: baseContent.criteria, filters }
      : mode === "criteria"
        ? { criteria, filters: baseContent.filters }
        : { criteria, filters };
  let snapshotValid = false;
  let filterConflict = false;
  let routeInvalid = false;
  if (version.filtersSchemaVersion === 1) {
    const parsed = strategyDirectEditV1Schema.safeParse(edit);
    const evaluated = parsed.success
      ? evaluateStrategyDirectEditV1(
          version.content,
          parsed.data,
          "Validate this browser draft",
        )
      : null;
    snapshotValid =
      evaluated?.ok === true && evaluated.value.kind === "changed";
  } else if (version.filtersSchemaVersion === 2) {
    if (strategyDirectEditV2Schema.safeParse(edit).success) {
      const compared = compareStrategyContentV2(
        version.content,
        proposedContent,
      );
      snapshotValid =
        compared.ok && changesOnlyEditedBlocks(mode, compared.value);
    }
  } else {
    const compared = compareStrategyContentV3(version.content, proposedContent);
    filterConflict =
      !compared.ok && compared.error.code === "strategy_filter_conflict";
    routeInvalid =
      filters.routes !== undefined &&
      !compared.ok &&
      compared.error.code === "strategy_route_invalid";
    snapshotValid =
      strategyDirectEditV3Schema.safeParse(edit).success &&
      compared.ok &&
      changesOnlyEditedBlocks(mode, compared.value);
  }
  const reasonIsValid = normalizedReason(reason) !== null;
  const reasonDescriptionIds = reasonIsValid
    ? reasonHelpId
    : `${reasonHelpId} ${reasonErrorId}`;
  const title =
    mode === "filters"
      ? t("edit.filtersTitle")
      : mode === "criteria"
        ? t("edit.criteriaTitle")
        : t("edit.hardTitle");

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"
        closeDisabled={pending}
        closeLabel={t("edit.close")}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {t("edit.description", { version: version.versionNumber })}
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="flex flex-col gap-4">
          <input name="roleId" type="hidden" value={workspace.role.id} />
          <input
            name="expectedCurrentVersionId"
            type="hidden"
            value={version.id}
          />
          <input
            name="expectedContentChecksum"
            type="hidden"
            value={version.contentChecksum ?? ""}
          />
          <input
            name="expectedRootLockVersion"
            type="hidden"
            value={workspace.strategy?.lockVersion ?? -1}
          />
          <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
          <input
            name="editSnapshot"
            type="hidden"
            value={JSON.stringify(edit)}
          />

          {mode === "filters" ? (
            <DocumentGroupEditor
              depth={1}
              filtersSchemaVersion={filters.schemaVersion}
              group={filters.root}
              onChange={(root) =>
                setFilters(Object.freeze({ ...filters, root }))
              }
              totalLeafCount={filtersLeafCount(filters)}
            />
          ) : mode === "criteria" ? (
            <CriteriaEditor criteria={criteria} onChange={setCriteria} />
          ) : (
            <HardExclusionBundleEditor
              baseFilters={baseContent.filters}
              content={Object.freeze({ criteria, filters })}
              onChange={(content) => {
                setCriteria(content.criteria);
                setFilters(content.filters);
              }}
            />
          )}

          {changed ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor={reasonId}>{t("edit.reasonLabel")}</Label>
              <Input
                aria-describedby={reasonDescriptionIds}
                aria-invalid={!reasonIsValid}
                autoComplete="off"
                id={reasonId}
                name="reason"
                onChange={(event) => setReason(event.target.value)}
                required
                value={reason}
              />
              <p
                className="type-caption text-muted-foreground"
                id={reasonHelpId}
              >
                {t("edit.reasonHelp")}
              </p>
              {!reasonIsValid ? (
                <p className="type-caption text-destructive" id={reasonErrorId}>
                  {t("edit.reasonError")}
                </p>
              ) : null}
            </div>
          ) : (
            <input name="reason" type="hidden" value="No change" />
          )}

          {changed && routeInvalid && filters.routes !== undefined ? (
            <Alert variant="warning">
              <AlertTitle>{t("editor.routes.invalidTitle")}</AlertTitle>
              <AlertDescription className="flex flex-col items-start gap-2">
                <span>
                  {t("editor.routes.invalidDescription", {
                    routes: format.list(
                      filters.routes.map((route) => route.intent),
                      { type: "conjunction" },
                    ),
                  })}
                </span>
                <Button
                  onClick={() =>
                    setFilters(
                      Object.freeze({
                        hardConstraints: filters.hardConstraints,
                        root: filters.root,
                        schemaVersion: filters.schemaVersion,
                      }),
                    )
                  }
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {t("editor.routes.remove")}
                </Button>
              </AlertDescription>
            </Alert>
          ) : changed && filterConflict ? (
            <Alert variant="warning">
              <AlertTitle>{t("edit.conflictTitle")}</AlertTitle>
              <AlertDescription>
                {t("edit.conflictDescription")}
              </AlertDescription>
            </Alert>
          ) : changed && !snapshotValid ? (
            <Alert variant="warning">
              <AlertTitle>{t("edit.incompleteTitle")}</AlertTitle>
              <AlertDescription>
                {t("edit.incompleteDescription")}
              </AlertDescription>
            </Alert>
          ) : null}
          {state.status === "error" ? (
            <Alert ref={feedbackRef} tabIndex={-1} variant="destructive">
              <AlertTitle>{t("result.editErrorTitle")}</AlertTitle>
              <AlertDescription>
                {t(`result.errors.${actionErrorKey(state.code)}`)}
              </AlertDescription>
            </Alert>
          ) : null}

          <DialogFooter>
            <DialogClose
              render={
                <Button disabled={pending} type="button" variant="outline" />
              }
            >
              {t("edit.cancel")}
            </DialogClose>
            <Button
              disabled={!changed || !snapshotValid || !reasonIsValid || pending}
              type="submit"
            >
              {pending ? t("edit.saving") : t("edit.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StrategyApprovalDialog({
  idempotencyKey,
  onOpenChange,
  open,
  version,
  workspace,
}: Readonly<{
  idempotencyKey: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  version: StrategyWorkspaceVersionSnapshot;
  workspace: StrategyWorkspaceSnapshot;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.review");
  const router = useRouter();
  const feedbackRef = useRef<HTMLDivElement>(null);
  const successHandledRef = useRef(false);
  const checkboxId = useId();
  const [confirmed, setConfirmed] = useState(false);
  const [state, action, pending] = useActionState(
    approveStrategyAction,
    idleStrategyApprovalActionState,
  );

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && pending) return;
    if (!nextOpen) setConfirmed(false);
    onOpenChange(nextOpen);
  };

  useEffect(() => {
    if (state.status === "error") feedbackRef.current?.focus();
    if (state.status === "success" && !successHandledRef.current) {
      successHandledRef.current = true;
      onOpenChange(false);
      // approveStrategyAction does not revalidate the route, so this refresh
      // is the only way the approval reaches the page.
      router.refresh();
      document.getElementById("sourcing-strategy-title")?.focus();
    }
  }, [onOpenChange, router, state]);

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent closeDisabled={pending} closeLabel={t("approval.close")}>
        <DialogHeader>
          <DialogTitle>
            {t("approval.title", { version: version.versionNumber })}
          </DialogTitle>
          <DialogDescription>{t("approval.description")}</DialogDescription>
        </DialogHeader>
        <form action={action} className="flex flex-col gap-4">
          <input name="roleId" type="hidden" value={workspace.role.id} />
          <input
            name="expectedCurrentVersionId"
            type="hidden"
            value={version.id}
          />
          <input
            name="expectedContentChecksum"
            type="hidden"
            value={version.contentChecksum ?? ""}
          />
          <input
            name="expectedRootLockVersion"
            type="hidden"
            value={workspace.strategy?.lockVersion ?? -1}
          />
          <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
          {confirmed ? (
            <input name="reviewConfirmed" type="hidden" value="true" />
          ) : null}
          <div className="flex items-start gap-2 rounded-md border p-3">
            <input
              checked={confirmed}
              className="mt-1 size-4 accent-primary"
              id={checkboxId}
              onChange={(event) => setConfirmed(event.target.checked)}
              type="checkbox"
            />
            <Label className="leading-snug" htmlFor={checkboxId}>
              {t("approval.confirm", { version: version.versionNumber })}
            </Label>
          </div>
          {state.status === "error" ? (
            <Alert ref={feedbackRef} tabIndex={-1} variant="destructive">
              <AlertTitle>{t("result.approvalErrorTitle")}</AlertTitle>
              <AlertDescription>
                {t(`result.errors.${actionErrorKey(state.code)}`)}
              </AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <DialogClose
              render={
                <Button disabled={pending} type="button" variant="outline" />
              }
            >
              {t("approval.cancel")}
            </DialogClose>
            <Button disabled={!confirmed || pending} type="submit">
              <CheckCircle2Icon aria-hidden="true" />
              {pending ? t("approval.approving") : t("approval.approve")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function StrategyReviewControls({
  approvalIdempotencyKey,
  editIdempotencyKey,
  workspace,
}: Readonly<{
  approvalIdempotencyKey: string;
  editIdempotencyKey: string;
  workspace: StrategyWorkspaceSnapshot;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy");
  const approvalLauncherRef = useRef<HTMLButtonElement>(null);
  const editLauncherRef = useRef<HTMLButtonElement>(null);
  const [editSession, setEditSession] = useState<StrategyEditSession | null>(
    null,
  );
  const [approvalSession, setApprovalSession] =
    useState<StrategyApprovalSession | null>(null);
  const version = workspace.currentVersion;
  if (version === null) return null;
  const currentEditableVersion = editableVersion(version);
  const displayLabels = Object.freeze({
    comparisons: Object.freeze({
      gt: t("review.editor.comparisons.gt"),
      gte: t("review.editor.comparisons.gte"),
      lt: t("review.editor.comparisons.lt"),
      lte: t("review.editor.comparisons.lte"),
    }),
    criteria: Object.freeze({
      hardExclude: t("blocks.criteriaSignals.hardExclude"),
      penaltyHigh: t("blocks.criteriaSignals.penaltyHigh"),
      penaltyLow: t("blocks.criteriaSignals.penaltyLow"),
      penaltyMedium: t("blocks.criteriaSignals.penaltyMedium"),
      positiveHigh: t("blocks.criteriaSignals.positiveHigh"),
      positiveLow: t("blocks.criteriaSignals.positiveLow"),
      positiveMedium: t("blocks.criteriaSignals.positiveMedium"),
    }),
  });
  const exactApproved =
    workspace.latestApproval?.versionId === version.id &&
    workspace.latestApproval.contentChecksum === version.contentChecksum;
  const canReview =
    version.schemaVersion === 2 &&
    version.content !== null &&
    version.contentChecksum !== null &&
    workspace.strategy !== null &&
    workspace.company.status === "active" &&
    workspace.role.status !== "archived" &&
    (workspace.state === "generated_unreviewed" ||
      workspace.state === "changed_unreviewed" ||
      workspace.state === "approved");
  const canEdit = canReview && currentEditableVersion !== null;
  const reviewDescription =
    version.schemaVersion !== 2
      ? t("review.legacyDescription")
      : exactApproved
        ? t("review.approvedDescription", {
            version: version.versionNumber,
          })
        : canReview
          ? t("review.unreviewedDescription", {
              version: version.versionNumber,
            })
          : t("review.unavailable");
  const blocks = [
    {
      description: t("blocks.filters.description"),
      id: "strategy-filters-title",
      mode: "filters" as const,
      text: readableStrategyDisplayText(
        version.filtersDisplayText,
        "filters",
        displayLabels,
      ),
      title: t("blocks.filters.title"),
    },
    {
      description: t("blocks.criteria.description"),
      id: "strategy-criteria-title",
      mode: "criteria" as const,
      text: readableStrategyDisplayText(
        version.criteriaDisplayText,
        "criteria",
        displayLabels,
      ),
      title: t("blocks.criteria.title"),
    },
  ];

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        {blocks.map((block) => (
          <section
            aria-labelledby={block.id}
            className="flex min-w-0 flex-col gap-3 rounded-lg border p-4"
            key={block.id}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 flex-col gap-1">
                <h3
                  className="font-heading type-card-title font-semibold"
                  id={block.id}
                >
                  {block.title}
                </h3>
                <p className="text-muted-foreground">{block.description}</p>
              </div>
              {canEdit ? (
                <Button
                  aria-label={t("review.edit.buttonFor", {
                    block: block.title,
                  })}
                  onClick={(event) => {
                    editLauncherRef.current = event.currentTarget;
                    setEditSession(
                      Object.freeze({
                        idempotencyKey: editIdempotencyKey,
                        mode: block.mode,
                        version: currentEditableVersion,
                        workspace,
                      }),
                    );
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <PencilIcon aria-hidden="true" />
                  {t("review.edit.button")}
                </Button>
              ) : null}
            </div>
            <p className="font-sans break-words whitespace-pre-wrap">
              {block.text.length === 0 ? t("blocks.unavailable") : block.text}
            </p>
            {block.mode === "filters" ? (
              <StrategyRoutesSummary
                routePools={workspace.generationRoutePools}
                version={version}
              />
            ) : null}
            {block.mode === "filters" && canEdit ? (
              <Button
                className="self-start"
                onClick={(event) => {
                  editLauncherRef.current = event.currentTarget;
                  setEditSession(
                    Object.freeze({
                      idempotencyKey: editIdempotencyKey,
                      mode: "hard_exclusion_bundle",
                      version: currentEditableVersion,
                      workspace,
                    }),
                  );
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                <ShieldAlertIcon aria-hidden="true" />
                {t("review.edit.hardButton")}
              </Button>
            ) : null}
          </section>
        ))}
      </div>

      <section
        aria-labelledby="strategy-review-title"
        className="flex flex-col gap-3 rounded-lg border p-4"
      >
        <div className="flex flex-col gap-1">
          <h3
            className="font-heading type-card-title font-semibold"
            id="strategy-review-title"
          >
            {t("review.title")}
          </h3>
          <p className="text-muted-foreground">{reviewDescription}</p>
        </div>
        {!exactApproved && canReview ? (
          <Button
            className="self-start"
            onClick={(event) => {
              approvalLauncherRef.current = event.currentTarget;
              setApprovalSession(
                Object.freeze({
                  idempotencyKey: approvalIdempotencyKey,
                  version,
                  workspace,
                }),
              );
            }}
            type="button"
          >
            <CheckCircle2Icon aria-hidden="true" />
            {t("review.approval.open", { version: version.versionNumber })}
          </Button>
        ) : null}
        {!canReview ? (
          <p className="type-caption text-muted-foreground">
            {t("review.unavailable")}
          </p>
        ) : null}
      </section>

      {editSession !== null ? (
        <StrategyEditDialog
          idempotencyKey={editSession.idempotencyKey}
          key={`${editSession.version.id}:${editSession.mode}:${editSession.idempotencyKey}`}
          mode={editSession.mode}
          onOpenChange={(open) => {
            if (!open) {
              editLauncherRef.current?.focus();
              setEditSession(null);
            }
          }}
          open
          version={editSession.version}
          workspace={editSession.workspace}
        />
      ) : null}
      {approvalSession !== null ? (
        <StrategyApprovalDialog
          idempotencyKey={approvalSession.idempotencyKey}
          key={`${approvalSession.version.id}:${approvalSession.idempotencyKey}`}
          onOpenChange={(open) => {
            if (!open) {
              approvalLauncherRef.current?.focus();
              setApprovalSession(null);
            }
          }}
          open
          version={approvalSession.version}
          workspace={approvalSession.workspace}
        />
      ) : null}
    </>
  );
}
