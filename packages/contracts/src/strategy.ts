import type {
  FilterKey,
  StrategyBooleanGroupV1,
  StrategyBooleanGroupV2,
  StrategyContentV1,
  StrategyContentV2,
  StrategyCriteriaV1,
  StrategyCriterionV1,
  StrategyDirectEditV1,
  StrategyDirectEditV2,
  StrategyEmploymentFieldV1,
  StrategyEmploymentFieldV2,
  StrategyEmploymentFilterLeafV1,
  StrategyEmploymentFilterLeafV2,
  StrategyEmploymentPredicateGroupV1,
  StrategyEmploymentPredicateGroupV2,
  StrategyFilterLeafV1,
  StrategyFilterLeafV2,
  StrategyFiltersV1,
  StrategyFiltersV2,
  StrategyGroundingEntryV1,
  StrategyGroundingManifestV1,
  StrategyGroundingSourceV1,
  StrategyHardConstraintV1,
  StrategyHardConstraintV2,
  StrategySameEmploymentGroupV1,
  StrategySameEmploymentGroupV2,
  StrategySameEmploymentHardConstraintV1,
  StrategySameEmploymentHardConstraintV2,
  StrategySetFieldV1,
  StrategyTextFieldV1,
} from "@provena/domain";
import {
  normalizeStrategyContentV2,
  normalizeStrategyContentV3,
  normalizeStrategyFiltersV2,
  normalizeStrategyFiltersV3,
  normalizeStrategyGroundingManifestV2,
  normalizeStrategyGroundingManifestV3,
  strategyBooleanFieldsV3,
  strategyCompanyCohortAcquisitionStatusesV3,
  strategyCompanyCohortEmploymentsV3,
  strategyCompanyCohortGrowthWindowsV3,
  strategyCompanyCohortIndustryMaximumCodePointsV3,
  strategyCompanyCohortIndustryMaximumCountV3,
  strategyCompanyCohortLeftWithinMonthsMaximumV3,
  strategyCompanyCohortLimitMaximumV3,
  strategyCompanyCohortNameMaximumCodePointsV3,
  strategyCompanyCohortNameMaximumCountV3,
  strategyEnumSetFieldsV3,
  strategyEnumSetMaximumValuesV3,
  strategyEnumSetVocabularyV3,
  strategyIntegerBoundFieldsV3,
  strategyRecencyFieldsV3,
  strategyRouteIntentMaximumCodePointsV3,
  strategyRouteMaximumCountV3,
  strategyRouteMinimumSharePercentV3,
  strategyRouteSortsV3,
  strategyRankedRouteQueryMaximumCodePointsV3,
  strategyTextFieldsV3,
  type StrategyBooleanGroupV3,
  type StrategyContentV3,
  type StrategyDirectEditV3,
  type StrategyEmploymentFilterLeafV3,
  type StrategyEmploymentPredicateGroupV3,
  type StrategyFilterLeafV3,
  type StrategyFiltersV3,
  type StrategyHardConstraintV3,
  type StrategySameEmploymentGroupV3,
  type StrategySameEmploymentHardConstraintV3,
} from "@provena/domain";
import { z } from "zod";

export type {
  StrategyBooleanGroupV3,
  StrategyContentV3,
  StrategyDirectEditV3,
  StrategyEmploymentFieldV3,
  StrategyEmploymentFilterLeafV3,
  StrategyEmploymentPredicateGroupV3,
  StrategyEmploymentScopeV3,
  StrategyEnumSetFieldV3,
  StrategyFilterLeafV3,
  StrategyFiltersV3,
  StrategyHardConstraintV3,
  StrategyCompanyCohortQueryV3,
  StrategyCompanyCohortRouteV3,
  StrategyRetrievalRouteV3,
  StrategyRouteSortV3,
  StrategyRouteV3,
  StrategySameEmploymentGroupV3,
  StrategySameEmploymentHardConstraintV3,
  StrategyTextFieldV3,
} from "@provena/domain";

export type {
  CriterionKey,
  FilterKey,
  StrategyBooleanGroupV1,
  StrategyBooleanGroupV2,
  StrategyContentBlock,
  StrategyContentV1,
  StrategyContentV2,
  StrategyCriteriaV1,
  StrategyCriterionV1,
  StrategyDirectEditV1,
  StrategyDirectEditV2,
  StrategyEmploymentFieldV1,
  StrategyEmploymentFieldV2,
  StrategyEmploymentFilterLeafV1,
  StrategyEmploymentFilterLeafV2,
  StrategyEmploymentPredicateGroupV1,
  StrategyEmploymentPredicateGroupV2,
  StrategyEmploymentScopeV1,
  StrategyEmploymentScopeV2,
  StrategyFilterLeafV1,
  StrategyFilterLeafV2,
  StrategyFiltersV1,
  StrategyFiltersV2,
  StrategyGroundingEntryV1,
  StrategyGroundingManifestV1,
  StrategyGroundingSourceV1,
  StrategyHardConstraintV1,
  StrategyHardConstraintV2,
  StrategySameEmploymentGroupV1,
  StrategySameEmploymentGroupV2,
  StrategySameEmploymentHardConstraintV1,
  StrategySameEmploymentHardConstraintV2,
  StrategySetFieldV1,
  StrategyTextFieldV1,
} from "@provena/domain";

export const strategyCrustdataMappingContractId =
  "crust-person-search-2025-11-01.strategy-filters-v1" as const;
export const strategyCrustdataMappingContractIdV2 =
  "crust-person-search-2025-11-01.strategy-filters-v2" as const;
export const strategyCrustdataMappingContractIdV3 =
  "crust-person-search-2025-11-01.strategy-filters-v3" as const;

export const strategyCrustdataContractPairSchema = z.discriminatedUnion(
  "filtersSchemaVersion",
  [
    z
      .object({
        filtersSchemaVersion: z.literal(1),
        mappingContractId: z.literal(strategyCrustdataMappingContractId),
      })
      .strict(),
    z
      .object({
        filtersSchemaVersion: z.literal(2),
        mappingContractId: z.literal(strategyCrustdataMappingContractIdV2),
      })
      .strict(),
    z
      .object({
        filtersSchemaVersion: z.literal(3),
        mappingContractId: z.literal(strategyCrustdataMappingContractIdV3),
      })
      .strict(),
  ],
);

export type StrategyCrustdataContractPair = z.output<
  typeof strategyCrustdataContractPairSchema
>;

export function parseStrategyCrustdataContractPair(
  input: unknown,
): StrategyCrustdataContractPair | null {
  const parsed = strategyCrustdataContractPairSchema.safeParse(input);
  return parsed.success ? Object.freeze(parsed.data) : null;
}

export const strategyTextFields = [
  "current_title",
  "past_title",
  "any_title",
  "headline",
  "profile_summary",
  "current_role_description",
  "skill",
] as const satisfies readonly StrategyTextFieldV1[];

export const strategySetFields = [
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
] as const satisfies readonly StrategySetFieldV1[];

export const strategyEmploymentFields = [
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
] as const satisfies readonly StrategyEmploymentFieldV1[];

export const strategyEmploymentFieldsV2 = [
  ...strategyEmploymentFields,
  "current_role_description",
] as const satisfies readonly StrategyEmploymentFieldV2[];

export const strategyWorkspaceStates = [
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
] as const;

export const strategyProposalStates = [
  "pending",
  "confirmed",
  "rejected",
  "stale",
  "no_change",
] as const;

export const strategyNotReadyReasons = [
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
] as const;

export const strategyChangedBlocks = ["filters", "criteria"] as const;

export const strategyDirectEditKinds = [
  "filters",
  "criteria",
  "hard_exclusion_bundle",
] as const;

export const strategyDirectEditSchemaVersion = 1 as const;

const keyPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const isoDateTimePattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u;
const domainPattern =
  /^(?=.{1,200}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const executableTextPattern =
  /(?:\(\.\)|\[\.\]|\(!\)|=>|=<|\||\b[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+\b)/u;

function codePointLength(value: string): number {
  return [...value].length;
}

function isCanonicalText(value: string, maximum: number): boolean {
  return (
    value.length > 0 &&
    value === value.trim().normalize("NFC") &&
    codePointLength(value) <= maximum &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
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

function isUniqueAndCanonicallySorted(values: readonly string[]): boolean {
  return values.every(
    (value, index) =>
      index === 0 || compareUtf8(values[index - 1] ?? "", value) < 0,
  );
}

export const filterKeySchema = z.string().regex(keyPattern);
export const criterionKeySchema = z.string().regex(keyPattern);

const canonicalTextSchema = (maximum: number) =>
  z.string().refine((value) => isCanonicalText(value, maximum), {
    message: `Text must be NFC, trim-stable, control-free, and at most ${maximum} code points.`,
  });

const strategyLiteralSchema = canonicalTextSchema(200).refine(
  (value) => !value.includes("|"),
  { message: "Strategy filter literals cannot use pipe syntax." },
);

const strategyReadableTextSchema = (maximum: number) =>
  canonicalTextSchema(maximum).refine(
    (value) => !executableTextPattern.test(value),
    { message: "Strategy prose cannot contain executable filter syntax." },
  );

export const strategyTextFieldSchema = z.enum(strategyTextFields);
export const strategySetFieldSchema = z.enum(strategySetFields);
export const strategyEmploymentFieldSchema = z.enum(strategyEmploymentFields);
export const strategyEmploymentFieldV2Schema = z.enum(
  strategyEmploymentFieldsV2,
);

const strategyTextFilterLeafSchema = z
  .object({
    field: strategyTextFieldSchema,
    id: filterKeySchema,
    kind: z.literal("text"),
    match: z.enum(["all_words", "phrase"]),
    polarity: z.enum(["include", "exclude"]),
    value: strategyLiteralSchema,
  })
  .strict()
  .superRefine((leaf, context) => {
    if (leaf.polarity === "exclude" && leaf.match !== "phrase") {
      context.addIssue({
        code: "custom",
        message: "Excluded text must use phrase matching.",
        path: ["match"],
      });
    }
  });

const strategySetFilterLeafSchema = z
  .object({
    field: strategySetFieldSchema,
    id: filterKeySchema,
    kind: z.literal("set"),
    polarity: z.enum(["include", "exclude"]),
    values: z.array(strategyLiteralSchema).min(1).max(25),
  })
  .strict()
  .superRefine((leaf, context) => {
    if (!isUniqueAndCanonicallySorted(leaf.values)) {
      context.addIssue({
        code: "custom",
        message: "Set values must be unique and sorted by UTF-8 bytes.",
        path: ["values"],
      });
    }

    if (leaf.field.endsWith("_company_domain")) {
      leaf.values.forEach((value, index) => {
        if (!domainPattern.test(value)) {
          context.addIssue({
            code: "custom",
            message: "Company domains must be lower-case bare domains.",
            path: ["values", index],
          });
        }
      });
    }
  });

const strategyIntegerBoundFilterLeafSchema = z
  .object({
    comparison: z.enum(["gt", "gte", "lt", "lte"]),
    field: z.literal("current_company_headcount"),
    id: filterKeySchema,
    kind: z.literal("integer_bound"),
    value: z.number().int().min(1).max(10_000_000),
  })
  .strict();

const strategyTenureFilterLeafSchema = z
  .object({
    comparison: z.enum(["gt", "gte", "lt", "lte"]),
    field: z.literal("current_role_tenure"),
    id: filterKeySchema,
    kind: z.literal("tenure_months"),
    months: z.number().int().min(0).max(600),
  })
  .strict();

function hasCanonicalCoordinatePrecision(value: number): boolean {
  return Number(value.toFixed(6)) === value;
}

export const strategyLatitudeSchema = z
  .number()
  .finite()
  .min(-90)
  .max(90)
  .refine(hasCanonicalCoordinatePrecision, {
    message: "Latitude may have at most six decimal places.",
  });

export const strategyLongitudeSchema = z
  .number()
  .finite()
  .min(-180)
  .max(180)
  .refine(hasCanonicalCoordinatePrecision, {
    message: "Longitude may have at most six decimal places.",
  });

const strategyRadiusCenterSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("label"),
      value: strategyLiteralSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("coordinates"),
      latitude: strategyLatitudeSchema,
      longitude: strategyLongitudeSchema,
    })
    .strict(),
]);

const strategyRadiusFilterLeafSchema = z
  .object({
    center: strategyRadiusCenterSchema,
    field: z.literal("person_location"),
    id: filterKeySchema,
    kind: z.literal("radius"),
    radiusKm: z.number().finite().min(1).max(500),
    relation: z.enum(["within", "outside"]),
  })
  .strict();

const strategyBooleanFilterLeafSchema = z
  .object({
    field: z.literal("current_role_is_primary"),
    id: filterKeySchema,
    kind: z.literal("boolean"),
    value: z.literal(true),
  })
  .strict();

export const strategyFilterLeafV1Schema: z.ZodType<StrategyFilterLeafV1> =
  z.union([
    strategyTextFilterLeafSchema,
    strategySetFilterLeafSchema,
    strategyIntegerBoundFilterLeafSchema,
    strategyTenureFilterLeafSchema,
    strategyRadiusFilterLeafSchema,
    strategyBooleanFilterLeafSchema,
  ]);

const employmentTitleFields = z.enum([
  "current_title",
  "past_title",
  "any_title",
]);
const employmentSetFields = z.enum([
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
]);

const strategyEmploymentTextLeafSchema =
  strategyTextFilterLeafSchema.safeExtend({
    field: employmentTitleFields,
  });
const strategyEmploymentSetLeafSchema = strategySetFilterLeafSchema.safeExtend({
  field: employmentSetFields,
});

export const strategyEmploymentFilterLeafV1Schema: z.ZodType<StrategyEmploymentFilterLeafV1> =
  z.union([
    strategyEmploymentTextLeafSchema,
    strategyEmploymentSetLeafSchema,
    strategyIntegerBoundFilterLeafSchema,
    strategyTenureFilterLeafSchema,
    strategyBooleanFilterLeafSchema,
  ]);

function createEmploymentPredicateGroupSchema(
  remainingDepth: number,
): z.ZodType<StrategyEmploymentPredicateGroupV1> {
  const childSchema: z.ZodType<
    StrategyEmploymentFilterLeafV1 | StrategyEmploymentPredicateGroupV1
  > =
    remainingDepth > 1
      ? z.union([
          createEmploymentPredicateGroupSchema(remainingDepth - 1),
          strategyEmploymentFilterLeafV1Schema,
        ])
      : strategyEmploymentFilterLeafV1Schema;
  return z
    .object({
      children: z.array(childSchema).min(1).max(20),
      id: filterKeySchema,
      kind: z.enum(["all", "any"]),
    })
    .strict();
}

export const strategyEmploymentPredicateGroupV1Schema =
  createEmploymentPredicateGroupSchema(4);

export const strategySameEmploymentGroupV1Schema: z.ZodType<StrategySameEmploymentGroupV1> =
  z
    .object({
      id: filterKeySchema,
      kind: z.literal("same_employment"),
      predicate: strategyEmploymentPredicateGroupV1Schema,
      scope: z.enum(["current", "past", "any"]),
    })
    .strict();

export const strategySameEmploymentHardConstraintV1Schema: z.ZodType<StrategySameEmploymentHardConstraintV1> =
  z
    .object({
      hardLeafIds: z
        .array(filterKeySchema)
        .min(1)
        .max(20)
        .refine(isUniqueAndCanonicallySorted, {
          message: "Hard leaf IDs must be unique and canonically sorted.",
        }),
      id: filterKeySchema,
      kind: z.literal("same_employment_hard"),
      predicate: strategyEmploymentPredicateGroupV1Schema,
      scope: z.enum(["current", "past", "any"]),
    })
    .strict();

function createBooleanGroupSchema(
  remainingDepth: number,
): z.ZodType<StrategyBooleanGroupV1> {
  const leafSchemas = [
    strategySameEmploymentGroupV1Schema,
    strategyFilterLeafV1Schema,
  ] as const;
  const childSchema: z.ZodType<
    | StrategyBooleanGroupV1
    | StrategySameEmploymentGroupV1
    | StrategyFilterLeafV1
  > =
    remainingDepth > 1
      ? z.union([createBooleanGroupSchema(remainingDepth - 1), ...leafSchemas])
      : z.union(leafSchemas);
  return z
    .object({
      children: z.array(childSchema).min(1).max(20),
      id: filterKeySchema,
      kind: z.enum(["all", "any"]),
    })
    .strict();
}

export const strategyBooleanGroupV1Schema = createBooleanGroupSchema(4);

export const strategyHardConstraintV1Schema: z.ZodType<StrategyHardConstraintV1> =
  z.union([
    strategyFilterLeafV1Schema,
    strategySameEmploymentHardConstraintV1Schema,
  ]);

type EmploymentScope = "current" | "past" | "any";

function employmentScope(field: StrategyEmploymentFieldV1): EmploymentScope {
  if (field.startsWith("past_")) return "past";
  if (field.startsWith("any_")) return "any";
  return "current";
}

function isEmploymentLeaf(
  leaf: StrategyFilterLeafV1,
): leaf is StrategyEmploymentFilterLeafV1 {
  return strategyEmploymentFields.includes(
    leaf.field as StrategyEmploymentFieldV1,
  );
}

function isNegativeLeaf(leaf: StrategyFilterLeafV1): boolean {
  if (leaf.kind === "text" || leaf.kind === "set") {
    return leaf.polarity === "exclude";
  }
  return leaf.kind === "radius" && leaf.relation === "outside";
}

function isEmploymentPredicateGroup(
  value: StrategyEmploymentFilterLeafV1 | StrategyEmploymentPredicateGroupV1,
): value is StrategyEmploymentPredicateGroupV1 {
  return "children" in value;
}

function isDocumentBooleanGroup(
  value:
    | StrategyBooleanGroupV1
    | StrategySameEmploymentGroupV1
    | StrategyFilterLeafV1,
): value is StrategyBooleanGroupV1 {
  return "children" in value;
}

function predicateLeaves(
  group: StrategyEmploymentPredicateGroupV1,
): readonly StrategyEmploymentFilterLeafV1[] {
  return group.children.flatMap((child) =>
    isEmploymentPredicateGroup(child) ? predicateLeaves(child) : [child],
  );
}

function predicateIdsWithOnlyAllAncestors(
  group: StrategyEmploymentPredicateGroupV1,
  hasOnlyAllAncestors = true,
): ReadonlySet<string> {
  const result = new Set<string>();
  const childPathIsAll = hasOnlyAllAncestors && group.kind === "all";
  for (const child of group.children) {
    if (isEmploymentPredicateGroup(child)) {
      for (const id of predicateIdsWithOnlyAllAncestors(
        child,
        childPathIsAll,
      )) {
        result.add(id);
      }
    } else if (childPathIsAll) {
      result.add(child.id);
    }
  }
  return result;
}

function validatePredicate(
  group: StrategyEmploymentPredicateGroupV1,
  scope: EmploymentScope,
  context: z.RefinementCtx,
  path: readonly (string | number)[],
  depth: number,
): void {
  if (depth > 4) {
    context.addIssue({
      code: "custom",
      message: "Employment predicate groups may be at most four levels deep.",
      path: [...path, "predicate"],
    });
  }
  const leaves = predicateLeaves(group);
  if (leaves.length > 20) {
    context.addIssue({
      code: "custom",
      message: "An employment predicate may contain at most 20 leaves.",
      path: [...path, "predicate"],
    });
  }
  leaves.forEach((leaf) => {
    if (employmentScope(leaf.field) !== scope) {
      context.addIssue({
        code: "custom",
        message: "Employment predicate fields must match their wrapper scope.",
        path: [...path, "predicate"],
      });
    }
    if (isNegativeLeaf(leaf)) {
      context.addIssue({
        code: "custom",
        message: "Same-employment predicates accept positive leaves only.",
        path: [...path, "predicate"],
      });
    }
  });
  group.children.forEach((child, index) => {
    if (isEmploymentPredicateGroup(child)) {
      validatePredicate(
        child,
        scope,
        context,
        [...path, "predicate", "children", index],
        depth + 1,
      );
    }
  });
}

function collectDocumentScopes(
  node:
    | StrategyBooleanGroupV1
    | StrategySameEmploymentGroupV1
    | StrategyFilterLeafV1,
): ReadonlySet<EmploymentScope> {
  const scopes = new Set<EmploymentScope>();
  if (node.kind === "same_employment") {
    scopes.add(node.scope);
  } else if (isDocumentBooleanGroup(node)) {
    for (const child of node.children) {
      for (const scope of collectDocumentScopes(child)) scopes.add(scope);
    }
  } else if (isEmploymentLeaf(node) && !isNegativeLeaf(node)) {
    scopes.add(employmentScope(node.field));
  }
  return scopes;
}

function validateDocumentGroup(
  group: StrategyBooleanGroupV1,
  context: z.RefinementCtx,
  depth = 1,
  path: readonly (string | number)[] = ["root"],
): void {
  if (depth > 4) {
    context.addIssue({
      code: "custom",
      message: "Document Boolean groups may be at most four levels deep.",
      path: [...path],
    });
  }

  if (group.kind === "all") {
    const seen = new Set<EmploymentScope>();
    group.children.forEach((child, index) => {
      for (const scope of collectDocumentScopes(child)) {
        if (seen.has(scope)) {
          context.addIssue({
            code: "custom",
            message:
              "An all group cannot split one employment scope across branches.",
            path: [...path, "children", index],
          });
        }
        seen.add(scope);
      }
    });
  }

  group.children.forEach((child, index) => {
    const childPath = [...path, "children", index];
    if (isDocumentBooleanGroup(child)) {
      validateDocumentGroup(child, context, depth + 1, childPath);
    } else if (child.kind === "same_employment") {
      const leaves = predicateLeaves(child.predicate);
      if (leaves.length < 2) {
        context.addIssue({
          code: "custom",
          message: "A same-employment group requires at least two leaves.",
          path: childPath,
        });
      }
      validatePredicate(
        child.predicate,
        child.scope,
        context,
        childPath,
        depth + 1,
      );
    } else if (isNegativeLeaf(child)) {
      context.addIssue({
        code: "custom",
        message: "Negative leaves belong in top-level hard constraints.",
        path: childPath,
      });
    }
  });
}

function collectAllIds(filters: StrategyFiltersV1): readonly string[] {
  const ids: string[] = [];
  const visitPredicate = (group: StrategyEmploymentPredicateGroupV1) => {
    ids.push(group.id);
    group.children.forEach((child) => {
      if (isEmploymentPredicateGroup(child)) visitPredicate(child);
      else ids.push(child.id);
    });
  };
  const visitDocument = (node: StrategyBooleanGroupV1) => {
    ids.push(node.id);
    node.children.forEach((child) => {
      if (isDocumentBooleanGroup(child)) visitDocument(child);
      else if (child.kind === "same_employment") {
        ids.push(child.id);
        visitPredicate(child.predicate);
      } else ids.push(child.id);
    });
  };
  visitDocument(filters.root);
  filters.hardConstraints.forEach((constraint) => {
    ids.push(constraint.id);
    if (constraint.kind === "same_employment_hard") {
      visitPredicate(constraint.predicate);
    }
  });
  return ids;
}

export function strategyFilterLeafIds(
  filters: StrategyFiltersV1,
): readonly FilterKey[] {
  const ids: FilterKey[] = [];
  const visitPredicate = (group: StrategyEmploymentPredicateGroupV1) => {
    group.children.forEach((child) => {
      if (isEmploymentPredicateGroup(child)) visitPredicate(child);
      else ids.push(child.id);
    });
  };
  const visitDocument = (group: StrategyBooleanGroupV1) => {
    group.children.forEach((child) => {
      if (isDocumentBooleanGroup(child)) visitDocument(child);
      else if (child.kind === "same_employment")
        visitPredicate(child.predicate);
      else ids.push(child.id);
    });
  };
  visitDocument(filters.root);
  filters.hardConstraints.forEach((constraint) => {
    if (constraint.kind === "same_employment_hard") {
      visitPredicate(constraint.predicate);
    } else ids.push(constraint.id);
  });
  return ids;
}

export function strategyLogicalHardLeafIds(
  filters: StrategyFiltersV1,
): readonly FilterKey[] {
  return filters.hardConstraints.flatMap((constraint) =>
    constraint.kind === "same_employment_hard"
      ? constraint.hardLeafIds
      : [constraint.id],
  );
}

const strategyFiltersV1BaseSchema = z
  .object({
    hardConstraints: z.array(strategyHardConstraintV1Schema).max(20),
    root: strategyBooleanGroupV1Schema,
    schemaVersion: z.literal(1),
  })
  .strict();

export const strategyFiltersV1Schema: z.ZodType<StrategyFiltersV1> =
  strategyFiltersV1BaseSchema.superRefine((filters, context) => {
    validateDocumentGroup(filters.root, context);

    const ids = collectAllIds(filters);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: "custom",
        message:
          "Every structural and leaf Filter key must be globally unique.",
        path: [],
      });
    }

    const leafIds = strategyFilterLeafIds(filters);
    if (leafIds.length < 1 || leafIds.length > 40) {
      context.addIssue({
        code: "custom",
        message: "A Strategy must contain between 1 and 40 Filter leaves.",
        path: [],
      });
    }

    const logicalHardIds = strategyLogicalHardLeafIds(filters);
    if (logicalHardIds.length > 20) {
      context.addIssue({
        code: "custom",
        message: "A Strategy may contain at most 20 logical hard leaves.",
        path: ["hardConstraints"],
      });
    }

    const rootScopes = collectDocumentScopes(filters.root);
    const hardScopes = new Set<EmploymentScope>();
    filters.hardConstraints.forEach((constraint, index) => {
      const path = ["hardConstraints", index] as const;
      if (constraint.kind !== "same_employment_hard") {
        if (isEmploymentLeaf(constraint) && !isNegativeLeaf(constraint)) {
          context.addIssue({
            code: "custom",
            message:
              "Positive employment hard constraints require a correlated group.",
            path: [...path],
          });
        }
        return;
      }

      validatePredicate(
        constraint.predicate,
        constraint.scope,
        context,
        path,
        2,
      );
      if (
        hardScopes.has(constraint.scope) ||
        rootScopes.has(constraint.scope)
      ) {
        context.addIssue({
          code: "custom",
          message:
            "A correlated hard scope cannot also occur in root or another hard clause.",
          path: [...path],
        });
      }
      hardScopes.add(constraint.scope);

      const leaves = predicateLeaves(constraint.predicate);
      const leafIdsInPredicate = new Set(leaves.map((leaf) => leaf.id));
      const unavoidableIds = predicateIdsWithOnlyAllAncestors(
        constraint.predicate,
      );
      constraint.hardLeafIds.forEach((id, hardIndex) => {
        if (!leafIdsInPredicate.has(id) || !unavoidableIds.has(id)) {
          context.addIssue({
            code: "custom",
            message:
              "A hard leaf ID must resolve to a predicate leaf with only all ancestors.",
            path: [...path, "hardLeafIds", hardIndex],
          });
        }
      });
    });
  });

export const strategyFilterLeafV2Schema: z.ZodType<StrategyFilterLeafV2> =
  strategyFilterLeafV1Schema;

const employmentTextFieldsV2 = z.enum([
  "current_title",
  "past_title",
  "any_title",
  "current_role_description",
]);
const strategyEmploymentTextLeafV2Schema =
  strategyTextFilterLeafSchema.safeExtend({ field: employmentTextFieldsV2 });

export const strategyEmploymentFilterLeafV2Schema: z.ZodType<StrategyEmploymentFilterLeafV2> =
  z.union([
    strategyEmploymentTextLeafV2Schema,
    strategyEmploymentSetLeafSchema,
    strategyIntegerBoundFilterLeafSchema,
    strategyTenureFilterLeafSchema,
    strategyBooleanFilterLeafSchema,
  ]);

function createEmploymentPredicateGroupV2Schema(
  remainingDepth: number,
): z.ZodType<StrategyEmploymentPredicateGroupV2> {
  const childSchema: z.ZodType<
    StrategyEmploymentFilterLeafV2 | StrategyEmploymentPredicateGroupV2
  > =
    remainingDepth > 1
      ? z.union([
          createEmploymentPredicateGroupV2Schema(remainingDepth - 1),
          strategyEmploymentFilterLeafV2Schema,
        ])
      : strategyEmploymentFilterLeafV2Schema;
  return z
    .object({
      children: z.array(childSchema).min(1).max(20),
      id: filterKeySchema,
      kind: z.enum(["all", "any"]),
    })
    .strict();
}

export const strategyEmploymentPredicateGroupV2Schema =
  createEmploymentPredicateGroupV2Schema(4);

export const strategySameEmploymentGroupV2Schema: z.ZodType<StrategySameEmploymentGroupV2> =
  z
    .object({
      id: filterKeySchema,
      kind: z.literal("same_employment"),
      predicate: strategyEmploymentPredicateGroupV2Schema,
      scope: z.enum(["current", "past", "any"]),
    })
    .strict();

export const strategySameEmploymentHardConstraintV2Schema: z.ZodType<StrategySameEmploymentHardConstraintV2> =
  z
    .object({
      hardLeafIds: z
        .array(filterKeySchema)
        .min(1)
        .max(20)
        .refine(isUniqueAndCanonicallySorted, {
          message: "Hard leaf IDs must be unique and canonically sorted.",
        }),
      id: filterKeySchema,
      kind: z.literal("same_employment_hard"),
      predicate: strategyEmploymentPredicateGroupV2Schema,
      scope: z.enum(["current", "past", "any"]),
    })
    .strict();

function createBooleanGroupV2Schema(
  remainingDepth: number,
): z.ZodType<StrategyBooleanGroupV2> {
  const leafSchemas = [
    strategySameEmploymentGroupV2Schema,
    strategyFilterLeafV2Schema,
  ] as const;
  const childSchema: z.ZodType<
    | StrategyBooleanGroupV2
    | StrategySameEmploymentGroupV2
    | StrategyFilterLeafV1
  > =
    remainingDepth > 1
      ? z.union([
          createBooleanGroupV2Schema(remainingDepth - 1),
          ...leafSchemas,
        ])
      : z.union(leafSchemas);
  return z
    .object({
      children: z.array(childSchema).min(1).max(20),
      id: filterKeySchema,
      kind: z.enum(["all", "any"]),
    })
    .strict();
}

export const strategyBooleanGroupV2Schema = createBooleanGroupV2Schema(4);

export const strategyHardConstraintV2Schema: z.ZodType<StrategyHardConstraintV2> =
  z.union([
    strategyFilterLeafV2Schema,
    strategySameEmploymentHardConstraintV2Schema,
  ]);

const strategyFiltersV2BaseSchema = z
  .object({
    hardConstraints: z.array(strategyHardConstraintV2Schema).max(20),
    root: strategyBooleanGroupV2Schema,
    schemaVersion: z.literal(2),
  })
  .strict();

export const strategyFiltersV2Schema: z.ZodType<StrategyFiltersV2> =
  strategyFiltersV2BaseSchema.superRefine((filters, context) => {
    const normalized = normalizeStrategyFiltersV2(filters);
    if (!normalized.ok) {
      context.addIssue({
        code: "custom",
        message: normalized.error.code,
        path: normalized.error.path
          .split(".")
          .slice(1)
          .map((part) => (/^\d+$/u.test(part) ? Number(part) : part)),
      });
    }
  });

export const strategyCriterionEffectSchema = z.enum([
  "positive",
  "penalty",
  "hard_exclude",
]);

export const strategyCriterionV1Schema: z.ZodType<StrategyCriterionV1> = z
  .object({
    description: strategyReadableTextSchema(500),
    effect: strategyCriterionEffectSchema,
    hardConstraintFilterIds: z.array(filterKeySchema).max(20),
    id: criterionKeySchema,
    label: strategyReadableTextSchema(120),
    magnitude: z.union([z.literal(1), z.literal(2), z.literal(3), z.null()]),
    ordinal: z.number().int().min(0).max(19),
    weightLabel: z.enum(["low", "medium", "high", "heavy"]).nullable(),
  })
  .strict()
  .superRefine((criterion, context) => {
    if (!isUniqueAndCanonicallySorted(criterion.hardConstraintFilterIds)) {
      context.addIssue({
        code: "custom",
        message: "Hard-constraint Filter IDs must be unique and sorted.",
        path: ["hardConstraintFilterIds"],
      });
    }

    if (criterion.effect === "hard_exclude") {
      if (
        criterion.magnitude !== null ||
        criterion.weightLabel !== null ||
        criterion.hardConstraintFilterIds.length === 0
      ) {
        context.addIssue({
          code: "custom",
          message:
            "Hard exclusions require Filter IDs and cannot carry score weight.",
        });
      }
      return;
    }

    if (
      criterion.magnitude === null ||
      criterion.hardConstraintFilterIds.length !== 0
    ) {
      context.addIssue({
        code: "custom",
        message:
          "Positive and penalty criteria require a magnitude and no hard Filter IDs.",
      });
      return;
    }

    const expected =
      criterion.magnitude === 1
        ? "low"
        : criterion.magnitude === 2
          ? "medium"
          : criterion.effect === "positive"
            ? "high"
            : "heavy";
    if (criterion.weightLabel !== expected) {
      context.addIssue({
        code: "custom",
        message: "Weight label must be the effect-sensitive derived label.",
        path: ["weightLabel"],
      });
    }
  });

export const strategyCriteriaV1Schema: z.ZodType<StrategyCriteriaV1> = z
  .object({
    items: z.array(strategyCriterionV1Schema).min(1).max(20),
    schemaVersion: z.literal(1),
  })
  .strict()
  .superRefine((criteria, context) => {
    if (
      new Set(criteria.items.map((item) => item.id)).size !==
      criteria.items.length
    ) {
      context.addIssue({
        code: "custom",
        message: "Criterion keys must be unique.",
        path: ["items"],
      });
    }
    criteria.items.forEach((item, index) => {
      if (item.ordinal !== index) {
        context.addIssue({
          code: "custom",
          message: "Criterion ordinals must be contiguous from zero.",
          path: ["items", index, "ordinal"],
        });
      }
    });
    if (!criteria.items.some((item) => item.effect === "positive")) {
      context.addIssue({
        code: "custom",
        message: "A Strategy requires at least one positive criterion.",
        path: ["items"],
      });
    }
  });

export const strategyContentV1Schema: z.ZodType<StrategyContentV1> = z
  .object({
    criteria: strategyCriteriaV1Schema,
    filters: strategyFiltersV1Schema,
  })
  .strict()
  .superRefine((content, context) => {
    const expected = [...strategyLogicalHardLeafIds(content.filters)].sort(
      compareUtf8,
    );
    const references = content.criteria.items
      .flatMap((item) => item.hardConstraintFilterIds)
      .sort(compareUtf8);
    if (
      expected.length !== references.length ||
      expected.some((id, index) => id !== references[index])
    ) {
      context.addIssue({
        code: "custom",
        message:
          "Hard-exclude Criteria must cover every logical hard Filter exactly once.",
        path: ["criteria", "items"],
      });
    }
  });

export const strategyContentV2Schema: z.ZodType<StrategyContentV2> = z
  .object({
    criteria: strategyCriteriaV1Schema,
    filters: strategyFiltersV2Schema,
  })
  .strict()
  .superRefine((content, context) => {
    const normalized = normalizeStrategyContentV2(content);
    if (!normalized.ok) {
      context.addIssue({
        code: "custom",
        message: normalized.error.code,
        path: normalized.error.path
          .split(".")
          .slice(1)
          .map((part) => (/^\d+$/u.test(part) ? Number(part) : part)),
      });
    }
  });

export const strategyContentBlockSchema = z.enum(strategyChangedBlocks);

export const strategyDirectEditV1Schema: z.ZodType<StrategyDirectEditV1> = z
  .discriminatedUnion("changeKind", [
    z
      .object({
        changeKind: z.literal("filters"),
        filters: strategyFiltersV1Schema,
        schemaVersion: z.literal(strategyDirectEditSchemaVersion),
      })
      .strict(),
    z
      .object({
        changeKind: z.literal("criteria"),
        criteria: strategyCriteriaV1Schema,
        schemaVersion: z.literal(strategyDirectEditSchemaVersion),
      })
      .strict(),
    z
      .object({
        changeKind: z.literal("hard_exclusion_bundle"),
        criteria: strategyCriteriaV1Schema,
        filters: strategyFiltersV1Schema,
        schemaVersion: z.literal(strategyDirectEditSchemaVersion),
      })
      .strict(),
  ])
  .superRefine((edit, context) => {
    if (
      edit.changeKind === "hard_exclusion_bundle" &&
      !strategyContentV1Schema.safeParse({
        criteria: edit.criteria,
        filters: edit.filters,
      }).success
    ) {
      context.addIssue({
        code: "custom",
        message:
          "A hard-exclusion bundle must satisfy all cross-block invariants.",
        path: ["criteria"],
      });
    }
  });

export const strategyDirectEditV2Schema: z.ZodType<StrategyDirectEditV2> = z
  .discriminatedUnion("changeKind", [
    z
      .object({
        changeKind: z.literal("filters"),
        filters: strategyFiltersV2Schema,
        schemaVersion: z.literal(strategyDirectEditSchemaVersion),
      })
      .strict(),
    z
      .object({
        changeKind: z.literal("criteria"),
        criteria: strategyCriteriaV1Schema,
        schemaVersion: z.literal(strategyDirectEditSchemaVersion),
      })
      .strict(),
    z
      .object({
        changeKind: z.literal("hard_exclusion_bundle"),
        criteria: strategyCriteriaV1Schema,
        filters: strategyFiltersV2Schema,
        schemaVersion: z.literal(strategyDirectEditSchemaVersion),
      })
      .strict(),
  ])
  .superRefine((edit, context) => {
    if (
      edit.changeKind === "hard_exclusion_bundle" &&
      !strategyContentV2Schema.safeParse({
        criteria: edit.criteria,
        filters: edit.filters,
      }).success
    ) {
      context.addIssue({
        code: "custom",
        message:
          "A hard-exclusion bundle must satisfy all cross-block invariants.",
        path: ["criteria"],
      });
    }
  });

export const strategyGroundingSourceV1Schema: z.ZodType<StrategyGroundingSourceV1> =
  z
    .object({
      contentChecksum: z.string().regex(sha256Pattern),
      sourceKey: canonicalTextSchema(200),
      sourceKind: z.enum([
        "role_brain_item",
        "company_brain_item",
        "human_reason",
        "member_message",
      ]),
    })
    .strict();

export const strategyGroundingEntryV1Schema: z.ZodType<StrategyGroundingEntryV1> =
  z
    .object({
      block: strategyContentBlockSchema,
      itemKey: z.union([filterKeySchema, criterionKeySchema]),
      sources: z
        .array(strategyGroundingSourceV1Schema)
        .min(1)
        .max(20)
        .refine(
          (sources) =>
            new Set(
              sources.map(
                (source) =>
                  `${source.sourceKind}\u0000${source.sourceKey}\u0000${source.contentChecksum}`,
              ),
            ).size === sources.length,
          { message: "Grounding sources must be unique within an entry." },
        ),
    })
    .strict();

function compareGroundingEntries(
  left: Pick<StrategyGroundingEntryV1, "block" | "itemKey">,
  right: Pick<StrategyGroundingEntryV1, "block" | "itemKey">,
): number {
  if (left.block !== right.block) return left.block === "filters" ? -1 : 1;
  return compareUtf8(left.itemKey, right.itemKey);
}

export const strategyGroundingManifestV1Schema: z.ZodType<StrategyGroundingManifestV1> =
  z
    .object({
      entries: z.array(strategyGroundingEntryV1Schema).min(1).max(60),
      schemaVersion: z.literal(1),
    })
    .strict()
    .superRefine((manifest, context) => {
      manifest.entries.forEach((entry, index) => {
        if (
          index > 0 &&
          compareGroundingEntries(
            manifest.entries[index - 1] ?? entry,
            entry,
          ) >= 0
        ) {
          context.addIssue({
            code: "custom",
            message:
              "Grounding entries must be unique and canonically ordered by block and item key.",
            path: ["entries", index],
          });
        }
      });
    });

function validateGroundingCompleteness(
  content: StrategyContentV1,
  grounding: StrategyGroundingManifestV1,
  context: z.RefinementCtx,
): void {
  const expected = [
    ...strategyFilterLeafIds(content.filters).map((itemKey) => ({
      block: "filters" as const,
      itemKey,
    })),
    ...content.criteria.items.map((item) => ({
      block: "criteria" as const,
      itemKey: item.id,
    })),
  ].sort(compareGroundingEntries);
  const actual = grounding.entries.map(({ block, itemKey }) => ({
    block,
    itemKey,
  }));
  if (
    expected.length !== actual.length ||
    expected.some(
      (entry, index) =>
        entry.block !== actual[index]?.block ||
        entry.itemKey !== actual[index]?.itemKey,
    )
  ) {
    context.addIssue({
      code: "custom",
      message:
        "Grounding must cover every Filter leaf and Criterion exactly once.",
      path: ["grounding", "entries"],
    });
  }
}

export const strategyGenerationOutputV1Schema = z
  .object({
    content: strategyContentV1Schema,
    grounding: strategyGroundingManifestV1Schema,
    schemaVersion: z.literal(1),
  })
  .strict()
  .superRefine((output, context) => {
    validateGroundingCompleteness(output.content, output.grounding, context);
    output.grounding.entries.forEach((entry, entryIndex) => {
      entry.sources.forEach((source, sourceIndex) => {
        if (
          source.sourceKind !== "role_brain_item" &&
          source.sourceKind !== "company_brain_item"
        ) {
          context.addIssue({
            code: "custom",
            message: "Generated Strategy content must use Brain sources only.",
            path: ["grounding", "entries", entryIndex, "sources", sourceIndex],
          });
        }
      });
    });
  });

export const strategyGenerationOutputV2Schema = z
  .object({
    content: strategyContentV2Schema,
    grounding: strategyGroundingManifestV1Schema,
    schemaVersion: z.literal(1),
  })
  .strict()
  .superRefine((output, context) => {
    const grounding = normalizeStrategyGroundingManifestV2(
      output.grounding,
      output.content,
      "brain_generation",
    );
    if (!grounding.ok) {
      context.addIssue({
        code: "custom",
        message: grounding.error.code,
        path: ["grounding"],
      });
    }
  });

export const strategyAgentSourceRefV1Schema = z.discriminatedUnion(
  "sourceKind",
  [
    z
      .object({
        claimKey: filterKeySchema,
        sourceKey: canonicalTextSchema(200),
        sourceKind: z.literal("role_brain_item"),
      })
      .strict(),
    z
      .object({
        claimKey: filterKeySchema,
        sourceKey: canonicalTextSchema(200),
        sourceKind: z.literal("company_brain_item"),
      })
      .strict(),
    z
      .object({
        block: strategyContentBlockSchema,
        claimKey: filterKeySchema,
        itemKey: z.union([filterKeySchema, criterionKeySchema]),
        sourceKind: z.literal("strategy_item"),
        versionNumber: z.number().int().min(1),
      })
      .strict(),
    z
      .object({
        claimKey: filterKeySchema,
        sequenceNumber: z.number().int().min(1),
        sourceKind: z.literal("member_message"),
      })
      .strict(),
  ],
);

export const proposedBlockChangeV1Schema = z
  .object({
    changedBlocks: z
      .array(strategyContentBlockSchema)
      .min(1)
      .max(2)
      .refine(
        (blocks) =>
          new Set(blocks).size === blocks.length &&
          (blocks.length === 1 ||
            (blocks[0] === "filters" && blocks[1] === "criteria")),
        { message: "Changed blocks must be unique and canonically ordered." },
      ),
    criteria: strategyCriteriaV1Schema.nullable(),
    filters: strategyFiltersV1Schema.nullable(),
    schemaVersion: z.literal(1),
    sources: z.array(strategyAgentSourceRefV1Schema).min(1).max(100),
  })
  .strict()
  .superRefine((proposal, context) => {
    const hasFilters = proposal.changedBlocks.includes("filters");
    const hasCriteria = proposal.changedBlocks.includes("criteria");
    if (hasFilters !== (proposal.filters !== null)) {
      context.addIssue({
        code: "custom",
        message: "Filters after-state must exist exactly when Filters changed.",
        path: ["filters"],
      });
    }
    if (hasCriteria !== (proposal.criteria !== null)) {
      context.addIssue({
        code: "custom",
        message:
          "Criteria after-state must exist exactly when Criteria changed.",
        path: ["criteria"],
      });
    }
    if (
      proposal.filters !== null &&
      proposal.criteria !== null &&
      !strategyContentV1Schema.safeParse({
        criteria: proposal.criteria,
        filters: proposal.filters,
      }).success
    ) {
      context.addIssue({
        code: "custom",
        message: "A two-block proposal must satisfy cross-block invariants.",
        path: ["criteria"],
      });
    }
  });

/** Agent proposal envelope V1 carrying a Filters V2 complete after-state. */
export const proposedBlockChangeV2Schema = z
  .object({
    changedBlocks: z
      .array(strategyContentBlockSchema)
      .min(1)
      .max(2)
      .refine(
        (blocks) =>
          new Set(blocks).size === blocks.length &&
          (blocks.length === 1 ||
            (blocks[0] === "filters" && blocks[1] === "criteria")),
        { message: "Changed blocks must be unique and canonically ordered." },
      ),
    criteria: strategyCriteriaV1Schema.nullable(),
    filters: strategyFiltersV2Schema.nullable(),
    schemaVersion: z.literal(1),
    sources: z.array(strategyAgentSourceRefV1Schema).min(1).max(100),
  })
  .strict()
  .superRefine((proposal, context) => {
    const hasFilters = proposal.changedBlocks.includes("filters");
    const hasCriteria = proposal.changedBlocks.includes("criteria");
    if (hasFilters !== (proposal.filters !== null)) {
      context.addIssue({
        code: "custom",
        message: "Filters after-state must exist exactly when Filters changed.",
        path: ["filters"],
      });
    }
    if (hasCriteria !== (proposal.criteria !== null)) {
      context.addIssue({
        code: "custom",
        message:
          "Criteria after-state must exist exactly when Criteria changed.",
        path: ["criteria"],
      });
    }
    if (
      proposal.filters !== null &&
      proposal.criteria !== null &&
      !strategyContentV2Schema.safeParse({
        criteria: proposal.criteria,
        filters: proposal.filters,
      }).success
    ) {
      context.addIssue({
        code: "custom",
        message: "A two-block proposal must satisfy cross-block invariants.",
        path: ["criteria"],
      });
    }
  });

export const strategyAgentRefusalTopics = [
  "rejection_diagnosis",
  "feedback_corpus_analysis",
  "pipeline_performance",
  "candidate_or_sourcing_execution",
  "outreach_or_messaging",
  "unrelated",
] as const;

const strategyAssistantMessageSchema = canonicalTextSchema(4_000);
const strategyAgentSourcesSchema = z
  .array(strategyAgentSourceRefV1Schema)
  .min(1)
  .max(100);

export const strategyAgentOutcomeV1Schema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("grounded_explanation"),
      message: strategyAssistantMessageSchema,
      proposal: z.null(),
      schemaVersion: z.literal(1),
      sources: strategyAgentSourcesSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("pushback_warning"),
      message: strategyAssistantMessageSchema,
      proposal: proposedBlockChangeV1Schema.nullable(),
      schemaVersion: z.literal(1),
      sources: strategyAgentSourcesSchema,
      warningCode: z.literal("brain_contradiction"),
    })
    .strict(),
  z
    .object({
      kind: z.literal("out_of_scope_refusal"),
      message: strategyAssistantMessageSchema,
      proposal: z.null(),
      schemaVersion: z.literal(1),
      sources: z.tuple([]),
      topic: z.enum(strategyAgentRefusalTopics),
    })
    .strict(),
  z
    .object({
      kind: z.literal("proposed_change"),
      message: strategyAssistantMessageSchema,
      proposal: proposedBlockChangeV1Schema,
      schemaVersion: z.literal(1),
      sources: strategyAgentSourcesSchema,
    })
    .strict(),
]);

/** Agent outcome envelope V1 carrying proposed Filters V2 after-states. */
export const strategyAgentOutcomeV2Schema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("grounded_explanation"),
      message: strategyAssistantMessageSchema,
      proposal: z.null(),
      schemaVersion: z.literal(1),
      sources: strategyAgentSourcesSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("pushback_warning"),
      message: strategyAssistantMessageSchema,
      proposal: proposedBlockChangeV2Schema.nullable(),
      schemaVersion: z.literal(1),
      sources: strategyAgentSourcesSchema,
      warningCode: z.literal("brain_contradiction"),
    })
    .strict(),
  z
    .object({
      kind: z.literal("out_of_scope_refusal"),
      message: strategyAssistantMessageSchema,
      proposal: z.null(),
      schemaVersion: z.literal(1),
      sources: z.tuple([]),
      topic: z.enum(strategyAgentRefusalTopics),
    })
    .strict(),
  z
    .object({
      kind: z.literal("proposed_change"),
      message: strategyAssistantMessageSchema,
      proposal: proposedBlockChangeV2Schema,
      schemaVersion: z.literal(1),
      sources: strategyAgentSourcesSchema,
    })
    .strict(),
]);

export const strategyWorkspaceStateSchema = z.enum(strategyWorkspaceStates);
export const strategyProposalStateSchema = z.enum(strategyProposalStates);
export const strategyNotReadyReasonSchema = z.enum(strategyNotReadyReasons);

const strategyUuidSchema = z.string().uuid();
const strategyChecksumSchema = z.string().regex(sha256Pattern);

export const strategyReadyDtoV1Schema = z
  .object({
    approvalId: strategyUuidSchema,
    approvedAt: z.string().regex(isoDateTimePattern),
    companyBrainVersionId: strategyUuidSchema,
    companyId: strategyUuidSchema,
    content: strategyContentV1Schema,
    contentChecksum: strategyChecksumSchema,
    criteriaSchemaVersion: z.literal(1),
    filtersSchemaVersion: z.literal(1),
    grounding: strategyGroundingManifestV1Schema,
    groundingChecksum: strategyChecksumSchema,
    mappingContractId: z.literal(strategyCrustdataMappingContractId),
    outcome: z.literal("ready"),
    roleBrainVersionId: strategyUuidSchema,
    roleId: strategyUuidSchema,
    strategyId: strategyUuidSchema,
    strategyRootLockVersion: z.number().int().min(0),
    strategyVersionId: strategyUuidSchema,
  })
  .strict()
  .superRefine((value, context) =>
    validateGroundingCompleteness(value.content, value.grounding, context),
  );

export const strategyReadyDtoV2Schema = z
  .object({
    approvalId: strategyUuidSchema,
    approvedAt: z.string().regex(isoDateTimePattern),
    companyBrainVersionId: strategyUuidSchema,
    companyId: strategyUuidSchema,
    content: strategyContentV2Schema,
    contentChecksum: strategyChecksumSchema,
    criteriaSchemaVersion: z.literal(1),
    filtersSchemaVersion: z.literal(2),
    grounding: strategyGroundingManifestV1Schema,
    groundingChecksum: strategyChecksumSchema,
    mappingContractId: z.literal(strategyCrustdataMappingContractIdV2),
    outcome: z.literal("ready"),
    roleBrainVersionId: strategyUuidSchema,
    roleId: strategyUuidSchema,
    strategyId: strategyUuidSchema,
    strategyRootLockVersion: z.number().int().min(0),
    strategyVersionId: strategyUuidSchema,
  })
  .strict()
  .superRefine((value, context) => {
    const grounding = normalizeStrategyGroundingManifestV2(
      value.grounding,
      value.content,
    );
    if (!grounding.ok) {
      context.addIssue({
        code: "custom",
        message: grounding.error.code,
        path: ["grounding", "entries"],
      });
    }
  });

function normalizedIssuePath(path: string): (string | number)[] {
  return path
    .split(".")
    .slice(1)
    .map((part) => (/^\d+$/u.test(part) ? Number(part) : part));
}

const strategyTextFilterLeafV3Schema = z
  .object({
    field: z.enum(strategyTextFieldsV3),
    id: filterKeySchema,
    kind: z.literal("text"),
    match: z.enum(["all_words", "phrase"]),
    polarity: z.enum(["include", "exclude"]),
    value: strategyLiteralSchema,
  })
  .strict()
  .superRefine((leaf, context) => {
    if (leaf.polarity === "exclude" && leaf.match !== "phrase") {
      context.addIssue({
        code: "custom",
        message: "Excluded text must use phrase matching.",
        path: ["match"],
      });
    }
    if (
      leaf.field === "education_field_of_study" &&
      (leaf.match !== "all_words" || leaf.polarity !== "include")
    ) {
      context.addIssue({
        code: "custom",
        message: "Field of study accepts included all-words text only.",
        path: ["match"],
      });
    }
  });

const strategyEnumSetFilterLeafV3Schema = z
  .object({
    field: z.enum(strategyEnumSetFieldsV3),
    id: filterKeySchema,
    kind: z.literal("enum_set"),
    values: z
      .array(strategyLiteralSchema)
      .min(1)
      .max(strategyEnumSetMaximumValuesV3),
  })
  .strict()
  .superRefine((leaf, context) => {
    const vocabulary = new Set(strategyEnumSetVocabularyV3(leaf.field));
    leaf.values.forEach((value, index) => {
      if (!vocabulary.has(value)) {
        context.addIssue({
          code: "custom",
          message: "Closed-vocabulary values must use a canonical label.",
          path: ["values", index],
        });
      }
    });
    if (!isUniqueAndCanonicallySorted(leaf.values)) {
      context.addIssue({
        code: "custom",
        message: "Set values must be unique and sorted by UTF-8 bytes.",
        path: ["values"],
      });
    }
  });

const strategyIntegerBoundFilterLeafV3Schema = z
  .object({
    comparison: z.enum(["gt", "gte", "lt", "lte"]),
    field: z.enum(strategyIntegerBoundFieldsV3),
    id: filterKeySchema,
    kind: z.literal("integer_bound"),
    value: z.number().int().min(0).max(10_000_000),
  })
  .strict()
  .superRefine((leaf, context) => {
    const years =
      leaf.field === "years_of_experience" ||
      leaf.field === "current_company_tenure_years";
    if (years ? leaf.value > 60 : leaf.value < 1) {
      context.addIssue({
        code: "custom",
        message: "The bound is outside the range its field accepts.",
        path: ["value"],
      });
    }
  });

const strategyRecencyFilterLeafV3Schema = z
  .object({
    field: z.enum(strategyRecencyFieldsV3),
    id: filterKeySchema,
    kind: z.literal("recency_months"),
    months: z.number().int().min(1).max(120),
  })
  .strict();

const strategyBooleanFilterLeafV3Schema = z
  .object({
    field: z.enum(strategyBooleanFieldsV3),
    id: filterKeySchema,
    kind: z.literal("boolean"),
    value: z.literal(true),
  })
  .strict();

export const strategyFilterLeafV3Schema: z.ZodType<StrategyFilterLeafV3> =
  z.union([
    strategyTextFilterLeafV3Schema,
    strategySetFilterLeafSchema,
    strategyEnumSetFilterLeafV3Schema,
    strategyIntegerBoundFilterLeafV3Schema,
    strategyTenureFilterLeafSchema,
    strategyRecencyFilterLeafV3Schema,
    strategyRadiusFilterLeafSchema,
    strategyBooleanFilterLeafV3Schema,
  ]);

const strategyEmploymentTextLeafV3Schema =
  strategyTextFilterLeafV3Schema.safeExtend({ field: employmentTextFieldsV2 });
const strategyEmploymentIntegerBoundLeafV3Schema =
  strategyIntegerBoundFilterLeafV3Schema.safeExtend({
    field: z.enum([
      "current_company_headcount",
      "past_company_headcount",
      "current_company_tenure_years",
    ]),
  });
const strategyEmploymentRecencyLeafV3Schema =
  strategyRecencyFilterLeafV3Schema.safeExtend({
    field: z.literal("past_role_ended_within"),
  });

export const strategyEmploymentFilterLeafV3Schema: z.ZodType<StrategyEmploymentFilterLeafV3> =
  z.union([
    strategyEmploymentTextLeafV3Schema,
    strategyEmploymentSetLeafSchema,
    strategyEnumSetFilterLeafV3Schema,
    strategyEmploymentIntegerBoundLeafV3Schema,
    strategyTenureFilterLeafSchema,
    strategyEmploymentRecencyLeafV3Schema,
    strategyBooleanFilterLeafSchema,
  ]);

function createEmploymentPredicateGroupV3Schema(
  remainingDepth: number,
): z.ZodType<StrategyEmploymentPredicateGroupV3> {
  const childSchema: z.ZodType<
    StrategyEmploymentFilterLeafV3 | StrategyEmploymentPredicateGroupV3
  > =
    remainingDepth > 1
      ? z.union([
          createEmploymentPredicateGroupV3Schema(remainingDepth - 1),
          strategyEmploymentFilterLeafV3Schema,
        ])
      : strategyEmploymentFilterLeafV3Schema;
  return z
    .object({
      children: z.array(childSchema).min(1).max(20),
      id: filterKeySchema,
      kind: z.enum(["all", "any"]),
    })
    .strict();
}

export const strategyEmploymentPredicateGroupV3Schema =
  createEmploymentPredicateGroupV3Schema(4);

export const strategySameEmploymentGroupV3Schema: z.ZodType<StrategySameEmploymentGroupV3> =
  z
    .object({
      id: filterKeySchema,
      kind: z.literal("same_employment"),
      predicate: strategyEmploymentPredicateGroupV3Schema,
      scope: z.enum(["current", "past", "any"]),
    })
    .strict();

export const strategySameEmploymentHardConstraintV3Schema: z.ZodType<StrategySameEmploymentHardConstraintV3> =
  z
    .object({
      hardLeafIds: z
        .array(filterKeySchema)
        .min(1)
        .max(20)
        .refine(isUniqueAndCanonicallySorted, {
          message: "Hard leaf IDs must be unique and canonically sorted.",
        }),
      id: filterKeySchema,
      kind: z.literal("same_employment_hard"),
      predicate: strategyEmploymentPredicateGroupV3Schema,
      scope: z.enum(["current", "past", "any"]),
    })
    .strict();

function createBooleanGroupV3Schema(
  remainingDepth: number,
): z.ZodType<StrategyBooleanGroupV3> {
  const leafSchemas = [
    strategySameEmploymentGroupV3Schema,
    strategyFilterLeafV3Schema,
  ] as const;
  const childSchema: z.ZodType<
    | StrategyBooleanGroupV3
    | StrategySameEmploymentGroupV3
    | StrategyFilterLeafV3
  > =
    remainingDepth > 1
      ? z.union([
          createBooleanGroupV3Schema(remainingDepth - 1),
          ...leafSchemas,
        ])
      : z.union(leafSchemas);
  return z
    .object({
      children: z.array(childSchema).min(1).max(20),
      id: filterKeySchema,
      kind: z.enum(["all", "any"]),
    })
    .strict();
}

export const strategyBooleanGroupV3Schema = createBooleanGroupV3Schema(4);

export const strategyHardConstraintV3Schema: z.ZodType<StrategyHardConstraintV3> =
  z.union([
    strategyFilterLeafV3Schema,
    strategySameEmploymentHardConstraintV3Schema,
  ]);

const strategyFilteredRouteV3Schema = z
  .object({
    childId: filterKeySchema,
    intent: canonicalTextSchema(strategyRouteIntentMaximumCodePointsV3),
    kind: z.literal("filtered"),
    share: z.number().int().min(strategyRouteMinimumSharePercentV3).max(100),
    sort: z.enum(strategyRouteSortsV3),
  })
  .strict();

/**
 * Structure only; the Filters normalizer owns canonical order, anchors and
 * bounds. No provider company identifier has a field here.
 */
export const strategyCompanyCohortQueryV3Schema = z
  .object({
    acquisitionStatus: z
      .enum(strategyCompanyCohortAcquisitionStatusesV3)
      .nullable(),
    companyDomains: z
      .array(z.string().min(1).max(253))
      .max(strategyCompanyCohortNameMaximumCountV3),
    companyLimit: z
      .number()
      .int()
      .min(1)
      .max(strategyCompanyCohortLimitMaximumV3),
    companyNames: z
      .array(canonicalTextSchema(strategyCompanyCohortNameMaximumCodePointsV3))
      .max(strategyCompanyCohortNameMaximumCountV3),
    headcountGrowth: z
      .object({
        comparison: z.enum(["gte", "lte"]),
        percent: z.number().int().min(-100).max(1000),
        window: z.enum(strategyCompanyCohortGrowthWindowsV3),
      })
      .strict()
      .nullable(),
    headcountTotal: z
      .object({
        maximum: z.number().int().min(1).max(10_000_000).nullable(),
        minimum: z.number().int().min(1).max(10_000_000).nullable(),
      })
      .strict()
      .nullable(),
    industries: z
      .array(
        canonicalTextSchema(strategyCompanyCohortIndustryMaximumCodePointsV3),
      )
      .max(strategyCompanyCohortIndustryMaximumCountV3),
    lastFundraiseBeforeMonths: z.number().int().min(1).max(240).nullable(),
  })
  .strict();

const strategyCompanyCohortRouteV3Schema = z
  .object({
    childId: filterKeySchema,
    companyQuery: strategyCompanyCohortQueryV3Schema,
    employment: z.enum(strategyCompanyCohortEmploymentsV3),
    intent: canonicalTextSchema(strategyRouteIntentMaximumCodePointsV3),
    kind: z.literal("company_cohort"),
    leftWithinMonths: z
      .number()
      .int()
      .min(1)
      .max(strategyCompanyCohortLeftWithinMonthsMaximumV3)
      .nullable(),
    share: z.number().int().min(strategyRouteMinimumSharePercentV3).max(100),
    sort: z.enum(strategyRouteSortsV3),
  })
  .strict();

/** The domain normalizer owns the query word, character and grounding rules. */
const strategyRankedRouteV3Schema = z
  .object({
    childId: filterKeySchema,
    intent: canonicalTextSchema(strategyRouteIntentMaximumCodePointsV3),
    kind: z.literal("ranked"),
    query: canonicalTextSchema(strategyRankedRouteQueryMaximumCodePointsV3),
    share: z.number().int().min(strategyRouteMinimumSharePercentV3).max(100),
  })
  .strict();

export const strategyRouteV3Schema = z.discriminatedUnion("kind", [
  strategyFilteredRouteV3Schema,
  strategyRankedRouteV3Schema,
  strategyCompanyCohortRouteV3Schema,
]);

export const strategyFiltersV3Schema: z.ZodType<StrategyFiltersV3> = z
  .object({
    hardConstraints: z.array(strategyHardConstraintV3Schema).max(20),
    root: strategyBooleanGroupV3Schema,
    routes: z
      .array(strategyRouteV3Schema)
      .min(1)
      .max(strategyRouteMaximumCountV3)
      .exactOptional(),
    schemaVersion: z.literal(3),
  })
  .strict()
  .superRefine((filters, context) => {
    const normalized = normalizeStrategyFiltersV3(filters);
    if (!normalized.ok) {
      context.addIssue({
        code: "custom",
        message: normalized.error.code,
        path: normalizedIssuePath(normalized.error.path),
      });
    }
  });

export const strategyContentV3Schema: z.ZodType<StrategyContentV3> = z
  .object({
    criteria: strategyCriteriaV1Schema,
    filters: strategyFiltersV3Schema,
  })
  .strict()
  .superRefine((content, context) => {
    const normalized = normalizeStrategyContentV3(content);
    if (!normalized.ok) {
      context.addIssue({
        code: "custom",
        message: normalized.error.code,
        path: normalizedIssuePath(normalized.error.path),
      });
    }
  });

export const strategyDirectEditV3Schema: z.ZodType<StrategyDirectEditV3> = z
  .discriminatedUnion("changeKind", [
    z
      .object({
        changeKind: z.literal("filters"),
        filters: strategyFiltersV3Schema,
        schemaVersion: z.literal(strategyDirectEditSchemaVersion),
      })
      .strict(),
    z
      .object({
        changeKind: z.literal("criteria"),
        criteria: strategyCriteriaV1Schema,
        schemaVersion: z.literal(strategyDirectEditSchemaVersion),
      })
      .strict(),
    z
      .object({
        changeKind: z.literal("hard_exclusion_bundle"),
        criteria: strategyCriteriaV1Schema,
        filters: strategyFiltersV3Schema,
        schemaVersion: z.literal(strategyDirectEditSchemaVersion),
      })
      .strict(),
  ])
  .superRefine((edit, context) => {
    if (
      edit.changeKind === "hard_exclusion_bundle" &&
      !strategyContentV3Schema.safeParse({
        criteria: edit.criteria,
        filters: edit.filters,
      }).success
    ) {
      context.addIssue({
        code: "custom",
        message:
          "A hard-exclusion bundle must satisfy all cross-block invariants.",
        path: ["criteria"],
      });
    }
  });

export const strategyGenerationOutputV3Schema = z
  .object({
    content: strategyContentV3Schema,
    grounding: strategyGroundingManifestV1Schema,
    schemaVersion: z.literal(1),
  })
  .strict()
  .superRefine((output, context) => {
    const grounding = normalizeStrategyGroundingManifestV3(
      output.grounding,
      output.content,
      "brain_generation",
    );
    if (!grounding.ok) {
      context.addIssue({
        code: "custom",
        message: grounding.error.code,
        path: ["grounding"],
      });
    }
  });

/** Agent proposal envelope V1 carrying a Filters V3 complete after-state. */
export const proposedBlockChangeV3Schema = z
  .object({
    changedBlocks: z
      .array(strategyContentBlockSchema)
      .min(1)
      .max(2)
      .refine(
        (blocks) =>
          new Set(blocks).size === blocks.length &&
          (blocks.length === 1 ||
            (blocks[0] === "filters" && blocks[1] === "criteria")),
        { message: "Changed blocks must be unique and canonically ordered." },
      ),
    criteria: strategyCriteriaV1Schema.nullable(),
    filters: strategyFiltersV3Schema.nullable(),
    schemaVersion: z.literal(1),
    sources: z.array(strategyAgentSourceRefV1Schema).min(1).max(100),
  })
  .strict()
  .superRefine((proposal, context) => {
    const hasFilters = proposal.changedBlocks.includes("filters");
    const hasCriteria = proposal.changedBlocks.includes("criteria");
    if (hasFilters !== (proposal.filters !== null)) {
      context.addIssue({
        code: "custom",
        message: "Filters after-state must exist exactly when Filters changed.",
        path: ["filters"],
      });
    }
    if (hasCriteria !== (proposal.criteria !== null)) {
      context.addIssue({
        code: "custom",
        message:
          "Criteria after-state must exist exactly when Criteria changed.",
        path: ["criteria"],
      });
    }
    if (
      proposal.filters !== null &&
      proposal.criteria !== null &&
      !strategyContentV3Schema.safeParse({
        criteria: proposal.criteria,
        filters: proposal.filters,
      }).success
    ) {
      context.addIssue({
        code: "custom",
        message: "A two-block proposal must satisfy cross-block invariants.",
        path: ["criteria"],
      });
    }
  });

/** Agent outcome envelope V1 carrying proposed Filters V3 after-states. */
export const strategyAgentOutcomeV3Schema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("grounded_explanation"),
      message: strategyAssistantMessageSchema,
      proposal: z.null(),
      schemaVersion: z.literal(1),
      sources: strategyAgentSourcesSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("pushback_warning"),
      message: strategyAssistantMessageSchema,
      proposal: proposedBlockChangeV3Schema.nullable(),
      schemaVersion: z.literal(1),
      sources: strategyAgentSourcesSchema,
      warningCode: z.literal("brain_contradiction"),
    })
    .strict(),
  z
    .object({
      kind: z.literal("out_of_scope_refusal"),
      message: strategyAssistantMessageSchema,
      proposal: z.null(),
      schemaVersion: z.literal(1),
      sources: z.tuple([]),
      topic: z.enum(strategyAgentRefusalTopics),
    })
    .strict(),
  z
    .object({
      kind: z.literal("proposed_change"),
      message: strategyAssistantMessageSchema,
      proposal: proposedBlockChangeV3Schema,
      schemaVersion: z.literal(1),
      sources: strategyAgentSourcesSchema,
    })
    .strict(),
]);

export const strategyReadyDtoV3Schema = z
  .object({
    approvalId: strategyUuidSchema,
    approvedAt: z.string().regex(isoDateTimePattern),
    companyBrainVersionId: strategyUuidSchema,
    companyId: strategyUuidSchema,
    content: strategyContentV3Schema,
    contentChecksum: strategyChecksumSchema,
    criteriaSchemaVersion: z.literal(1),
    filtersSchemaVersion: z.literal(3),
    grounding: strategyGroundingManifestV1Schema,
    groundingChecksum: strategyChecksumSchema,
    mappingContractId: z.literal(strategyCrustdataMappingContractIdV3),
    outcome: z.literal("ready"),
    roleBrainVersionId: strategyUuidSchema,
    roleId: strategyUuidSchema,
    strategyId: strategyUuidSchema,
    strategyRootLockVersion: z.number().int().min(0),
    strategyVersionId: strategyUuidSchema,
  })
  .strict()
  .superRefine((value, context) => {
    const grounding = normalizeStrategyGroundingManifestV3(
      value.grounding,
      value.content,
    );
    if (!grounding.ok) {
      context.addIssue({
        code: "custom",
        message: grounding.error.code,
        path: ["grounding", "entries"],
      });
    }
  });

export const strategyReadyDtoSchema = z.union([
  strategyReadyDtoV1Schema,
  strategyReadyDtoV2Schema,
  strategyReadyDtoV3Schema,
]);

export type StrategyGenerationOutputV3 = z.output<
  typeof strategyGenerationOutputV3Schema
>;
export type ProposedBlockChangeV3 = z.output<
  typeof proposedBlockChangeV3Schema
>;
export type StrategyAgentOutcomeV3 = z.output<
  typeof strategyAgentOutcomeV3Schema
>;

export const strategyReadinessDtoSchema = z.union([
  strategyReadyDtoSchema,
  z
    .object({
      outcome: strategyNotReadyReasonSchema,
    })
    .strict(),
]);

export type StrategyGenerationOutputV1 = z.output<
  typeof strategyGenerationOutputV1Schema
>;
export type StrategyGenerationOutputV2 = z.output<
  typeof strategyGenerationOutputV2Schema
>;
export type StrategyAgentSourceRefV1 = z.output<
  typeof strategyAgentSourceRefV1Schema
>;
export type GroundedSourceRef = StrategyAgentSourceRefV1;
export type ProposedBlockChangeV1 = z.output<
  typeof proposedBlockChangeV1Schema
>;
export type ProposedBlockChangeV2 = z.output<
  typeof proposedBlockChangeV2Schema
>;
export type StrategyAgentOutcomeV1 = z.output<
  typeof strategyAgentOutcomeV1Schema
>;
export type StrategyAgentOutcomeV2 = z.output<
  typeof strategyAgentOutcomeV2Schema
>;
export type StrategyWorkspaceState = z.output<
  typeof strategyWorkspaceStateSchema
>;
export type StrategyProposalState = z.output<
  typeof strategyProposalStateSchema
>;
export type StrategyNotReadyReason = z.output<
  typeof strategyNotReadyReasonSchema
>;
export type StrategyReadinessDto = z.output<typeof strategyReadinessDtoSchema>;
