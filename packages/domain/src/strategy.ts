import type { RoleLifecycleStatus } from "./role-dashboard.ts";

export const strategyContentSchemaVersion = 2 as const;
export const strategyFiltersSchemaVersion = 1 as const;
export const strategyFiltersSchemaVersionV2 = 2 as const;
export const strategyCriteriaSchemaVersion = 1 as const;
export const strategyGroundingSchemaVersion = 1 as const;
export const strategyProposalSchemaVersion = 1 as const;
export const strategyDirectEditSchemaVersion = 1 as const;

export const strategyDirectEditKinds = Object.freeze([
  "filters",
  "criteria",
  "hard_exclusion_bundle",
] as const);

export const strategyDirectEditReasonSourceKey =
  "strategy_direct_edit_reason" as const;
export const strategyExpansionReasonSourceKey =
  "strategy_expansion_confirmation_reason" as const;

export const strategyAgentInputMaximumUtf8Bytes = 900_000 as const;
export const strategyAgentInputMaximumCodePoints = 250_000 as const;
export const strategyAgentInputMaximumMessageCount = 1_000 as const;
export const strategyAgentInputMaximumStrategyVersionCount = 1_000 as const;
export const strategyAgentMemberMessageMaximumCodePoints = 500 as const;
export const strategyAgentAssistantMessageMaximumCodePoints = 4_000 as const;
export const strategyAgentMemberMessageSourceKey =
  "strategy_agent_member_message" as const;

export const strategyContentBlocks = Object.freeze([
  "filters",
  "criteria",
] as const);

export type StrategyContentBlock = (typeof strategyContentBlocks)[number];
export type FilterKey = string;
export type CriterionKey = string;

export const strategyTextFields = Object.freeze([
  "current_title",
  "past_title",
  "any_title",
  "headline",
  "profile_summary",
  "current_role_description",
  "skill",
] as const);

export type StrategyTextFieldV1 = (typeof strategyTextFields)[number];

export const strategySetFields = Object.freeze([
  "current_title",
  "past_title",
  "any_title",
  "current_company_name",
  "past_company_name",
  "any_company_name",
  "current_company_domain",
  "past_company_domain",
  "any_company_domain",
  "current_company_industry",
  "past_company_industry",
  "any_company_industry",
  "current_company_type",
  "person_country",
  "person_region",
  "person_city",
] as const);

export type StrategySetFieldV1 = (typeof strategySetFields)[number];

export const strategyEmploymentFields = Object.freeze([
  "current_title",
  "past_title",
  "any_title",
  "current_company_name",
  "past_company_name",
  "any_company_name",
  "current_company_domain",
  "past_company_domain",
  "any_company_domain",
  "current_company_industry",
  "past_company_industry",
  "any_company_industry",
  "current_company_type",
  "current_company_headcount",
  "current_role_tenure",
  "current_role_is_primary",
] as const);

export type StrategyEmploymentFieldV1 =
  (typeof strategyEmploymentFields)[number];
export const strategyEmploymentFieldsV2 = Object.freeze([
  ...strategyEmploymentFields,
  "current_role_description",
] as const);

export type StrategyEmploymentFieldV2 =
  (typeof strategyEmploymentFieldsV2)[number];
export type StrategyEmploymentScopeV1 = "any" | "current" | "past";
export type StrategyEmploymentScopeV2 = StrategyEmploymentScopeV1;

export type StrategyTextFilterLeafV1 = Readonly<{
  field: StrategyTextFieldV1;
  id: FilterKey;
  kind: "text";
  match: "all_words" | "phrase";
  polarity: "exclude" | "include";
  value: string;
}>;

export type StrategySetFilterLeafV1 = Readonly<{
  field: StrategySetFieldV1;
  id: FilterKey;
  kind: "set";
  polarity: "exclude" | "include";
  values: readonly string[];
}>;

export type StrategyIntegerBoundFilterLeafV1 = Readonly<{
  comparison: "gt" | "gte" | "lt" | "lte";
  field: "current_company_headcount";
  id: FilterKey;
  kind: "integer_bound";
  value: number;
}>;

export type StrategyTenureFilterLeafV1 = Readonly<{
  comparison: "gt" | "gte" | "lt" | "lte";
  field: "current_role_tenure";
  id: FilterKey;
  kind: "tenure_months";
  months: number;
}>;

export type StrategyRadiusFilterLeafV1 = Readonly<{
  center:
    | Readonly<{ kind: "coordinates"; latitude: number; longitude: number }>
    | Readonly<{ kind: "label"; value: string }>;
  field: "person_location";
  id: FilterKey;
  kind: "radius";
  radiusKm: number;
  relation: "outside" | "within";
}>;

export type StrategyBooleanFilterLeafV1 = Readonly<{
  field: "current_role_is_primary";
  id: FilterKey;
  kind: "boolean";
  value: true;
}>;

export type StrategyFilterLeafV1 =
  | StrategyBooleanFilterLeafV1
  | StrategyIntegerBoundFilterLeafV1
  | StrategyRadiusFilterLeafV1
  | StrategySetFilterLeafV1
  | StrategyTenureFilterLeafV1
  | StrategyTextFilterLeafV1;

type EmploymentTextFieldV1 = Extract<
  StrategyTextFieldV1,
  "any_title" | "current_title" | "past_title"
>;
type EmploymentSetFieldV1 = Extract<
  StrategySetFieldV1,
  StrategyEmploymentFieldV1
>;

export type StrategyEmploymentFilterLeafV1 =
  | (Omit<StrategyTextFilterLeafV1, "field"> &
      Readonly<{ field: EmploymentTextFieldV1 }>)
  | (Omit<StrategySetFilterLeafV1, "field"> &
      Readonly<{ field: EmploymentSetFieldV1 }>)
  | StrategyBooleanFilterLeafV1
  | StrategyIntegerBoundFilterLeafV1
  | StrategyTenureFilterLeafV1;

export type StrategyEmploymentPredicateGroupV1 = Readonly<{
  children: readonly (
    StrategyEmploymentFilterLeafV1 | StrategyEmploymentPredicateGroupV1
  )[];
  id: FilterKey;
  kind: "all" | "any";
}>;

export type StrategySameEmploymentGroupV1 = Readonly<{
  id: FilterKey;
  kind: "same_employment";
  predicate: StrategyEmploymentPredicateGroupV1;
  scope: StrategyEmploymentScopeV1;
}>;

export type StrategyBooleanGroupV1 = Readonly<{
  children: readonly (
    | StrategyBooleanGroupV1
    | StrategyFilterLeafV1
    | StrategySameEmploymentGroupV1
  )[];
  id: FilterKey;
  kind: "all" | "any";
}>;

export type StrategySameEmploymentHardConstraintV1 = Readonly<{
  hardLeafIds: readonly FilterKey[];
  id: FilterKey;
  kind: "same_employment_hard";
  predicate: StrategyEmploymentPredicateGroupV1;
  scope: StrategyEmploymentScopeV1;
}>;

export type StrategyHardConstraintV1 =
  StrategyFilterLeafV1 | StrategySameEmploymentHardConstraintV1;

export type StrategyFiltersV1 = Readonly<{
  hardConstraints: readonly StrategyHardConstraintV1[];
  root: StrategyBooleanGroupV1;
  schemaVersion: 1;
}>;

export type StrategyFilterLeafV2 = StrategyFilterLeafV1;

type EmploymentTextFieldV2 = Extract<
  StrategyTextFieldV1,
  "any_title" | "current_role_description" | "current_title" | "past_title"
>;
type EmploymentSetFieldV2 = Extract<
  StrategySetFieldV1,
  StrategyEmploymentFieldV2
>;

export type StrategyEmploymentFilterLeafV2 =
  | (Omit<StrategyTextFilterLeafV1, "field"> &
      Readonly<{ field: EmploymentTextFieldV2 }>)
  | (Omit<StrategySetFilterLeafV1, "field"> &
      Readonly<{ field: EmploymentSetFieldV2 }>)
  | StrategyBooleanFilterLeafV1
  | StrategyIntegerBoundFilterLeafV1
  | StrategyTenureFilterLeafV1;

export type StrategyEmploymentPredicateGroupV2 = Readonly<{
  children: readonly (
    StrategyEmploymentFilterLeafV2 | StrategyEmploymentPredicateGroupV2
  )[];
  id: FilterKey;
  kind: "all" | "any";
}>;

export type StrategySameEmploymentGroupV2 = Readonly<{
  id: FilterKey;
  kind: "same_employment";
  predicate: StrategyEmploymentPredicateGroupV2;
  scope: StrategyEmploymentScopeV2;
}>;

export type StrategyBooleanGroupV2 = Readonly<{
  children: readonly (
    | StrategyBooleanGroupV2
    | StrategyFilterLeafV2
    | StrategySameEmploymentGroupV2
  )[];
  id: FilterKey;
  kind: "all" | "any";
}>;

export type StrategySameEmploymentHardConstraintV2 = Readonly<{
  hardLeafIds: readonly FilterKey[];
  id: FilterKey;
  kind: "same_employment_hard";
  predicate: StrategyEmploymentPredicateGroupV2;
  scope: StrategyEmploymentScopeV2;
}>;

export type StrategyHardConstraintV2 =
  StrategyFilterLeafV2 | StrategySameEmploymentHardConstraintV2;

export type StrategyFiltersV2 = Readonly<{
  hardConstraints: readonly StrategyHardConstraintV2[];
  root: StrategyBooleanGroupV2;
  schemaVersion: 2;
}>;

export type StrategyCriterionEffectV1 = "hard_exclude" | "penalty" | "positive";
export type StrategyCriterionMagnitudeV1 = 1 | 2 | 3;
export type StrategyCriterionWeightLabelV1 =
  "heavy" | "high" | "low" | "medium";

export type StrategyCriterionV1 = Readonly<{
  description: string;
  effect: StrategyCriterionEffectV1;
  hardConstraintFilterIds: readonly FilterKey[];
  id: CriterionKey;
  label: string;
  magnitude: StrategyCriterionMagnitudeV1 | null;
  ordinal: number;
  weightLabel: StrategyCriterionWeightLabelV1 | null;
}>;

export type StrategyCriteriaV1 = Readonly<{
  items: readonly StrategyCriterionV1[];
  schemaVersion: 1;
}>;

export type StrategyContentV1 = Readonly<{
  criteria: StrategyCriteriaV1;
  filters: StrategyFiltersV1;
}>;

export type StrategyContentV2 = Readonly<{
  criteria: StrategyCriteriaV1;
  filters: StrategyFiltersV2;
}>;

export type StrategyDirectEditV1 =
  | Readonly<{
      changeKind: "filters";
      filters: StrategyFiltersV1;
      schemaVersion: 1;
    }>
  | Readonly<{
      changeKind: "criteria";
      criteria: StrategyCriteriaV1;
      schemaVersion: 1;
    }>
  | Readonly<{
      changeKind: "hard_exclusion_bundle";
      criteria: StrategyCriteriaV1;
      filters: StrategyFiltersV1;
      schemaVersion: 1;
    }>;

/** The edit envelope stays at V1; only its nested Filters contract advances. */
export type StrategyDirectEditV2 =
  | Readonly<{
      changeKind: "filters";
      filters: StrategyFiltersV2;
      schemaVersion: 1;
    }>
  | Readonly<{
      changeKind: "criteria";
      criteria: StrategyCriteriaV1;
      schemaVersion: 1;
    }>
  | Readonly<{
      changeKind: "hard_exclusion_bundle";
      criteria: StrategyCriteriaV1;
      filters: StrategyFiltersV2;
      schemaVersion: 1;
    }>;

export type StrategyContentSourceKindV1 =
  "company_brain_item" | "human_reason" | "member_message" | "role_brain_item";

export type StrategyGroundingSourceV1 = Readonly<{
  contentChecksum: string;
  sourceKey: string;
  sourceKind: StrategyContentSourceKindV1;
}>;

export type StrategyGroundingEntryV1 = Readonly<{
  block: StrategyContentBlock;
  itemKey: FilterKey | CriterionKey;
  sources: readonly StrategyGroundingSourceV1[];
}>;

export type StrategyGroundingManifestV1 = Readonly<{
  entries: readonly StrategyGroundingEntryV1[];
  schemaVersion: 1;
}>;

export type StrategyCreationChannel =
  | "agent_confirmed"
  | "brain_generation"
  | "compatibility_review"
  | "direct_edit"
  | "expansion_confirmed"
  | "feedback_confirmed";

export type StrategyValidationErrorCode =
  | "strategy_agent_history_invalid"
  | "strategy_content_invalid"
  | "strategy_criteria_invalid"
  | "strategy_depth_exceeded"
  | "strategy_direct_edit_invalid"
  | "strategy_duplicate_key"
  | "strategy_employment_correlation_required"
  | "strategy_employment_scope_mismatch"
  | "strategy_filter_invalid"
  | "strategy_filters_invalid"
  | "strategy_grounding_invalid"
  | "strategy_group_invalid"
  | "strategy_hard_constraint_invalid"
  | "strategy_hard_leaf_partition_invalid"
  | "strategy_hard_leaf_reference_invalid"
  | "strategy_positive_criterion_required"
  | "strategy_proposal_invalid"
  | "strategy_reason_invalid";

export type StrategyValidationResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{
      error: Readonly<{
        code: StrategyValidationErrorCode;
        kind: "validation";
        path: string;
      }>;
      ok: false;
    }>;

const filterKeyPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;
const disallowedTextPattern = /[\p{Cc}\p{Cs}]/u;
const executableTextPattern =
  /(?:\(\.\)|\[\.\]|\(!\)|=>|=<|\||\b[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+\b)/u;
const textFieldSet: ReadonlySet<string> = new Set(strategyTextFields);
const setFieldSet: ReadonlySet<string> = new Set(strategySetFields);
const employmentFieldSet: ReadonlySet<string> = new Set(
  strategyEmploymentFields,
);
const comparisonSet: ReadonlySet<string> = new Set(["gt", "gte", "lt", "lte"]);
const scopeSet: ReadonlySet<string> = new Set(["any", "current", "past"]);
const contentBlockSet: ReadonlySet<string> = new Set(strategyContentBlocks);
const contentSourceKindSet: ReadonlySet<string> = new Set([
  "company_brain_item",
  "human_reason",
  "member_message",
  "role_brain_item",
]);

function valid<T>(value: T): StrategyValidationResult<T> {
  return Object.freeze({ ok: true as const, value });
}

function invalid<T>(
  code: StrategyValidationErrorCode,
  path: string,
): StrategyValidationResult<T> {
  return Object.freeze({
    error: Object.freeze({ code, kind: "validation" as const, path }),
    ok: false as const,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key))
  );
}

function codePointLength(value: string): number {
  return [...value].length;
}

function normalizeBoundedText(
  value: unknown,
  maximumCodePoints: number,
): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFC").trim();
  const length = codePointLength(normalized);
  return length >= 1 &&
    length <= maximumCodePoints &&
    !disallowedTextPattern.test(normalized)
    ? normalized
    : null;
}

function compareUtf8(left: string, right: string): number {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  const length = Math.min(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    const difference = leftBytes[index]! - rightBytes[index]!;
    if (difference !== 0) return difference;
  }
  return leftBytes.length - rightBytes.length;
}

function normalizeKey(value: unknown): FilterKey | null {
  return typeof value === "string" && filterKeyPattern.test(value)
    ? value
    : null;
}

function normalizeFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Object.is(value, -0) ? 0 : value;
}

function normalizeInteger(
  value: unknown,
  minimum: number,
  maximum: number,
): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
    ? value
    : null;
}

function normalizeDomain(value: unknown): string | null {
  const text = normalizeBoundedText(value, 200)?.toLowerCase() ?? null;
  if (
    text === null ||
    text.length > 253 ||
    !text.includes(".") ||
    /[\s\/:?#@\[\]]/u.test(text)
  ) {
    return null;
  }
  const labels = text.split(".");
  const finalLabel = labels.at(-1);
  if (
    finalLabel === undefined ||
    !/^[a-z]/u.test(finalLabel) ||
    labels.some(
      (label) =>
        label.length === 0 ||
        new TextEncoder().encode(label).length > 63 ||
        label.startsWith("-") ||
        label.endsWith("-") ||
        !/^[a-z0-9-]+$/u.test(label),
    )
  ) {
    return null;
  }
  return text;
}

function registerKey(
  value: unknown,
  keys: Set<string>,
  path: string,
): StrategyValidationResult<FilterKey> {
  const key = normalizeKey(value);
  if (key === null) return invalid("strategy_filter_invalid", path);
  if (keys.has(key)) return invalid("strategy_duplicate_key", path);
  keys.add(key);
  return valid(key);
}

function normalizeLeaf(
  input: unknown,
  keys: Set<string>,
  path: string,
): StrategyValidationResult<StrategyFilterLeafV1> {
  if (!isRecord(input) || typeof input.kind !== "string") {
    return invalid("strategy_filter_invalid", path);
  }
  const idResult = registerKey(input.id, keys, `${path}.id`);
  if (!idResult.ok) return idResult;

  if (input.kind === "text") {
    if (
      !hasExactKeys(input, [
        "id",
        "kind",
        "field",
        "match",
        "polarity",
        "value",
      ]) ||
      typeof input.field !== "string" ||
      !textFieldSet.has(input.field) ||
      (input.match !== "all_words" && input.match !== "phrase") ||
      (input.polarity !== "include" && input.polarity !== "exclude") ||
      (input.polarity === "exclude" && input.match !== "phrase")
    ) {
      return invalid("strategy_filter_invalid", path);
    }
    const value = normalizeBoundedText(input.value, 200);
    if (value === null || value.includes("|"))
      return invalid("strategy_filter_invalid", `${path}.value`);
    return valid(
      Object.freeze({
        field: input.field as StrategyTextFieldV1,
        id: idResult.value,
        kind: "text" as const,
        match: input.match,
        polarity: input.polarity,
        value,
      }),
    );
  }

  if (input.kind === "set") {
    if (
      !hasExactKeys(input, ["id", "kind", "field", "polarity", "values"]) ||
      typeof input.field !== "string" ||
      !setFieldSet.has(input.field) ||
      (input.polarity !== "include" && input.polarity !== "exclude") ||
      !Array.isArray(input.values) ||
      input.values.length < 1 ||
      input.values.length > 25
    ) {
      return invalid("strategy_filter_invalid", path);
    }
    const isDomain = input.field.endsWith("_company_domain");
    const values: string[] = [];
    const seen = new Set<string>();
    for (const [index, rawValue] of input.values.entries()) {
      const value = isDomain
        ? normalizeDomain(rawValue)
        : normalizeBoundedText(rawValue, 200);
      if (value === null || value.includes("|") || seen.has(value)) {
        return invalid("strategy_filter_invalid", `${path}.values.${index}`);
      }
      seen.add(value);
      values.push(value);
    }
    values.sort(compareUtf8);
    return valid(
      Object.freeze({
        field: input.field as StrategySetFieldV1,
        id: idResult.value,
        kind: "set" as const,
        polarity: input.polarity,
        values: Object.freeze(values),
      }),
    );
  }

  if (input.kind === "integer_bound") {
    const value = normalizeInteger(input.value, 1, 10_000_000);
    if (
      !hasExactKeys(input, ["id", "kind", "field", "comparison", "value"]) ||
      input.field !== "current_company_headcount" ||
      typeof input.comparison !== "string" ||
      !comparisonSet.has(input.comparison) ||
      value === null
    ) {
      return invalid("strategy_filter_invalid", path);
    }
    return valid(
      Object.freeze({
        comparison: input.comparison as "gt" | "gte" | "lt" | "lte",
        field: "current_company_headcount" as const,
        id: idResult.value,
        kind: "integer_bound" as const,
        value,
      }),
    );
  }

  if (input.kind === "tenure_months") {
    const months = normalizeInteger(input.months, 0, 600);
    if (
      !hasExactKeys(input, ["id", "kind", "field", "comparison", "months"]) ||
      input.field !== "current_role_tenure" ||
      typeof input.comparison !== "string" ||
      !comparisonSet.has(input.comparison) ||
      months === null
    ) {
      return invalid("strategy_filter_invalid", path);
    }
    return valid(
      Object.freeze({
        comparison: input.comparison as "gt" | "gte" | "lt" | "lte",
        field: "current_role_tenure" as const,
        id: idResult.value,
        kind: "tenure_months" as const,
        months,
      }),
    );
  }

  if (input.kind === "radius") {
    const radiusKm = normalizeFiniteNumber(input.radiusKm);
    if (
      !hasExactKeys(input, [
        "id",
        "kind",
        "field",
        "relation",
        "center",
        "radiusKm",
      ]) ||
      input.field !== "person_location" ||
      (input.relation !== "within" && input.relation !== "outside") ||
      radiusKm === null ||
      radiusKm < 1 ||
      radiusKm > 500 ||
      !isRecord(input.center) ||
      typeof input.center.kind !== "string"
    ) {
      return invalid("strategy_filter_invalid", path);
    }
    let center: StrategyRadiusFilterLeafV1["center"];
    if (input.center.kind === "label") {
      const value = normalizeBoundedText(input.center.value, 200);
      if (
        !hasExactKeys(input.center, ["kind", "value"]) ||
        value === null ||
        value.includes("|")
      ) {
        return invalid("strategy_filter_invalid", `${path}.center`);
      }
      center = Object.freeze({ kind: "label" as const, value });
    } else if (input.center.kind === "coordinates") {
      const latitude = normalizeFiniteNumber(input.center.latitude);
      const longitude = normalizeFiniteNumber(input.center.longitude);
      if (
        !hasExactKeys(input.center, ["kind", "latitude", "longitude"]) ||
        latitude === null ||
        longitude === null ||
        latitude < -90 ||
        latitude > 90 ||
        Number(latitude.toFixed(6)) !== latitude ||
        longitude < -180 ||
        longitude > 180 ||
        Number(longitude.toFixed(6)) !== longitude
      ) {
        return invalid("strategy_filter_invalid", `${path}.center`);
      }
      center = Object.freeze({
        kind: "coordinates" as const,
        latitude,
        longitude,
      });
    } else {
      return invalid("strategy_filter_invalid", `${path}.center`);
    }
    return valid(
      Object.freeze({
        center,
        field: "person_location" as const,
        id: idResult.value,
        kind: "radius" as const,
        radiusKm,
        relation: input.relation,
      }),
    );
  }

  if (
    input.kind === "boolean" &&
    hasExactKeys(input, ["id", "kind", "field", "value"]) &&
    input.field === "current_role_is_primary" &&
    input.value === true
  ) {
    return valid(
      Object.freeze({
        field: "current_role_is_primary" as const,
        id: idResult.value,
        kind: "boolean" as const,
        value: true as const,
      }),
    );
  }

  return invalid("strategy_filter_invalid", path);
}

function employmentScopeForField(
  field: StrategyEmploymentFieldV1,
): StrategyEmploymentScopeV1 {
  if (field.startsWith("past_")) return "past";
  if (field.startsWith("any_")) return "any";
  return "current";
}

function isEmploymentLeaf(
  leaf: StrategyFilterLeafV1,
): leaf is StrategyEmploymentFilterLeafV1 {
  return employmentFieldSet.has(leaf.field);
}

function isPositiveLeaf(leaf: StrategyFilterLeafV1): boolean {
  if (leaf.kind === "text" || leaf.kind === "set") {
    return leaf.polarity === "include";
  }
  if (leaf.kind === "radius") return leaf.relation === "within";
  return true;
}

function normalizeEmploymentPredicate(
  input: unknown,
  keys: Set<string>,
  path: string,
  scope: StrategyEmploymentScopeV1,
  depth: number,
  leafPaths: Map<string, readonly ("all" | "any")[]>,
  ancestors: readonly ("all" | "any")[] = [],
): StrategyValidationResult<StrategyEmploymentPredicateGroupV1> {
  if (depth > 4) return invalid("strategy_depth_exceeded", path);
  if (
    !isRecord(input) ||
    !hasExactKeys(input, ["id", "kind", "children"]) ||
    (input.kind !== "all" && input.kind !== "any") ||
    !Array.isArray(input.children) ||
    input.children.length < 1 ||
    input.children.length > 20
  ) {
    return invalid("strategy_group_invalid", path);
  }
  const idResult = registerKey(input.id, keys, `${path}.id`);
  if (!idResult.ok) return idResult;
  const nextAncestors: readonly ("all" | "any")[] = Object.freeze([
    ...ancestors,
    input.kind,
  ]);
  const children: (
    StrategyEmploymentFilterLeafV1 | StrategyEmploymentPredicateGroupV1
  )[] = [];
  for (const [index, child] of input.children.entries()) {
    const childPath = `${path}.children.${index}`;
    if (isRecord(child) && (child.kind === "all" || child.kind === "any")) {
      const group = normalizeEmploymentPredicate(
        child,
        keys,
        childPath,
        scope,
        depth + 1,
        leafPaths,
        nextAncestors,
      );
      if (!group.ok) return group;
      children.push(group.value);
      continue;
    }
    const leaf = normalizeLeaf(child, keys, childPath);
    if (!leaf.ok) return leaf;
    if (
      !isEmploymentLeaf(leaf.value) ||
      !isPositiveLeaf(leaf.value) ||
      employmentScopeForField(leaf.value.field) !== scope
    ) {
      return invalid("strategy_employment_scope_mismatch", childPath);
    }
    leafPaths.set(leaf.value.id, nextAncestors);
    children.push(leaf.value);
  }
  return valid(
    Object.freeze({
      children: Object.freeze(children),
      id: idResult.value,
      kind: input.kind,
    }),
  );
}

function collectDocumentScopes(
  node:
    | StrategyBooleanGroupV1
    | StrategyFilterLeafV1
    | StrategySameEmploymentGroupV1,
): ReadonlySet<StrategyEmploymentScopeV1> {
  if (node.kind === "same_employment") return new Set([node.scope]);
  if (node.kind === "all" || node.kind === "any") {
    const scopes = new Set<StrategyEmploymentScopeV1>();
    for (const child of node.children) {
      for (const scope of collectDocumentScopes(child)) scopes.add(scope);
    }
    return scopes;
  }
  const leaf = node as StrategyFilterLeafV1;
  return isEmploymentLeaf(leaf) && isPositiveLeaf(leaf)
    ? new Set([employmentScopeForField(leaf.field)])
    : new Set();
}

function validateDocumentCorrelation(
  group: StrategyBooleanGroupV1,
  path: string,
): StrategyValidationResult<StrategyBooleanGroupV1> {
  for (const [index, child] of group.children.entries()) {
    if (child.kind === "all" || child.kind === "any") {
      const nested = validateDocumentCorrelation(
        child as StrategyBooleanGroupV1,
        `${path}.children.${index}`,
      );
      if (!nested.ok) return nested;
    }
  }
  if (group.kind === "all") {
    const seen = new Set<StrategyEmploymentScopeV1>();
    for (const child of group.children) {
      for (const scope of collectDocumentScopes(child)) {
        if (seen.has(scope)) {
          return invalid("strategy_employment_correlation_required", path);
        }
        seen.add(scope);
      }
    }
  }
  return valid(group);
}

function normalizeDocumentGroup(
  input: unknown,
  keys: Set<string>,
  path: string,
  depth: number,
): StrategyValidationResult<StrategyBooleanGroupV1> {
  if (depth > 4) return invalid("strategy_depth_exceeded", path);
  if (
    !isRecord(input) ||
    !hasExactKeys(input, ["id", "kind", "children"]) ||
    (input.kind !== "all" && input.kind !== "any") ||
    !Array.isArray(input.children) ||
    input.children.length < 1 ||
    input.children.length > 20
  ) {
    return invalid("strategy_group_invalid", path);
  }
  const idResult = registerKey(input.id, keys, `${path}.id`);
  if (!idResult.ok) return idResult;
  const children: StrategyBooleanGroupV1["children"][number][] = [];
  for (const [index, child] of input.children.entries()) {
    const childPath = `${path}.children.${index}`;
    if (isRecord(child) && (child.kind === "all" || child.kind === "any")) {
      const group = normalizeDocumentGroup(child, keys, childPath, depth + 1);
      if (!group.ok) return group;
      children.push(group.value);
      continue;
    }
    if (isRecord(child) && child.kind === "same_employment") {
      if (
        depth >= 4 ||
        !hasExactKeys(child, ["id", "kind", "scope", "predicate"]) ||
        typeof child.scope !== "string" ||
        !scopeSet.has(child.scope)
      ) {
        return invalid("strategy_group_invalid", childPath);
      }
      const sameId = registerKey(child.id, keys, `${childPath}.id`);
      if (!sameId.ok) return sameId;
      const leafPaths = new Map<string, readonly ("all" | "any")[]>();
      const predicate = normalizeEmploymentPredicate(
        child.predicate,
        keys,
        `${childPath}.predicate`,
        child.scope as StrategyEmploymentScopeV1,
        depth + 1,
        leafPaths,
      );
      if (!predicate.ok) return predicate;
      if (leafPaths.size < 2 || leafPaths.size > 20) {
        return invalid("strategy_group_invalid", `${childPath}.predicate`);
      }
      children.push(
        Object.freeze({
          id: sameId.value,
          kind: "same_employment" as const,
          predicate: predicate.value,
          scope: child.scope as StrategyEmploymentScopeV1,
        }),
      );
      continue;
    }
    const leaf = normalizeLeaf(child, keys, childPath);
    if (!leaf.ok) return leaf;
    if (!isPositiveLeaf(leaf.value)) {
      return invalid("strategy_hard_constraint_invalid", childPath);
    }
    children.push(leaf.value);
  }
  const group = Object.freeze({
    children: Object.freeze(children),
    id: idResult.value,
    kind: input.kind,
  });
  return validateDocumentCorrelation(group, path);
}

function collectLeavesFromPredicate(
  group: StrategyEmploymentPredicateGroupV1,
): readonly StrategyEmploymentFilterLeafV1[] {
  const leaves: StrategyEmploymentFilterLeafV1[] = [];
  for (const child of group.children) {
    if (child.kind === "all" || child.kind === "any") {
      leaves.push(
        ...collectLeavesFromPredicate(
          child as StrategyEmploymentPredicateGroupV1,
        ),
      );
    } else {
      leaves.push(child as StrategyEmploymentFilterLeafV1);
    }
  }
  return leaves;
}

function collectLeavesFromDocument(
  group: StrategyBooleanGroupV1,
): readonly StrategyFilterLeafV1[] {
  const leaves: StrategyFilterLeafV1[] = [];
  for (const child of group.children) {
    if (child.kind === "all" || child.kind === "any") {
      leaves.push(
        ...collectLeavesFromDocument(child as StrategyBooleanGroupV1),
      );
    } else if (child.kind === "same_employment") {
      leaves.push(...collectLeavesFromPredicate(child.predicate));
    } else {
      leaves.push(child as StrategyFilterLeafV1);
    }
  }
  return leaves;
}

/** Normalize and validate the complete provider-neutral Filters AST. */
export function normalizeStrategyFiltersV1(
  input: unknown,
): StrategyValidationResult<StrategyFiltersV1> {
  if (
    !isRecord(input) ||
    !hasExactKeys(input, ["schemaVersion", "root", "hardConstraints"]) ||
    input.schemaVersion !== strategyFiltersSchemaVersion ||
    !Array.isArray(input.hardConstraints) ||
    input.hardConstraints.length > 20
  ) {
    return invalid("strategy_filters_invalid", "filters");
  }

  const keys = new Set<string>();
  const root = normalizeDocumentGroup(input.root, keys, "filters.root", 1);
  if (!root.ok) return root;
  const hardConstraints: StrategyHardConstraintV1[] = [];
  const correlatedHardScopes = new Set<StrategyEmploymentScopeV1>();
  let logicalHardLeafCount = 0;

  for (const [index, clause] of input.hardConstraints.entries()) {
    const path = `filters.hardConstraints.${index}`;
    if (isRecord(clause) && clause.kind === "same_employment_hard") {
      if (
        !hasExactKeys(clause, [
          "id",
          "kind",
          "scope",
          "predicate",
          "hardLeafIds",
        ]) ||
        typeof clause.scope !== "string" ||
        !scopeSet.has(clause.scope) ||
        !Array.isArray(clause.hardLeafIds) ||
        clause.hardLeafIds.length < 1 ||
        clause.hardLeafIds.length > 20 ||
        correlatedHardScopes.has(clause.scope as StrategyEmploymentScopeV1)
      ) {
        return invalid("strategy_hard_constraint_invalid", path);
      }
      const id = registerKey(clause.id, keys, `${path}.id`);
      if (!id.ok) return id;
      const leafPaths = new Map<string, readonly ("all" | "any")[]>();
      const predicate = normalizeEmploymentPredicate(
        clause.predicate,
        keys,
        `${path}.predicate`,
        clause.scope as StrategyEmploymentScopeV1,
        2,
        leafPaths,
      );
      if (!predicate.ok) return predicate;
      if (leafPaths.size < 1 || leafPaths.size > 20) {
        return invalid("strategy_hard_constraint_invalid", `${path}.predicate`);
      }
      const hardLeafIds: string[] = [];
      const seenHardIds = new Set<string>();
      for (const [hardIndex, rawId] of clause.hardLeafIds.entries()) {
        const hardId = normalizeKey(rawId);
        const ancestors = hardId === null ? undefined : leafPaths.get(hardId);
        if (
          hardId === null ||
          ancestors === undefined ||
          ancestors.includes("any") ||
          seenHardIds.has(hardId)
        ) {
          return invalid(
            "strategy_hard_leaf_reference_invalid",
            `${path}.hardLeafIds.${hardIndex}`,
          );
        }
        seenHardIds.add(hardId);
        hardLeafIds.push(hardId);
      }
      hardLeafIds.sort(compareUtf8);
      logicalHardLeafCount += hardLeafIds.length;
      correlatedHardScopes.add(clause.scope as StrategyEmploymentScopeV1);
      hardConstraints.push(
        Object.freeze({
          hardLeafIds: Object.freeze(hardLeafIds),
          id: id.value,
          kind: "same_employment_hard" as const,
          predicate: predicate.value,
          scope: clause.scope as StrategyEmploymentScopeV1,
        }),
      );
      continue;
    }

    const leaf = normalizeLeaf(clause, keys, path);
    if (!leaf.ok) return leaf;
    if (isEmploymentLeaf(leaf.value) && isPositiveLeaf(leaf.value)) {
      return invalid("strategy_hard_constraint_invalid", path);
    }
    hardConstraints.push(leaf.value);
    logicalHardLeafCount += 1;
  }

  if (logicalHardLeafCount > 20) {
    return invalid(
      "strategy_hard_constraint_invalid",
      "filters.hardConstraints",
    );
  }

  const rootScopes = collectDocumentScopes(root.value);
  for (const scope of correlatedHardScopes) {
    if (rootScopes.has(scope)) {
      return invalid(
        "strategy_employment_correlation_required",
        "filters.hardConstraints",
      );
    }
  }

  const totalLeaves =
    collectLeavesFromDocument(root.value).length +
    hardConstraints.reduce(
      (count, clause) =>
        count +
        (clause.kind === "same_employment_hard"
          ? collectLeavesFromPredicate(clause.predicate).length
          : 1),
      0,
    );
  if (totalLeaves < 1 || totalLeaves > 40) {
    return invalid("strategy_filters_invalid", "filters");
  }

  return valid(
    Object.freeze({
      hardConstraints: Object.freeze(hardConstraints),
      root: root.value,
      schemaVersion: strategyFiltersSchemaVersion,
    }),
  );
}

function translateDescriptionEmploymentForV1(
  input: unknown,
  descriptionLeafIds: Set<string>,
): unknown {
  if (Array.isArray(input)) {
    return input.map((child) =>
      translateDescriptionEmploymentForV1(child, descriptionLeafIds),
    );
  }
  if (!isRecord(input)) return input;
  const translated = Object.fromEntries(
    Object.entries(input).map(([key, value]) => [
      key,
      translateDescriptionEmploymentForV1(value, descriptionLeafIds),
    ]),
  );
  if (
    input.kind === "text" &&
    input.field === "current_role_description" &&
    typeof input.id === "string"
  ) {
    descriptionLeafIds.add(input.id);
    translated.field = "current_title";
  }
  return translated;
}

function restoreDescriptionLeafV2(
  leaf: StrategyFilterLeafV1,
  descriptionLeafIds: ReadonlySet<string>,
): StrategyFilterLeafV2 {
  return leaf.kind === "text" && descriptionLeafIds.has(leaf.id)
    ? Object.freeze({ ...leaf, field: "current_role_description" as const })
    : leaf;
}

function restoreDescriptionPredicateV2(
  group: StrategyEmploymentPredicateGroupV1,
  descriptionLeafIds: ReadonlySet<string>,
): StrategyEmploymentPredicateGroupV2 {
  return Object.freeze({
    children: Object.freeze(
      group.children.map((child) =>
        "children" in child
          ? restoreDescriptionPredicateV2(child, descriptionLeafIds)
          : (restoreDescriptionLeafV2(
              child,
              descriptionLeafIds,
            ) as StrategyEmploymentFilterLeafV2),
      ),
    ),
    id: group.id,
    kind: group.kind,
  });
}

function restoreDescriptionDocumentV2(
  group: StrategyBooleanGroupV1,
  descriptionLeafIds: ReadonlySet<string>,
): StrategyBooleanGroupV2 {
  return Object.freeze({
    children: Object.freeze(
      group.children.map((child) => {
        if ("children" in child) {
          return restoreDescriptionDocumentV2(child, descriptionLeafIds);
        }
        if (child.kind === "same_employment") {
          return Object.freeze({
            id: child.id,
            kind: child.kind,
            predicate: restoreDescriptionPredicateV2(
              child.predicate,
              descriptionLeafIds,
            ),
            scope: child.scope,
          });
        }
        return restoreDescriptionLeafV2(child, descriptionLeafIds);
      }),
    ),
    id: group.id,
    kind: group.kind,
  });
}

/**
 * Normalize Filters V2. Its sole semantic delta is that current-role
 * description participates in the same current-employment correlation rules
 * as title, company, headcount, tenure and primary-role predicates.
 */
export function normalizeStrategyFiltersV2(
  input: unknown,
): StrategyValidationResult<StrategyFiltersV2> {
  if (
    !isRecord(input) ||
    !hasExactKeys(input, ["schemaVersion", "root", "hardConstraints"]) ||
    input.schemaVersion !== strategyFiltersSchemaVersionV2
  ) {
    return invalid("strategy_filters_invalid", "filters");
  }
  const descriptionLeafIds = new Set<string>();
  const translated = translateDescriptionEmploymentForV1(
    { ...input, schemaVersion: strategyFiltersSchemaVersion },
    descriptionLeafIds,
  );
  const normalized = normalizeStrategyFiltersV1(translated);
  if (!normalized.ok) return normalized;
  return valid(
    Object.freeze({
      hardConstraints: Object.freeze(
        normalized.value.hardConstraints.map((constraint) =>
          constraint.kind === "same_employment_hard"
            ? Object.freeze({
                hardLeafIds: constraint.hardLeafIds,
                id: constraint.id,
                kind: constraint.kind,
                predicate: restoreDescriptionPredicateV2(
                  constraint.predicate,
                  descriptionLeafIds,
                ),
                scope: constraint.scope,
              })
            : restoreDescriptionLeafV2(constraint, descriptionLeafIds),
        ),
      ),
      root: restoreDescriptionDocumentV2(
        normalized.value.root,
        descriptionLeafIds,
      ),
      schemaVersion: strategyFiltersSchemaVersionV2,
    }),
  );
}

function logicalHardLeafIds(
  filters: StrategyFiltersV1 | StrategyFiltersV2,
): readonly FilterKey[] {
  return filters.hardConstraints.flatMap((clause) =>
    clause.kind === "same_employment_hard" ? clause.hardLeafIds : [clause.id],
  );
}

export function deriveStrategyWeightLabel(
  effect: Exclude<StrategyCriterionEffectV1, "hard_exclude">,
  magnitude: StrategyCriterionMagnitudeV1,
): StrategyCriterionWeightLabelV1 {
  if (magnitude === 1) return "low";
  if (magnitude === 2) return "medium";
  return effect === "penalty" ? "heavy" : "high";
}

/** Normalize Criteria and prove its hard-exclusion partition against Filters. */
export function normalizeStrategyCriteriaV1(
  input: unknown,
  filters: StrategyFiltersV1 | StrategyFiltersV2,
): StrategyValidationResult<StrategyCriteriaV1> {
  if (
    !isRecord(input) ||
    !hasExactKeys(input, ["schemaVersion", "items"]) ||
    input.schemaVersion !== strategyCriteriaSchemaVersion ||
    !Array.isArray(input.items) ||
    input.items.length < 1 ||
    input.items.length > 20
  ) {
    return invalid("strategy_criteria_invalid", "criteria");
  }

  const expectedHardIds = new Set(logicalHardLeafIds(filters));
  const referencedHardIds = new Set<string>();
  const criterionIds = new Set<string>();
  const items: StrategyCriterionV1[] = [];
  let positiveCount = 0;

  for (const [index, rawItem] of input.items.entries()) {
    const path = `criteria.items.${index}`;
    if (
      !isRecord(rawItem) ||
      !hasExactKeys(rawItem, [
        "id",
        "label",
        "description",
        "effect",
        "magnitude",
        "weightLabel",
        "hardConstraintFilterIds",
        "ordinal",
      ]) ||
      !Array.isArray(rawItem.hardConstraintFilterIds) ||
      rawItem.ordinal !== index
    ) {
      return invalid("strategy_criteria_invalid", path);
    }
    const id = normalizeKey(rawItem.id);
    const label = normalizeBoundedText(rawItem.label, 120);
    const description = normalizeBoundedText(rawItem.description, 500);
    if (
      id === null ||
      criterionIds.has(id) ||
      label === null ||
      description === null ||
      executableTextPattern.test(label) ||
      executableTextPattern.test(description) ||
      (rawItem.effect !== "positive" &&
        rawItem.effect !== "penalty" &&
        rawItem.effect !== "hard_exclude")
    ) {
      return invalid("strategy_criteria_invalid", path);
    }
    criterionIds.add(id);

    const hardConstraintFilterIds: string[] = [];
    const localHardIds = new Set<string>();
    for (const [
      hardIndex,
      rawId,
    ] of rawItem.hardConstraintFilterIds.entries()) {
      const hardId = normalizeKey(rawId);
      if (
        hardId === null ||
        localHardIds.has(hardId) ||
        referencedHardIds.has(hardId) ||
        !expectedHardIds.has(hardId)
      ) {
        return invalid(
          "strategy_hard_leaf_partition_invalid",
          `${path}.hardConstraintFilterIds.${hardIndex}`,
        );
      }
      localHardIds.add(hardId);
      referencedHardIds.add(hardId);
      hardConstraintFilterIds.push(hardId);
    }
    hardConstraintFilterIds.sort(compareUtf8);

    let magnitude: StrategyCriterionMagnitudeV1 | null = null;
    let weightLabel: StrategyCriterionWeightLabelV1 | null = null;
    if (rawItem.effect === "hard_exclude") {
      if (
        rawItem.magnitude !== null ||
        rawItem.weightLabel !== null ||
        hardConstraintFilterIds.length === 0
      ) {
        return invalid("strategy_criteria_invalid", path);
      }
    } else {
      if (
        rawItem.magnitude !== 1 &&
        rawItem.magnitude !== 2 &&
        rawItem.magnitude !== 3
      ) {
        return invalid("strategy_criteria_invalid", path);
      }
      magnitude = rawItem.magnitude;
      weightLabel = deriveStrategyWeightLabel(rawItem.effect, magnitude);
      if (
        rawItem.weightLabel !== weightLabel ||
        hardConstraintFilterIds.length !== 0
      ) {
        return invalid("strategy_criteria_invalid", path);
      }
      if (rawItem.effect === "positive") positiveCount += 1;
    }

    items.push(
      Object.freeze({
        description,
        effect: rawItem.effect,
        hardConstraintFilterIds: Object.freeze(hardConstraintFilterIds),
        id,
        label,
        magnitude,
        ordinal: index,
        weightLabel,
      }),
    );
  }

  if (positiveCount === 0) {
    return invalid("strategy_positive_criterion_required", "criteria.items");
  }
  if (
    referencedHardIds.size !== expectedHardIds.size ||
    [...expectedHardIds].some((id) => !referencedHardIds.has(id))
  ) {
    return invalid("strategy_hard_leaf_partition_invalid", "criteria.items");
  }

  return valid(
    Object.freeze({
      items: Object.freeze(items),
      schemaVersion: strategyCriteriaSchemaVersion,
    }),
  );
}

/** Normalize both blocks and enforce their cross-block invariants. */
export function normalizeStrategyContentV1(
  input: unknown,
): StrategyValidationResult<StrategyContentV1> {
  if (!isRecord(input) || !hasExactKeys(input, ["filters", "criteria"])) {
    return invalid("strategy_content_invalid", "content");
  }
  const filters = normalizeStrategyFiltersV1(input.filters);
  if (!filters.ok) return filters;
  const criteria = normalizeStrategyCriteriaV1(input.criteria, filters.value);
  if (!criteria.ok) return criteria;
  return valid(
    Object.freeze({ criteria: criteria.value, filters: filters.value }),
  );
}

/** Normalize complete Strategy content carrying the Filters V2 contract. */
export function normalizeStrategyContentV2(
  input: unknown,
): StrategyValidationResult<StrategyContentV2> {
  if (!isRecord(input) || !hasExactKeys(input, ["filters", "criteria"])) {
    return invalid("strategy_content_invalid", "content");
  }
  const filters = normalizeStrategyFiltersV2(input.filters);
  if (!filters.ok) return filters;
  const criteria = normalizeStrategyCriteriaV1(input.criteria, filters.value);
  if (!criteria.ok) return criteria;
  return valid(
    Object.freeze({ criteria: criteria.value, filters: filters.value }),
  );
}

function strategyItemOrder(
  content: StrategyContentV1 | StrategyContentV2,
): readonly Readonly<{
  block: StrategyContentBlock;
  itemKey: string;
}>[] {
  const filterKeys: Readonly<{
    block: "filters";
    itemKey: string;
  }>[] = [];
  const visit = (value: unknown): void => {
    if (!isRecord(value)) return;
    if (
      typeof value.kind === "string" &&
      !["all", "any", "same_employment", "same_employment_hard"].includes(
        value.kind,
      ) &&
      typeof value.id === "string"
    ) {
      filterKeys.push(
        Object.freeze({ block: "filters" as const, itemKey: value.id }),
      );
      return;
    }
    if (Array.isArray(value.children)) value.children.forEach(visit);
    if (isRecord(value.predicate)) visit(value.predicate);
  };
  visit(content.filters.root);
  content.filters.hardConstraints.forEach(visit);
  const criterionKeys = content.criteria.items.map((item) =>
    Object.freeze({ block: "criteria" as const, itemKey: item.id }),
  );
  return Object.freeze(
    [...filterKeys, ...criterionKeys].sort((left, right) => {
      if (left.block !== right.block) {
        return left.block === "filters" ? -1 : 1;
      }
      return compareUtf8(left.itemKey, right.itemKey);
    }),
  );
}

/**
 * Validate complete, ordered lineage. Generation may cite only either Brain;
 * human channels can additionally cite their exact normalized reason/message.
 */
function normalizeStrategyGroundingManifest(
  input: unknown,
  content: StrategyContentV1 | StrategyContentV2,
  creationChannel?: StrategyCreationChannel,
): StrategyValidationResult<StrategyGroundingManifestV1> {
  if (
    !isRecord(input) ||
    !hasExactKeys(input, ["schemaVersion", "entries"]) ||
    input.schemaVersion !== strategyGroundingSchemaVersion ||
    !Array.isArray(input.entries)
  ) {
    return invalid("strategy_grounding_invalid", "grounding");
  }
  const expected = strategyItemOrder(content);
  if (input.entries.length !== expected.length) {
    return invalid("strategy_grounding_invalid", "grounding.entries");
  }
  const entries: StrategyGroundingEntryV1[] = [];
  const inputByIdentity = new Map<string, unknown>();
  for (const rawEntry of input.entries) {
    if (
      !isRecord(rawEntry) ||
      typeof rawEntry.block !== "string" ||
      typeof rawEntry.itemKey !== "string"
    ) {
      return invalid("strategy_grounding_invalid", "grounding.entries");
    }
    const identity = `${rawEntry.block}\u0000${rawEntry.itemKey}`;
    if (inputByIdentity.has(identity)) {
      return invalid("strategy_grounding_invalid", "grounding.entries");
    }
    inputByIdentity.set(identity, rawEntry);
  }
  for (const [index, expectedEntry] of expected.entries()) {
    const identity = `${expectedEntry.block}\u0000${expectedEntry.itemKey}`;
    const rawEntry = inputByIdentity.get(identity);
    const path = `grounding.entries.${index}`;
    if (
      !isRecord(rawEntry) ||
      !hasExactKeys(rawEntry, ["block", "itemKey", "sources"]) ||
      typeof rawEntry.block !== "string" ||
      !contentBlockSet.has(rawEntry.block) ||
      rawEntry.block !== expectedEntry.block ||
      rawEntry.itemKey !== expectedEntry.itemKey ||
      !Array.isArray(rawEntry.sources) ||
      rawEntry.sources.length < 1 ||
      rawEntry.sources.length > 20
    ) {
      return invalid("strategy_grounding_invalid", path);
    }
    const sources: StrategyGroundingSourceV1[] = [];
    const sourceIdentities = new Set<string>();
    for (const [sourceIndex, rawSource] of rawEntry.sources.entries()) {
      const sourcePath = `${path}.sources.${sourceIndex}`;
      if (
        !isRecord(rawSource) ||
        !hasExactKeys(rawSource, [
          "sourceKind",
          "sourceKey",
          "contentChecksum",
        ]) ||
        typeof rawSource.sourceKind !== "string" ||
        !contentSourceKindSet.has(rawSource.sourceKind) ||
        typeof rawSource.contentChecksum !== "string" ||
        !checksumPattern.test(rawSource.contentChecksum)
      ) {
        return invalid("strategy_grounding_invalid", sourcePath);
      }
      const sourceKey = normalizeBoundedText(rawSource.sourceKey, 200);
      if (
        sourceKey === null ||
        (creationChannel === "brain_generation" &&
          rawSource.sourceKind !== "role_brain_item" &&
          rawSource.sourceKind !== "company_brain_item")
      ) {
        return invalid("strategy_grounding_invalid", sourcePath);
      }
      const sourceIdentity = `${rawSource.sourceKind}\u0000${sourceKey}\u0000${rawSource.contentChecksum}`;
      if (sourceIdentities.has(sourceIdentity)) {
        return invalid("strategy_grounding_invalid", sourcePath);
      }
      sourceIdentities.add(sourceIdentity);
      sources.push(
        Object.freeze({
          contentChecksum: rawSource.contentChecksum,
          sourceKey,
          sourceKind: rawSource.sourceKind as StrategyContentSourceKindV1,
        }),
      );
    }
    entries.push(
      Object.freeze({
        block: expectedEntry.block,
        itemKey: expectedEntry.itemKey,
        sources: Object.freeze(sources),
      }),
    );
  }
  return valid(
    Object.freeze({
      entries: Object.freeze(entries),
      schemaVersion: strategyGroundingSchemaVersion,
    }),
  );
}

export function normalizeStrategyGroundingManifestV1(
  input: unknown,
  content: StrategyContentV1,
  creationChannel?: StrategyCreationChannel,
): StrategyValidationResult<StrategyGroundingManifestV1> {
  return normalizeStrategyGroundingManifest(input, content, creationChannel);
}

export function normalizeStrategyGroundingManifestV2(
  input: unknown,
  content: StrategyContentV2,
  creationChannel?: StrategyCreationChannel,
): StrategyValidationResult<StrategyGroundingManifestV1> {
  return normalizeStrategyGroundingManifest(input, content, creationChannel);
}

function canonicalJsonValue(value: unknown): string {
  if (value === null || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new TypeError("Non-finite canonical number");
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonValue(item)).join(",")}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value).sort(compareUtf8);
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJsonValue(value[key])}`)
      .join(",")}}`;
  }
  throw new TypeError("Unsupported canonical JSON value");
}

/** Recursively render JSON with UTF-8/C-ordered object keys and compact syntax. */
export function canonicalStrategyJson(value: unknown): string {
  return canonicalJsonValue(value);
}

function normalizeMappingContractId(value: string): string {
  const normalized = normalizeBoundedText(value, 200);
  if (normalized === null || normalized !== value) {
    throw new TypeError("Invalid Strategy mapping contract ID");
  }
  return normalized;
}

/** Stable JSON hashed by both TypeScript and PostgreSQL Strategy writers. */
export function canonicalStrategyContentJson(
  content: StrategyContentV1,
  mappingContractId: string,
): string {
  const normalized = normalizeStrategyContentV1(content);
  if (!normalized.ok) throw new TypeError(normalized.error.code);
  return canonicalJsonValue({
    content: normalized.value,
    mappingContractId: normalizeMappingContractId(mappingContractId),
    schemaVersion: strategyContentSchemaVersion,
  });
}

/** Stable JSON for Strategy content carrying Filters V2. */
export function canonicalStrategyContentJsonV2(
  content: StrategyContentV2,
  mappingContractId: string,
): string {
  const normalized = normalizeStrategyContentV2(content);
  if (!normalized.ok) throw new TypeError(normalized.error.code);
  return canonicalJsonValue({
    content: normalized.value,
    mappingContractId: normalizeMappingContractId(mappingContractId),
    schemaVersion: strategyContentSchemaVersion,
  });
}

/** Stable JSON for the ordered leaf/item lineage manifest. */
export function canonicalStrategyGroundingJson(
  grounding: StrategyGroundingManifestV1,
): string {
  const entries = [...grounding.entries].sort((left, right) => {
    if (left.block !== right.block) return left.block === "filters" ? -1 : 1;
    return compareUtf8(left.itemKey, right.itemKey);
  });
  return canonicalJsonValue({ ...grounding, entries });
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function checksumStrategyContentV1(
  content: StrategyContentV1,
  mappingContractId: string,
): Promise<string> {
  return sha256Hex(canonicalStrategyContentJson(content, mappingContractId));
}

export async function checksumStrategyContentV2(
  content: StrategyContentV2,
  mappingContractId: string,
): Promise<string> {
  return sha256Hex(canonicalStrategyContentJsonV2(content, mappingContractId));
}

export async function checksumStrategyGroundingV1(
  grounding: StrategyGroundingManifestV1,
): Promise<string> {
  return sha256Hex(canonicalStrategyGroundingJson(grounding));
}

export function normalizeStrategyReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value
    .replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "")
    .normalize("NFC")
    .replace(/\p{White_Space}+/gu, " ");
  const length = codePointLength(normalized);
  return length >= 1 &&
    length <= strategyAgentMemberMessageMaximumCodePoints &&
    !disallowedTextPattern.test(normalized)
    ? normalized
    : null;
}

/** Canonicalize a Member chat message using the exact persisted reason rule. */
export function normalizeStrategyAgentMemberMessage(
  value: unknown,
): string | null {
  return normalizeStrategyReason(value);
}

const displayFieldLabels = Object.freeze({
  any_company_domain: "company domain in any employment",
  any_company_industry: "company industry in any employment",
  any_company_name: "company in any employment",
  any_title: "title in any employment",
  current_company_domain: "current company domain",
  current_company_headcount: "current company headcount",
  current_company_industry: "current company industry",
  current_company_name: "current company",
  current_company_type: "current company type",
  current_role_description: "current role description",
  current_role_is_primary: "current role is primary",
  current_role_tenure: "current role tenure",
  current_title: "current title",
  headline: "headline",
  past_company_domain: "past company domain",
  past_company_industry: "past company industry",
  past_company_name: "past company",
  past_title: "past title",
  person_city: "city",
  person_country: "country",
  person_location: "location",
  person_region: "region",
  profile_summary: "profile summary",
  skill: "skill",
} as const satisfies Record<StrategyFilterLeafV1["field"], string>);

function quoted(value: string): string {
  return JSON.stringify(value);
}

function renderLeaf(leaf: StrategyFilterLeafV1): string {
  const label = displayFieldLabels[leaf.field];
  switch (leaf.kind) {
    case "text":
      return `${label} ${
        leaf.polarity === "exclude"
          ? "excludes phrase"
          : leaf.match === "phrase"
            ? "includes phrase"
            : "includes all words"
      } ${quoted(leaf.value)}`;
    case "set":
      return `${label} ${leaf.polarity === "include" ? "is any of" : "is none of"} ${leaf.values.map(quoted).join(", ")}`;
    case "integer_bound":
      return `${label} ${leaf.comparison} ${leaf.value}`;
    case "tenure_months":
      return `${label} ${leaf.comparison} ${leaf.months} months`;
    case "radius": {
      const center =
        leaf.center.kind === "label"
          ? quoted(leaf.center.value)
          : `${leaf.center.latitude},${leaf.center.longitude}`;
      return `${label} is ${leaf.relation} ${leaf.radiusKm} km of ${center}`;
    }
    case "boolean":
      return label;
  }
}

function renderPredicate(group: StrategyEmploymentPredicateGroupV1): string {
  const joiner = group.kind === "all" ? " AND " : " OR ";
  return `(${group.children
    .map((child) =>
      child.kind === "all" || child.kind === "any"
        ? renderPredicate(child as StrategyEmploymentPredicateGroupV1)
        : renderLeaf(child as StrategyEmploymentFilterLeafV1),
    )
    .join(joiner)})`;
}

function renderDocumentGroup(group: StrategyBooleanGroupV1): string {
  const joiner = group.kind === "all" ? " AND " : " OR ";
  return `(${group.children
    .map((child) => {
      if (child.kind === "all" || child.kind === "any") {
        return renderDocumentGroup(child as StrategyBooleanGroupV1);
      }
      if (child.kind === "same_employment") {
        return `same ${child.scope} employment ${renderPredicate(child.predicate)}`;
      }
      return renderLeaf(child as StrategyFilterLeafV1);
    })
    .join(joiner)})`;
}

export function renderStrategyFiltersV1(filters: StrategyFiltersV1): string {
  const normalized = normalizeStrategyFiltersV1(filters);
  if (!normalized.ok) throw new TypeError(normalized.error.code);
  const lines = [`Targeting: ${renderDocumentGroup(normalized.value.root)}`];
  for (const clause of normalized.value.hardConstraints) {
    lines.push(
      `Hard constraint: ${
        clause.kind === "same_employment_hard"
          ? `same ${clause.scope} employment ${renderPredicate(clause.predicate)} [hard: ${clause.hardLeafIds.join(", ")}]`
          : renderLeaf(clause)
      }`,
    );
  }
  return lines.join("\n");
}

export function renderStrategyFiltersV2(filters: StrategyFiltersV2): string {
  const normalized = normalizeStrategyFiltersV2(filters);
  if (!normalized.ok) throw new TypeError(normalized.error.code);
  const root = normalized.value.root as unknown as StrategyBooleanGroupV1;
  const lines = [`Targeting: ${renderDocumentGroup(root)}`];
  for (const clause of normalized.value.hardConstraints) {
    lines.push(
      `Hard constraint: ${
        clause.kind === "same_employment_hard"
          ? `same ${clause.scope} employment ${renderPredicate(
              clause.predicate as unknown as StrategyEmploymentPredicateGroupV1,
            )} [hard: ${clause.hardLeafIds.join(", ")}]`
          : renderLeaf(clause)
      }`,
    );
  }
  return lines.join("\n");
}

export function renderStrategyCriteriaV1(criteria: StrategyCriteriaV1): string {
  return criteria.items
    .map((item) => {
      const effect =
        item.effect === "hard_exclude"
          ? `hard exclude: ${item.hardConstraintFilterIds.join(", ")}`
          : `${item.effect}: ${item.weightLabel}`;
      return `${item.ordinal + 1}. [${effect}] ${item.label} — ${item.description}`;
    })
    .join("\n");
}

export type StrategyBlockDiffV1 = Readonly<{
  afterCanonicalJson: string;
  beforeCanonicalJson: string;
  block: StrategyContentBlock;
}>;

export type StrategyContentComparison =
  | Readonly<{
      changedBlocks: readonly [];
      kind: "no_change";
      normalizedContent: StrategyContentV1;
    }>
  | Readonly<{
      changedBlocks: readonly StrategyContentBlock[];
      diffs: readonly StrategyBlockDiffV1[];
      kind: "changed";
      normalizedContent: StrategyContentV1;
    }>;

export type StrategyContentComparisonV2 =
  | Readonly<{
      changedBlocks: readonly [];
      kind: "no_change";
      normalizedContent: StrategyContentV2;
    }>
  | Readonly<{
      changedBlocks: readonly StrategyContentBlock[];
      diffs: readonly StrategyBlockDiffV1[];
      kind: "changed";
      normalizedContent: StrategyContentV2;
    }>;

export function compareStrategyContentV1(
  current: StrategyContentV1,
  proposed: unknown,
): StrategyValidationResult<StrategyContentComparison> {
  const normalizedCurrent = normalizeStrategyContentV1(current);
  const normalizedProposed = normalizeStrategyContentV1(proposed);
  if (!normalizedCurrent.ok) return normalizedCurrent;
  if (!normalizedProposed.ok) return normalizedProposed;
  const diffs: StrategyBlockDiffV1[] = [];
  for (const block of strategyContentBlocks) {
    const beforeCanonicalJson = canonicalJsonValue(
      normalizedCurrent.value[block],
    );
    const afterCanonicalJson = canonicalJsonValue(
      normalizedProposed.value[block],
    );
    if (beforeCanonicalJson !== afterCanonicalJson) {
      diffs.push(
        Object.freeze({ afterCanonicalJson, beforeCanonicalJson, block }),
      );
    }
  }
  if (diffs.length === 0) {
    return valid(
      Object.freeze({
        changedBlocks: Object.freeze([] as const),
        kind: "no_change" as const,
        normalizedContent: normalizedProposed.value,
      }),
    );
  }
  return valid(
    Object.freeze({
      changedBlocks: Object.freeze(diffs.map((diff) => diff.block)),
      diffs: Object.freeze(diffs),
      kind: "changed" as const,
      normalizedContent: normalizedProposed.value,
    }),
  );
}

export function compareStrategyContentV2(
  current: StrategyContentV2,
  proposed: unknown,
): StrategyValidationResult<StrategyContentComparisonV2> {
  const normalizedCurrent = normalizeStrategyContentV2(current);
  const normalizedProposed = normalizeStrategyContentV2(proposed);
  if (!normalizedCurrent.ok) return normalizedCurrent;
  if (!normalizedProposed.ok) return normalizedProposed;
  const diffs: StrategyBlockDiffV1[] = [];
  for (const block of strategyContentBlocks) {
    const beforeCanonicalJson = canonicalJsonValue(
      normalizedCurrent.value[block],
    );
    const afterCanonicalJson = canonicalJsonValue(
      normalizedProposed.value[block],
    );
    if (beforeCanonicalJson !== afterCanonicalJson) {
      diffs.push(
        Object.freeze({ afterCanonicalJson, beforeCanonicalJson, block }),
      );
    }
  }
  if (diffs.length === 0) {
    return valid(
      Object.freeze({
        changedBlocks: Object.freeze([] as const),
        kind: "no_change" as const,
        normalizedContent: normalizedProposed.value,
      }),
    );
  }
  return valid(
    Object.freeze({
      changedBlocks: Object.freeze(diffs.map((diff) => diff.block)),
      diffs: Object.freeze(diffs),
      kind: "changed" as const,
      normalizedContent: normalizedProposed.value,
    }),
  );
}

export type StrategyDirectEditEvaluation =
  | Readonly<{
      changedBlocks: readonly [];
      content: StrategyContentV1;
      edit: StrategyDirectEditV1;
      kind: "no_change";
      reason: string;
    }>
  | Readonly<{
      changedBlocks: readonly StrategyContentBlock[];
      content: StrategyContentV1;
      diffs: readonly StrategyBlockDiffV1[];
      edit: StrategyDirectEditV1;
      kind: "changed";
      reason: string;
    }>;

type SameEmploymentNode = StrategySameEmploymentGroupV1;

function criterionWithoutOrdinal(
  criterion: StrategyCriterionV1,
): Readonly<Omit<StrategyCriterionV1, "ordinal">> {
  return Object.freeze({
    description: criterion.description,
    effect: criterion.effect,
    hardConstraintFilterIds: criterion.hardConstraintFilterIds,
    id: criterion.id,
    label: criterion.label,
    magnitude: criterion.magnitude,
    weightLabel: criterion.weightLabel,
  });
}

function hardCriteriaProjection(
  criteria: StrategyCriteriaV1,
): readonly Readonly<Omit<StrategyCriterionV1, "ordinal">>[] {
  return Object.freeze(
    criteria.items
      .filter((item) => item.effect === "hard_exclude")
      .map(criterionWithoutOrdinal),
  );
}

function nonHardCriteriaAreStable(
  before: StrategyCriteriaV1,
  after: StrategyCriteriaV1,
): boolean {
  const project = (criteria: StrategyCriteriaV1) =>
    criteria.items
      .filter((item) => item.effect !== "hard_exclude")
      .map(criterionWithoutOrdinal);
  return (
    canonicalJsonValue(project(before)) === canonicalJsonValue(project(after))
  );
}

function hardCriterionLinks(criteria: StrategyCriteriaV1): readonly Readonly<{
  hardConstraintFilterIds: readonly FilterKey[];
  id: CriterionKey;
}>[] {
  return Object.freeze(
    criteria.items
      .filter((item) => item.effect === "hard_exclude")
      .map((item) =>
        Object.freeze({
          hardConstraintFilterIds: item.hardConstraintFilterIds,
          id: item.id,
        }),
      )
      .sort((left, right) => compareUtf8(left.id, right.id)),
  );
}

function collectSameEmploymentNodes(
  group: StrategyBooleanGroupV1,
): readonly SameEmploymentNode[] {
  const nodes: SameEmploymentNode[] = [];
  for (const child of group.children) {
    if (child.kind === "all" || child.kind === "any") {
      nodes.push(
        ...collectSameEmploymentNodes(child as StrategyBooleanGroupV1),
      );
    } else if (child.kind === "same_employment") {
      nodes.push(child);
    }
  }
  return Object.freeze(nodes);
}

function removeSameEmploymentNode(
  group: StrategyBooleanGroupV1,
  nodeId: string,
): Readonly<{
  count: number;
  root: StrategyBooleanGroupV1;
}> {
  let count = 0;
  const children: StrategyBooleanGroupV1["children"][number][] = [];
  for (const child of group.children) {
    if (child.kind === "same_employment" && child.id === nodeId) {
      count += 1;
      continue;
    }
    if (child.kind === "all" || child.kind === "any") {
      const nested = removeSameEmploymentNode(
        child as StrategyBooleanGroupV1,
        nodeId,
      );
      count += nested.count;
      children.push(nested.root);
      continue;
    }
    children.push(child);
  }
  return Object.freeze({
    count,
    root: Object.freeze({
      children: Object.freeze(children),
      id: group.id,
      kind: group.kind,
    }),
  });
}

function movedNodeMatchesHardConstraint(
  node: SameEmploymentNode,
  constraint: StrategyHardConstraintV1,
): constraint is StrategySameEmploymentHardConstraintV1 {
  return (
    constraint.kind === "same_employment_hard" &&
    constraint.id === node.id &&
    constraint.scope === node.scope &&
    canonicalJsonValue(constraint.predicate) ===
      canonicalJsonValue(node.predicate)
  );
}

function hardConstraintsWithout(
  filters: StrategyFiltersV1,
  id: string,
): readonly StrategyHardConstraintV1[] {
  return Object.freeze(
    filters.hardConstraints.filter((constraint) => constraint.id !== id),
  );
}

function isExactSameEmploymentMove(
  before: StrategyFiltersV1,
  after: StrategyFiltersV1,
): boolean {
  const forwardMatches = collectSameEmploymentNodes(before.root).filter(
    (node) => {
      const moved = after.hardConstraints.find((constraint) =>
        movedNodeMatchesHardConstraint(node, constraint),
      );
      if (moved === undefined) return false;
      const removed = removeSameEmploymentNode(before.root, node.id);
      return (
        removed.count === 1 &&
        canonicalJsonValue(removed.root) === canonicalJsonValue(after.root) &&
        canonicalJsonValue(hardConstraintsWithout(before, node.id)) ===
          canonicalJsonValue(hardConstraintsWithout(after, node.id))
      );
    },
  );
  const reverseMatches = collectSameEmploymentNodes(after.root).filter(
    (node) => {
      const moved = before.hardConstraints.find((constraint) =>
        movedNodeMatchesHardConstraint(node, constraint),
      );
      if (moved === undefined) return false;
      const removed = removeSameEmploymentNode(after.root, node.id);
      return (
        removed.count === 1 &&
        canonicalJsonValue(removed.root) === canonicalJsonValue(before.root) &&
        canonicalJsonValue(hardConstraintsWithout(before, node.id)) ===
          canonicalJsonValue(hardConstraintsWithout(after, node.id))
      );
    },
  );
  return forwardMatches.length + reverseMatches.length === 1;
}

function isBoundedHardExclusionBundle(
  before: StrategyContentV1,
  after: StrategyContentV1,
): boolean {
  if (
    canonicalJsonValue(before.filters.hardConstraints) ===
      canonicalJsonValue(after.filters.hardConstraints) ||
    canonicalJsonValue(hardCriteriaProjection(before.criteria)) ===
      canonicalJsonValue(hardCriteriaProjection(after.criteria)) ||
    !nonHardCriteriaAreStable(before.criteria, after.criteria)
  ) {
    return false;
  }
  if (
    canonicalJsonValue(before.filters.root) ===
    canonicalJsonValue(after.filters.root)
  ) {
    return true;
  }
  return isExactSameEmploymentMove(before.filters, after.filters);
}

function normalizedDirectEdit(
  changeKind: StrategyDirectEditV1["changeKind"],
  content: StrategyContentV1,
): StrategyDirectEditV1 {
  if (changeKind === "filters") {
    return Object.freeze({
      changeKind,
      filters: content.filters,
      schemaVersion: strategyDirectEditSchemaVersion,
    });
  }
  if (changeKind === "criteria") {
    return Object.freeze({
      changeKind,
      criteria: content.criteria,
      schemaVersion: strategyDirectEditSchemaVersion,
    });
  }
  return Object.freeze({
    changeKind,
    criteria: content.criteria,
    filters: content.filters,
    schemaVersion: strategyDirectEditSchemaVersion,
  });
}

/**
 * Reconstruct and validate a direct edit against the exact full base content.
 * The only two-block edit is the mechanically bounded hard-exclusion bundle.
 */
export function evaluateStrategyDirectEditV1(
  base: StrategyContentV1,
  edit: unknown,
  reasonInput: unknown,
): StrategyValidationResult<StrategyDirectEditEvaluation> {
  const normalizedBase = normalizeStrategyContentV1(base);
  if (!normalizedBase.ok) return normalizedBase;
  const reason = normalizeStrategyReason(reasonInput);
  if (reason === null) return invalid("strategy_reason_invalid", "reason");
  if (
    !isRecord(edit) ||
    typeof edit.changeKind !== "string" ||
    edit.schemaVersion !== strategyDirectEditSchemaVersion
  ) {
    return invalid("strategy_direct_edit_invalid", "edit");
  }

  let proposed: unknown;
  if (
    edit.changeKind === "filters" &&
    hasExactKeys(edit, ["changeKind", "filters", "schemaVersion"])
  ) {
    proposed = {
      criteria: normalizedBase.value.criteria,
      filters: edit.filters,
    };
  } else if (
    edit.changeKind === "criteria" &&
    hasExactKeys(edit, ["changeKind", "criteria", "schemaVersion"])
  ) {
    proposed = {
      criteria: edit.criteria,
      filters: normalizedBase.value.filters,
    };
  } else if (
    edit.changeKind === "hard_exclusion_bundle" &&
    hasExactKeys(edit, ["changeKind", "criteria", "filters", "schemaVersion"])
  ) {
    proposed = { criteria: edit.criteria, filters: edit.filters };
  } else {
    return invalid("strategy_direct_edit_invalid", "edit");
  }

  const comparison = compareStrategyContentV1(normalizedBase.value, proposed);
  if (!comparison.ok) return comparison;
  const changeKind = edit.changeKind as StrategyDirectEditV1["changeKind"];
  const normalizedEdit = normalizedDirectEdit(
    changeKind,
    comparison.value.normalizedContent,
  );
  if (comparison.value.kind === "no_change") {
    return valid(
      Object.freeze({
        changedBlocks: Object.freeze([] as const),
        content: comparison.value.normalizedContent,
        edit: normalizedEdit,
        kind: "no_change" as const,
        reason,
      }),
    );
  }

  const expectedBlocks: readonly StrategyContentBlock[] =
    changeKind === "hard_exclusion_bundle"
      ? strategyContentBlocks
      : Object.freeze([changeKind]);
  if (
    comparison.value.changedBlocks.length !== expectedBlocks.length ||
    comparison.value.changedBlocks.some(
      (block, index) => block !== expectedBlocks[index],
    ) ||
    (changeKind === "filters" &&
      canonicalJsonValue(normalizedBase.value.filters.hardConstraints) !==
        canonicalJsonValue(
          comparison.value.normalizedContent.filters.hardConstraints,
        )) ||
    (changeKind === "criteria" &&
      canonicalJsonValue(hardCriterionLinks(normalizedBase.value.criteria)) !==
        canonicalJsonValue(
          hardCriterionLinks(comparison.value.normalizedContent.criteria),
        )) ||
    (changeKind === "hard_exclusion_bundle" &&
      !isBoundedHardExclusionBundle(
        normalizedBase.value,
        comparison.value.normalizedContent,
      ))
  ) {
    return invalid("strategy_direct_edit_invalid", "edit.changeKind");
  }

  return valid(
    Object.freeze({
      changedBlocks: comparison.value.changedBlocks,
      content: comparison.value.normalizedContent,
      diffs: comparison.value.diffs,
      edit: normalizedEdit,
      kind: "changed" as const,
      reason,
    }),
  );
}

function strategyContentItems(
  content: StrategyContentV1 | StrategyContentV2,
): ReadonlyMap<string, unknown> {
  const items = new Map<string, unknown>();
  const filters = content.filters as StrategyFiltersV1;
  for (const leaf of collectLeavesFromDocument(filters.root)) {
    items.set(`filters\u0000${leaf.id}`, leaf);
  }
  for (const constraint of filters.hardConstraints) {
    if (constraint.kind === "same_employment_hard") {
      for (const leaf of collectLeavesFromPredicate(constraint.predicate)) {
        items.set(`filters\u0000${leaf.id}`, leaf);
      }
    } else {
      items.set(`filters\u0000${constraint.id}`, constraint);
    }
  }
  for (const criterion of content.criteria.items) {
    items.set(`criteria\u0000${criterion.id}`, criterion);
  }
  return items;
}

export async function checksumStrategyDirectEditReason(
  reasonInput: unknown,
): Promise<string> {
  const reason = normalizeStrategyReason(reasonInput);
  if (reason === null) throw new TypeError("strategy_reason_invalid");
  return sha256Hex(reason);
}

export async function checksumStrategyAgentMemberMessage(
  messageInput: unknown,
): Promise<string> {
  const message = normalizeStrategyAgentMemberMessage(messageInput);
  if (message === null) throw new TypeError("strategy_reason_invalid");
  return sha256Hex(message);
}

async function deriveStrategyHumanGroundingV1(
  input: Readonly<{
    baseContent: StrategyContentV1 | StrategyContentV2;
    baseGrounding: StrategyGroundingManifestV1;
    editedContent: StrategyContentV1 | StrategyContentV2;
    reason: unknown;
  }>,
  source: Readonly<{
    creationChannel: "agent_confirmed" | "direct_edit" | "expansion_confirmed";
    sourceKey: string;
    sourceKind: "human_reason" | "member_message";
  }>,
): Promise<StrategyValidationResult<StrategyGroundingManifestV1>> {
  const usesV2 = input.baseContent.filters.schemaVersion === 2;
  const base = usesV2
    ? normalizeStrategyContentV2(input.baseContent)
    : normalizeStrategyContentV1(input.baseContent);
  if (!base.ok) return base;
  const edited = usesV2
    ? normalizeStrategyContentV2(input.editedContent)
    : normalizeStrategyContentV1(input.editedContent);
  if (!edited.ok) return edited;
  const grounding = usesV2
    ? normalizeStrategyGroundingManifestV2(
        input.baseGrounding,
        base.value as StrategyContentV2,
      )
    : normalizeStrategyGroundingManifestV1(
        input.baseGrounding,
        base.value as StrategyContentV1,
      );
  if (!grounding.ok) return grounding;
  const reason = normalizeStrategyReason(input.reason);
  if (reason === null) return invalid("strategy_reason_invalid", "reason");
  const reasonChecksum = await sha256Hex(reason);
  const beforeItems = strategyContentItems(base.value);
  const afterItems = strategyContentItems(edited.value);
  const priorSources = new Map(
    grounding.value.entries.map((entry) => [
      `${entry.block}\u0000${entry.itemKey}`,
      entry.sources,
    ]),
  );
  const entries = strategyItemOrder(edited.value).map((item) => {
    const identity = `${item.block}\u0000${item.itemKey}`;
    const before = beforeItems.get(identity);
    const after = afterItems.get(identity);
    const sources =
      before !== undefined &&
      after !== undefined &&
      canonicalJsonValue(before) === canonicalJsonValue(after)
        ? priorSources.get(identity)
        : undefined;
    return Object.freeze({
      block: item.block,
      itemKey: item.itemKey,
      sources:
        sources ??
        Object.freeze([
          Object.freeze({
            contentChecksum: reasonChecksum,
            sourceKey: source.sourceKey,
            sourceKind: source.sourceKind,
          }),
        ]),
    });
  });
  const manifest = Object.freeze({
    entries: Object.freeze(entries),
    schemaVersion: strategyGroundingSchemaVersion,
  });
  return usesV2
    ? normalizeStrategyGroundingManifestV2(
        manifest,
        edited.value as StrategyContentV2,
        source.creationChannel,
      )
    : normalizeStrategyGroundingManifestV1(
        manifest,
        edited.value as StrategyContentV1,
        source.creationChannel,
      );
}

/** Copy byte-stable item lineage and attribute every changed/new item to reason. */
export async function deriveStrategyDirectEditGroundingV1(
  input: Readonly<{
    baseContent: StrategyContentV1;
    baseGrounding: StrategyGroundingManifestV1;
    editedContent: StrategyContentV1;
    reason: unknown;
  }>,
): Promise<StrategyValidationResult<StrategyGroundingManifestV1>> {
  return deriveStrategyHumanGroundingV1(input, {
    creationChannel: "direct_edit",
    sourceKey: strategyDirectEditReasonSourceKey,
    sourceKind: "human_reason",
  });
}

/** Attribute changed proposal items only to the exact originating Member message. */
export async function deriveStrategyAgentConfirmedGroundingV1(
  input: Readonly<{
    baseContent: StrategyContentV1;
    baseGrounding: StrategyGroundingManifestV1;
    editedContent: StrategyContentV1;
    memberMessage: unknown;
  }>,
): Promise<StrategyValidationResult<StrategyGroundingManifestV1>> {
  return deriveStrategyHumanGroundingV1(
    {
      baseContent: input.baseContent,
      baseGrounding: input.baseGrounding,
      editedContent: input.editedContent,
      reason: input.memberMessage,
    },
    {
      creationChannel: "agent_confirmed",
      sourceKey: strategyAgentMemberMessageSourceKey,
      sourceKind: "member_message",
    },
  );
}

/** Preserve unchanged lineage and attribute only accepted expansion changes. */
export async function deriveStrategyExpansionConfirmedGroundingV2(
  input: Readonly<{
    baseContent: StrategyContentV2;
    baseGrounding: StrategyGroundingManifestV1;
    editedContent: StrategyContentV2;
    reason: unknown;
  }>,
): Promise<StrategyValidationResult<StrategyGroundingManifestV1>> {
  return deriveStrategyHumanGroundingV1(input, {
    creationChannel: "expansion_confirmed",
    sourceKey: strategyExpansionReasonSourceKey,
    sourceKind: "human_reason",
  });
}

export type StrategyBlockProposalV1 = Readonly<{
  changedBlocks: readonly StrategyContentBlock[];
  criteria: StrategyCriteriaV1 | null;
  filters: StrategyFiltersV1 | null;
  schemaVersion: 1;
}>;

export type StrategyProposalEvaluation =
  | Readonly<{
      changedBlocks: readonly [];
      kind: "no_change";
      proposedContent: StrategyContentV1;
    }>
  | Readonly<{
      changedBlocks: readonly StrategyContentBlock[];
      diffs: readonly StrategyBlockDiffV1[];
      kind: "proposed_change";
      proposedContent: StrategyContentV1;
    }>;

export type StrategyBlockProposalV2 = Readonly<{
  changedBlocks: readonly StrategyContentBlock[];
  criteria: StrategyCriteriaV1 | null;
  filters: StrategyFiltersV2 | null;
  schemaVersion: 1;
}>;

export type StrategyProposalEvaluationV2 =
  | Readonly<{
      changedBlocks: readonly [];
      kind: "no_change";
      proposedContent: StrategyContentV2;
    }>
  | Readonly<{
      changedBlocks: readonly StrategyContentBlock[];
      diffs: readonly StrategyBlockDiffV1[];
      kind: "proposed_change";
      proposedContent: StrategyContentV2;
    }>;

/** Rebuild and compare a full after-state; a proposal never applies itself. */
export function evaluateStrategyProposalV1(
  base: StrategyContentV1,
  proposal: unknown,
): StrategyValidationResult<StrategyProposalEvaluation> {
  if (
    !isRecord(proposal) ||
    !hasExactKeys(proposal, [
      "schemaVersion",
      "changedBlocks",
      "filters",
      "criteria",
    ]) ||
    proposal.schemaVersion !== strategyProposalSchemaVersion ||
    !Array.isArray(proposal.changedBlocks) ||
    proposal.changedBlocks.length < 1 ||
    proposal.changedBlocks.length > 2 ||
    proposal.changedBlocks.some(
      (block) => typeof block !== "string" || !contentBlockSet.has(block),
    ) ||
    new Set(proposal.changedBlocks).size !== proposal.changedBlocks.length
  ) {
    return invalid("strategy_proposal_invalid", "proposal");
  }
  const submittedBlocks = proposal.changedBlocks as StrategyContentBlock[];
  const declared = strategyContentBlocks.filter((block) =>
    submittedBlocks.includes(block),
  );
  if (
    declared.some((block, index) => submittedBlocks[index] !== block) ||
    declared.includes("filters") !== (proposal.filters !== null) ||
    declared.includes("criteria") !== (proposal.criteria !== null)
  ) {
    return invalid("strategy_proposal_invalid", "proposal.changedBlocks");
  }
  const proposed = {
    criteria: declared.includes("criteria") ? proposal.criteria : base.criteria,
    filters: declared.includes("filters") ? proposal.filters : base.filters,
  };
  const comparison = compareStrategyContentV1(base, proposed);
  if (!comparison.ok) return comparison;
  if (comparison.value.kind === "no_change") {
    return valid(
      Object.freeze({
        changedBlocks: Object.freeze([] as const),
        kind: "no_change" as const,
        proposedContent: comparison.value.normalizedContent,
      }),
    );
  }
  if (
    comparison.value.changedBlocks.length !== declared.length ||
    comparison.value.changedBlocks.some(
      (block, index) => block !== declared[index],
    )
  ) {
    return invalid("strategy_proposal_invalid", "proposal.changedBlocks");
  }
  return valid(
    Object.freeze({
      changedBlocks: comparison.value.changedBlocks,
      diffs: comparison.value.diffs,
      kind: "proposed_change" as const,
      proposedContent: comparison.value.normalizedContent,
    }),
  );
}

/** V1 proposal envelope carrying a complete Filters V2 after-state. */
export function evaluateStrategyProposalV2(
  base: StrategyContentV2,
  proposal: unknown,
): StrategyValidationResult<StrategyProposalEvaluationV2> {
  if (
    !isRecord(proposal) ||
    !hasExactKeys(proposal, [
      "schemaVersion",
      "changedBlocks",
      "filters",
      "criteria",
    ]) ||
    proposal.schemaVersion !== strategyProposalSchemaVersion ||
    !Array.isArray(proposal.changedBlocks) ||
    proposal.changedBlocks.length < 1 ||
    proposal.changedBlocks.length > 2 ||
    proposal.changedBlocks.some(
      (block) => typeof block !== "string" || !contentBlockSet.has(block),
    ) ||
    new Set(proposal.changedBlocks).size !== proposal.changedBlocks.length
  ) {
    return invalid("strategy_proposal_invalid", "proposal");
  }
  const submittedBlocks = proposal.changedBlocks as StrategyContentBlock[];
  const declared = strategyContentBlocks.filter((block) =>
    submittedBlocks.includes(block),
  );
  if (
    declared.some((block, index) => submittedBlocks[index] !== block) ||
    declared.includes("filters") !== (proposal.filters !== null) ||
    declared.includes("criteria") !== (proposal.criteria !== null)
  ) {
    return invalid("strategy_proposal_invalid", "proposal.changedBlocks");
  }
  const proposed = {
    criteria: declared.includes("criteria") ? proposal.criteria : base.criteria,
    filters: declared.includes("filters") ? proposal.filters : base.filters,
  };
  const comparison = compareStrategyContentV2(base, proposed);
  if (!comparison.ok) return comparison;
  if (comparison.value.kind === "no_change") {
    return valid(
      Object.freeze({
        changedBlocks: Object.freeze([] as const),
        kind: "no_change" as const,
        proposedContent: comparison.value.normalizedContent,
      }),
    );
  }
  if (
    comparison.value.changedBlocks.length !== declared.length ||
    comparison.value.changedBlocks.some(
      (block, index) => block !== declared[index],
    )
  ) {
    return invalid("strategy_proposal_invalid", "proposal.changedBlocks");
  }
  return valid(
    Object.freeze({
      changedBlocks: comparison.value.changedBlocks,
      diffs: comparison.value.diffs,
      kind: "proposed_change" as const,
      proposedContent: comparison.value.normalizedContent,
    }),
  );
}

export const strategyReadinessFailureReasons = Object.freeze([
  "role_or_company_inactive",
  "role_brain_not_approved",
  "role_brain_schema_unsupported",
  "company_brain_missing",
  "company_brain_schema_unsupported",
  "company_brain_legacy_unverified",
  "strategy_missing",
  "strategy_schema_unsupported",
  "strategy_unapproved",
  "strategy_upstream_stale",
] as const);

export type StrategyReadinessFailureReason =
  (typeof strategyReadinessFailureReasons)[number];

export type StrategyVersionReadinessFacts = Readonly<{
  companyBrainVersionId: string | null;
  contentChecksum: string | null;
  creationChannel: StrategyCreationChannel | null;
  criteriaSchemaVersion: number | null;
  filtersSchemaVersion: number | null;
  groundingChecksum: string | null;
  mappingContractId: string | null;
  roleBrainVersionId: string | null;
  schemaVersion: number;
  versionId: string;
}>;

export type StrategyReadinessInput = Readonly<{
  approvedStrategyContentChecksum: string | null;
  companyActive: boolean;
  companyBrainHasLegacyUnverified: boolean;
  companyBrainSchemaVersion: number | null;
  currentCompanyBrainVersionId: string | null;
  currentRoleBrainVersionId: string | null;
  currentStrategyVersion: StrategyVersionReadinessFacts | null;
  expectedMappingContractId: string;
  latestApprovedRoleBrainVersionId: string | null;
  latestApprovedStrategyVersionId: string | null;
  roleStatus: RoleLifecycleStatus;
  roleBrainSchemaVersion: number | null;
}>;

export type StrategyReadinessProjection =
  | Readonly<{ state: "ready"; versionId: string }>
  | Readonly<{
      reason: StrategyReadinessFailureReason;
      state: "not_ready";
    }>;

function notReady(
  reason: StrategyReadinessFailureReason,
): StrategyReadinessProjection {
  return Object.freeze({ reason, state: "not_ready" as const });
}

/** Apply the exact A5 fail-closed predicate to trusted current-row facts. */
export function evaluateStrategyReadiness(
  input: StrategyReadinessInput,
): StrategyReadinessProjection {
  if (input.roleStatus !== "active" || !input.companyActive) {
    return notReady("role_or_company_inactive");
  }
  if (input.roleBrainSchemaVersion !== 1) {
    return notReady("role_brain_schema_unsupported");
  }
  if (
    input.currentRoleBrainVersionId === null ||
    input.latestApprovedRoleBrainVersionId !== input.currentRoleBrainVersionId
  ) {
    return notReady("role_brain_not_approved");
  }
  if (input.currentCompanyBrainVersionId === null) {
    return notReady("company_brain_missing");
  }
  if (input.companyBrainSchemaVersion !== 2) {
    return notReady("company_brain_schema_unsupported");
  }
  if (input.companyBrainHasLegacyUnverified) {
    return notReady("company_brain_legacy_unverified");
  }
  const version = input.currentStrategyVersion;
  if (version === null) return notReady("strategy_missing");
  if (
    version.schemaVersion !== strategyContentSchemaVersion ||
    version.filtersSchemaVersion !== strategyFiltersSchemaVersion ||
    version.criteriaSchemaVersion !== strategyCriteriaSchemaVersion ||
    version.mappingContractId !== input.expectedMappingContractId ||
    version.contentChecksum === null ||
    !checksumPattern.test(version.contentChecksum) ||
    version.groundingChecksum === null ||
    !checksumPattern.test(version.groundingChecksum) ||
    version.creationChannel === null
  ) {
    return notReady("strategy_schema_unsupported");
  }
  if (
    input.latestApprovedStrategyVersionId !== version.versionId ||
    input.approvedStrategyContentChecksum !== version.contentChecksum
  ) {
    return notReady("strategy_unapproved");
  }
  if (
    version.roleBrainVersionId !== input.currentRoleBrainVersionId ||
    version.companyBrainVersionId !== input.currentCompanyBrainVersionId
  ) {
    return notReady("strategy_upstream_stale");
  }
  return Object.freeze({
    state: "ready" as const,
    versionId: version.versionId,
  });
}

export const strategyWorkspaceStates = Object.freeze([
  "not_started",
  "queued",
  "processing",
  "retrying",
  "generated_unreviewed",
  "changed_unreviewed",
  "approved",
  "stale",
  "failed",
  "unavailable",
  "conflict",
] as const);

export type StrategyWorkspaceState = (typeof strategyWorkspaceStates)[number];

export type StrategyWorkspaceInput = Readonly<{
  availability: "available" | "unavailable";
  currentVersion: Readonly<{
    creationChannel: StrategyCreationChannel;
    supported: boolean;
    upstreamCurrent: boolean;
  }> | null;
  lastCommandConflict: boolean;
  latestGenerationJob: Readonly<{
    attemptNumber: number;
    executionAttemptCount: number;
    retryScheduled: boolean;
    status:
      | "cancelled"
      | "dead_lettered"
      | "failed"
      | "pending"
      | "processing"
      | "succeeded";
  }> | null;
  prerequisitesAvailable: boolean;
  readiness: StrategyReadinessProjection;
}>;

/** Derive the workspace label; no duplicate mutable Strategy status exists. */
export function deriveStrategyWorkspaceState(
  input: StrategyWorkspaceInput,
): StrategyWorkspaceState {
  if (input.lastCommandConflict) return "conflict";
  if (input.availability === "unavailable" || !input.prerequisitesAvailable) {
    return "unavailable";
  }
  const job = input.latestGenerationJob;
  if (job?.status === "pending" || job?.status === "processing") {
    if (
      job.attemptNumber > 1 ||
      job.executionAttemptCount > 1 ||
      job.retryScheduled
    ) {
      return "retrying";
    }
    return job.status === "pending" ? "queued" : "processing";
  }
  const version = input.currentVersion;
  if (version !== null) {
    if (!version.supported || !version.upstreamCurrent) return "stale";
    if (
      input.readiness.state === "not_ready" &&
      input.readiness.reason !== "strategy_unapproved"
    ) {
      return "stale";
    }
    if (input.readiness.state === "ready") return "approved";
    return version.creationChannel === "brain_generation"
      ? "generated_unreviewed"
      : "changed_unreviewed";
  }
  if (job?.status === "failed" || job?.status === "dead_lettered") {
    return "failed";
  }
  return "not_started";
}
