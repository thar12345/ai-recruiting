import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  checksumStrategyCrustCapabilityContextV1,
  parseStrategyCrustCapabilityContextV1,
  projectStrategyCrustCapabilityContextV1,
  runStrategyGeneration,
  type CompleteStrategyGenerationCommand,
  type ExactStrategyGenerationInput,
  type StrategyGenerationStore,
  type StrategyGenerator,
} from "@provena/application";
import {
  strategyCrustdataMappingContractIdV2,
  strategyCrustdataMappingContractIdV3,
} from "@provena/contracts";
import {
  normalizeStrategyFiltersV2,
  normalizeStrategyFiltersV3,
  strategyBooleanFieldsV3,
  strategyEnumSetFieldsV3,
  strategyFiltersBoundLocation,
  strategyIntegerBoundFieldsV3,
  strategyRecencyFieldsV3,
} from "@provena/domain";

/**
 * Reviewed generation prompts under test. Pins are the immutable prompt-row
 * constants; a canary never sends bytes that do not reproduce them.
 */
export const strategyGenerationCanaryCases = Object.freeze([
  Object.freeze({
    caseId: "strategy-generation-v9-nyc-senior-ic",
    filtersSchemaVersion: 3,
    mappingContractId: strategyCrustdataMappingContractIdV3,
    model: "gpt-5.6-terra",
    promptId: "a4000000-0000-4000-8000-00000000000f",
    promptVersion: 9,
    role: "under_test",
    schemaHash:
      "31fba21a84af1d3b9ad27d299908ceeba62b4a804a3c253628b96f820ece223e",
    schemaKey: "v3",
    templateHash:
      "cb95d465ee5474c9222d6786c784d2528a274386e0e7f13e3251d4a4e4ca412c",
  }),
  Object.freeze({
    caseId: "strategy-generation-v8-nyc-senior-ic",
    filtersSchemaVersion: 2,
    mappingContractId: strategyCrustdataMappingContractIdV2,
    model: "gpt-5.6-terra",
    promptId: "a4000000-0000-4000-8000-00000000000d",
    promptVersion: 8,
    // v8 is merged and outside A5-20; it runs only as a non-gating reference.
    role: "reference_merged_out_of_scope",
    schemaHash:
      "6d50489d07f315ec39d1ca933dc4828ca8e454d2b89d8bfac12fc2f77dca3df2",
    schemaKey: "v2",
    templateHash:
      "5f4c7dd800529921a01b2558709985cbd99578305923294d9c9dfa9c56cddfab",
  }),
] as const);

export type StrategyGenerationCanaryCase =
  (typeof strategyGenerationCanaryCases)[number];

export type StrategyGenerationCanarySchemas = Readonly<{
  v2: unknown;
  v3: unknown;
}>;

const migrationsDirectory = new URL(
  "../../supabase/migrations/",
  import.meta.url,
);
const boundaryFile =
  "20260911120000_seed_strategy_retrieval_boundary_prompts.sql";
const filtersV3PromptFile =
  "20260911160100_seed_strategy_filters_v3_prompts.sql";

function migrationText(file: string): string {
  return readFileSync(new URL(file, migrationsDirectory), "utf8");
}

function migrationPiece(file: string, tag: string): string {
  const parts = migrationText(file).split(`$${tag}$`);
  if (parts.length !== 3) throw new Error("canary_template_source_invalid");
  return parts[1]!;
}

function replaceExactlyOnce(text: string, before: string, after: string) {
  const parts = text.split(before);
  if (parts.length !== 2) throw new Error("canary_template_source_invalid");
  return parts.join(after);
}

/** Rebuild the reviewed v8 bytes from their immutable predecessors. */
export function reviewedStrategyGenerationV8Template(): string {
  const v6 = migrationText(
    "20260907045029_improve_strategy_filter_coverage.sql",
  ).split("$strategy_prompt$")[1];
  if (v6 === undefined) throw new Error("canary_template_source_invalid");
  let template =
    v6
      .split(
        "Return one Strategy Generation Output V1 object in the supplied schema.",
      )
      .join(
        "Return one Strategy Generation Output V2 contract object in the supplied schema.",
      )
      .split("Use schemaVersion 1 throughout.")
      .join(
        "Use schemaVersion 1 for the generation envelope, Criteria and grounding, and schemaVersion 2 for Filters.",
      ) +
    migrationPiece(
      "20260908094853_seed_strategy_filters_v2_prompts.sql",
      "v7_amendment",
    );
  for (let index = 1; index <= 7; index += 1) {
    template = replaceExactlyOnce(
      template,
      migrationPiece(boundaryFile, `r${index}_old`),
      migrationPiece(boundaryFile, `r${index}_new`),
    );
  }
  return template + migrationPiece(boundaryFile, "v8_amendment");
}

/** Rebuild the reviewed v9 bytes from v8 and the Filters V3 amendment. */
export function reviewedStrategyGenerationV9Template(): string {
  let template = reviewedStrategyGenerationV8Template();
  for (let index = 1; index <= 3; index += 1) {
    template = replaceExactlyOnce(
      template,
      migrationPiece(filtersV3PromptFile, `g${index}_old`),
      migrationPiece(filtersV3PromptFile, `g${index}_new`),
    );
  }
  return template + migrationPiece(filtersV3PromptFile, "v9_amendment");
}

export function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function compareJsonbKeys(left: string, right: string): number {
  return (
    Buffer.byteLength(left) - Buffer.byteLength(right) ||
    Buffer.compare(Buffer.from(left), Buffer.from(right))
  );
}

/** PostgreSQL's jsonb::text rendering, which the Strategy schema hash covers. */
export function postgresJsonbText(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value))
    return `[${value.map(postgresJsonbText).join(", ")}]`;
  if (typeof value === "object") {
    const record = value as Readonly<Record<string, unknown>>;
    return `{${Object.keys(record)
      .sort(compareJsonbKeys)
      .map((key) => `${JSON.stringify(key)}: ${postgresJsonbText(record[key])}`)
      .join(", ")}}`;
  }
  return JSON.stringify(value);
}

export type StrategyGenerationCanaryPin = Readonly<{
  canaryCase: StrategyGenerationCanaryCase;
  outputSchema: unknown;
  schemaHashMatched: boolean;
  template: string | null;
  templateHashMatched: boolean;
}>;

export function verifyStrategyGenerationCanaryPins(
  schemas: StrategyGenerationCanarySchemas,
): readonly StrategyGenerationCanaryPin[] {
  return strategyGenerationCanaryCases.map((canaryCase) => {
    let template: string | null;
    try {
      template =
        canaryCase.schemaKey === "v3"
          ? reviewedStrategyGenerationV9Template()
          : reviewedStrategyGenerationV8Template();
    } catch {
      template = null;
    }
    const outputSchema = schemas[canaryCase.schemaKey];
    return Object.freeze({
      canaryCase,
      outputSchema,
      schemaHashMatched:
        typeof outputSchema === "object" &&
        outputSchema !== null &&
        sha256Text(postgresJsonbText(outputSchema)) === canaryCase.schemaHash,
      template,
      templateHashMatched:
        template !== null && sha256Text(template) === canaryCase.templateHash,
    });
  });
}

const ids = Object.freeze({
  company: "a5200000-0000-4000-8000-000000000101",
  companyBrain: "a5200000-0000-4000-8000-000000000102",
  companyBrainVersion: "a5200000-0000-4000-8000-000000000103",
  role: "a5200000-0000-4000-8000-000000000201",
  roleBrain: "a5200000-0000-4000-8000-000000000202",
  roleBrainVersion: "a5200000-0000-4000-8000-000000000203",
  strategy: "a5200000-0000-4000-8000-000000000301",
});

// Synthetic Brain facts only; no real Company, Role or person is described.
const roleFacts = Object.freeze([
  [
    "must_have",
    "Hands-on individual contributor software engineer who writes and ships production backend code every week.",
  ],
  [
    "must_have",
    "Five or more years building backend services or distributed systems in production.",
  ],
  [
    "seniority",
    "Senior individual contributor scope: owns services end to end and does not manage people.",
  ],
  [
    "location_rule",
    "Must live in the New York City metro area and work hybrid from the Manhattan office three days a week; relocation is not supported.",
  ],
  [
    "target_background",
    "Backend or distributed-systems engineering at software, fintech or infrastructure companies.",
  ],
  ["nice_to_have", "Payments or high-throughput API experience is a plus."],
  [
    "anti_pattern",
    "Founders and co-founders are not a fit for this individual contributor role.",
  ],
  [
    "anti_pattern",
    "CTOs, VPs, directors and other engineering executives are not a fit.",
  ],
  [
    "anti_pattern",
    "People managers, including engineering managers whose current role is management, are not a fit.",
  ],
] as const);

const coveredRoleSections: ReadonlySet<string> = new Set(
  roleFacts.map(([section]) => section),
);

function roleBrainItems() {
  const ordinals = new Map<string, number>();
  return Object.freeze(
    roleFacts.map(([section, text], index) => {
      const ordinal = ordinals.get(section) ?? 0;
      ordinals.set(section, ordinal + 1);
      return Object.freeze({
        contentChecksum: sha256Text(text),
        coordinates:
          section === "location_rule"
            ? Object.freeze({ latitude: 40.7128, longitude: -74.006 })
            : null,
        ordinal,
        section,
        sourceKey: `role_source_${String(index + 1).padStart(3, "0")}`,
        text,
      });
    }),
  );
}

function coverage(section: string) {
  return coveredRoleSections.has(section)
    ? ("covered" as const)
    : ("not_covered" as const);
}

/** Build the exact worker input the production generator receives. */
export async function buildStrategyGenerationCanaryInput(
  pin: StrategyGenerationCanaryPin,
  now: number,
): Promise<ExactStrategyGenerationInput> {
  if (pin.template === null) throw new Error("canary_template_source_invalid");
  const capturedAt = new Date(now).toISOString();
  const projected = projectStrategyCrustCapabilityContextV1({
    capturedAt,
    observation: null,
  });
  if (projected === null) throw new Error("canary_capability_context_invalid");
  const capabilityContext =
    pin.canaryCase.filtersSchemaVersion === 3
      ? projected
      : parseStrategyCrustCapabilityContextV1({
          ...projected,
          target: {
            apiVersion: projected.target.apiVersion,
            compilerContractId: "strategy-crustdata-compiler-v2",
            filtersSchemaVersion: 2,
            mappingContractId: strategyCrustdataMappingContractIdV2,
            preflightPolicyVersion: projected.target.preflightPolicyVersion,
          },
        });
  if (capabilityContext === null)
    throw new Error("canary_capability_context_invalid");
  const capabilityContextChecksum =
    await checksumStrategyCrustCapabilityContextV1(capabilityContext);
  const base = {
    asOfDate: capturedAt.slice(0, 10),
    capabilityContext,
    capabilityContextChecksum,
    company: Object.freeze({
      id: ids.company,
      name: "A5-20 Synthetic Payments Infrastructure Company",
    }),
    companyBrain: Object.freeze({
      coverage: Object.freeze({
        competitor: "unknown" as const,
        selling_point: "unknown" as const,
        stage_and_funding: "unknown" as const,
        talent_source: "unknown" as const,
        what_they_do: "supported" as const,
      }),
      id: ids.companyBrain,
      items: Object.freeze([
        Object.freeze({
          contentChecksum: sha256Text(
            "Builds payment infrastructure APIs for software companies.",
          ),
          coordinates: null,
          ordinal: 0,
          section: "what_they_do" as const,
          sourceKey: "company_source_001",
          text: "Builds payment infrastructure APIs for software companies.",
        }),
      ]),
      versionId: ids.companyBrainVersion,
      versionNumber: 1,
    }),
    prompt: Object.freeze({
      id: pin.canaryCase.promptId,
      model: pin.canaryCase.model,
      outputSchema: pin.outputSchema,
      schemaHash: pin.canaryCase.schemaHash,
      schemaVersion: 1 as const,
      template: pin.template,
    }),
    role: Object.freeze({
      id: ids.role,
      title: "Senior Software Engineer (NYC)",
    }),
    roleBrain: Object.freeze({
      coverage: Object.freeze({
        anti_pattern: coverage("anti_pattern"),
        location_rule: coverage("location_rule"),
        must_have: coverage("must_have"),
        nice_to_have: coverage("nice_to_have"),
        salary_band: coverage("salary_band"),
        selling_point: coverage("selling_point"),
        seniority: coverage("seniority"),
        target_background: coverage("target_background"),
        target_company: coverage("target_company"),
      }),
      id: ids.roleBrain,
      items: roleBrainItems(),
      versionId: ids.roleBrainVersion,
      versionNumber: 1,
    }),
    schemaVersion: 1 as const,
  };
  return pin.canaryCase.filtersSchemaVersion === 3
    ? Object.freeze({
        ...base,
        strategy: Object.freeze({
          id: ids.strategy,
          mappingContractId: strategyCrustdataMappingContractIdV3,
        }),
      })
    : Object.freeze({
        ...base,
        strategy: Object.freeze({
          id: ids.strategy,
          mappingContractId: strategyCrustdataMappingContractIdV2,
        }),
      });
}

type JsonRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectLeaves(node: unknown, leaves: JsonRecord[] = []): JsonRecord[] {
  if (!isRecord(node)) return leaves;
  if (node.kind === "all" || node.kind === "any") {
    for (const child of Array.isArray(node.children) ? node.children : [])
      collectLeaves(child, leaves);
    return leaves;
  }
  if (node.kind === "same_employment" || node.kind === "same_employment_hard")
    return collectLeaves(node.predicate, leaves);
  leaves.push(node);
  return leaves;
}

const v3OnlyLeafFields: ReadonlySet<string> = new Set<string>([
  ...strategyEnumSetFieldsV3,
  ...strategyIntegerBoundFieldsV3.filter(
    (field) => field !== "current_company_headcount",
  ),
  ...strategyRecencyFieldsV3,
  ...strategyBooleanFieldsV3.filter(
    (field) => field !== "current_role_is_primary",
  ),
  "education_field_of_study",
]);

function excludedLiterals(leaf: JsonRecord): readonly string[] {
  if (
    (leaf.field !== "current_title" && leaf.field !== "headline") ||
    leaf.polarity !== "exclude"
  )
    return [];
  if (typeof leaf.value === "string") return [leaf.value];
  return Array.isArray(leaf.values)
    ? leaf.values.filter((value): value is string => typeof value === "string")
    : [];
}

export type StrategyGenerationCanaryFilterAnalysis = Readonly<{
  exclusions: Readonly<{
    executive: boolean;
    founder: boolean;
    management: boolean;
  }>;
  failingChecks: readonly string[];
  filtersSchemaVersion: number | null;
  hardConstraintCount: number;
  leafFieldInventory: readonly string[];
  locationBounded: boolean;
  routeCount: number;
  routesWithCurrentTitleAnchor: number;
  v3LeafFieldsUsed: readonly string[];
}>;

/** Closed-token semantic review; no literal value leaves this function. */
export function analyzeStrategyGenerationCanaryFilters(
  expectedFiltersSchemaVersion: 2 | 3,
  filters: unknown,
): StrategyGenerationCanaryFilterAnalysis {
  if (
    !isRecord(filters) ||
    !isRecord(filters.root) ||
    !Array.isArray(filters.hardConstraints)
  )
    return Object.freeze({
      exclusions: Object.freeze({
        executive: false,
        founder: false,
        management: false,
      }),
      failingChecks: Object.freeze(["filters_shape_invalid"]),
      filtersSchemaVersion: null,
      hardConstraintCount: 0,
      leafFieldInventory: Object.freeze([]),
      locationBounded: false,
      routeCount: 0,
      routesWithCurrentTitleAnchor: 0,
      v3LeafFieldsUsed: Object.freeze([]),
    });
  const root = filters.root;
  const routes =
    root.kind === "any" && Array.isArray(root.children)
      ? root.children
      : [root];
  const routesWithCurrentTitleAnchor = routes.filter((route) =>
    collectLeaves(route).some(
      (leaf) => leaf.field === "current_title" && leaf.polarity === "include",
    ),
  ).length;
  const hardLeaves = filters.hardConstraints.flatMap((constraint) =>
    collectLeaves(constraint),
  );
  const excluded = hardLeaves.flatMap(excludedLiterals);
  const exclusions = Object.freeze({
    executive: excluded.some((value) =>
      /\b(?:ceo|cto|cxo|chief|vp|vice president|president|director|head of|executive)\b/iu.test(
        value,
      ),
    ),
    founder: excluded.some((value) => /found/iu.test(value)),
    management: excluded.some((value) => /manag/iu.test(value)),
  });
  const leafFieldInventory = [
    ...new Set(
      [...collectLeaves(root), ...hardLeaves].flatMap((leaf) =>
        typeof leaf.field === "string" ? [leaf.field] : [],
      ),
    ),
  ].sort();
  const v3LeafFieldsUsed = leafFieldInventory.filter((field) =>
    v3OnlyLeafFields.has(field),
  );
  const locationBounded = strategyFiltersBoundLocation(
    filters as unknown as Parameters<typeof strategyFiltersBoundLocation>[0],
  );
  const filtersSchemaVersion =
    typeof filters.schemaVersion === "number" ? filters.schemaVersion : null;
  const failingChecks = [
    ...(filtersSchemaVersion === expectedFiltersSchemaVersion
      ? []
      : ["filters_schema_version_mismatch"]),
    ...(locationBounded ? [] : ["location_boundary_missing"]),
    ...(routes.length > 0 && routesWithCurrentTitleAnchor === routes.length
      ? []
      : ["current_title_anchor_missing"]),
    ...(exclusions.founder ? [] : ["founder_exclusion_missing"]),
    ...(exclusions.executive ? [] : ["executive_exclusion_missing"]),
    ...(exclusions.management ? [] : ["management_exclusion_missing"]),
    ...(expectedFiltersSchemaVersion === 2 && v3LeafFieldsUsed.length > 0
      ? ["v3_leaf_in_v2_output"]
      : []),
  ];
  return Object.freeze({
    exclusions,
    failingChecks: Object.freeze(failingChecks),
    filtersSchemaVersion,
    hardConstraintCount: filters.hardConstraints.length,
    leafFieldInventory: Object.freeze(leafFieldInventory),
    locationBounded,
    routeCount: routes.length,
    routesWithCurrentTitleAnchor,
    v3LeafFieldsUsed: Object.freeze(v3LeafFieldsUsed),
  });
}

export type StrategyGenerationHardLeafPartitionDiagnosis = Readonly<{
  duplicateReferenceCount: number;
  expectedHardLeafCount: number;
  flatHardConstraintFields: readonly string[];
  hardExcludeCriteriaWithoutReferences: number;
  nonHardExcludeCriteriaWithReferences: number;
  referencedHardLeafCount: number;
  sameEmploymentHardClauseCount: number;
  sameEmploymentHardLeafIdsMissingFromPredicate: number;
  unknownReferenceCount: number;
  /** Closed kind:field tokens of what each unknown reference points at. */
  unknownReferenceTargets: readonly string[];
  unreferencedHardLeafCount: number;
}>;

function rootNodeTokens(node: unknown, tokens = new Map<string, string>()) {
  if (!isRecord(node)) return tokens;
  const token = (value: unknown) =>
    typeof value === "string" && /^[a-z_]{1,64}$/u.test(value) ? value : "?";
  if (typeof node.id === "string") {
    tokens.set(
      node.id,
      node.kind === "all" || node.kind === "any"
        ? "root_group"
        : node.kind === "same_employment"
          ? "root_same_employment"
          : `root_leaf:${token(node.field)}`,
    );
  }
  if (Array.isArray(node.children))
    for (const child of node.children) rootNodeTokens(child, tokens);
  if (isRecord(node.predicate)) rootNodeTokens(node.predicate, tokens);
  return tokens;
}

function stringItems(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/**
 * Closed counts for the Criteria/hard-constraint partition, computed from the
 * raw provider output before normalization. No identifier or literal leaves.
 */
export function diagnoseStrategyGenerationHardLeafPartition(
  output: unknown,
): StrategyGenerationHardLeafPartitionDiagnosis | null {
  if (!isRecord(output) || !isRecord(output.content)) return null;
  const { criteria, filters } = output.content;
  if (
    !isRecord(filters) ||
    !Array.isArray(filters.hardConstraints) ||
    !isRecord(criteria) ||
    !Array.isArray(criteria.items)
  )
    return null;
  const expected: string[] = [];
  const flatFields = new Set<string>();
  let sameEmploymentHardClauseCount = 0;
  let missingFromPredicate = 0;
  for (const clause of filters.hardConstraints) {
    if (!isRecord(clause)) continue;
    if (clause.kind === "same_employment_hard") {
      sameEmploymentHardClauseCount += 1;
      const predicateIds = new Set(
        collectLeaves(clause.predicate).flatMap((leaf) =>
          typeof leaf.id === "string" ? [leaf.id] : [],
        ),
      );
      for (const id of stringItems(clause.hardLeafIds)) {
        expected.push(id);
        if (!predicateIds.has(id)) missingFromPredicate += 1;
      }
    } else {
      if (typeof clause.id === "string") expected.push(clause.id);
      if (typeof clause.field === "string") {
        const polarity =
          typeof clause.polarity === "string"
            ? clause.polarity
            : typeof clause.relation === "string"
              ? clause.relation
              : "none";
        flatFields.add(`${clause.field}:${polarity}`);
      }
    }
  }
  const expectedSet = new Set(expected);
  const references: string[] = [];
  let nonHardExcludeWithReferences = 0;
  let hardExcludeWithoutReferences = 0;
  for (const item of criteria.items) {
    if (!isRecord(item)) continue;
    const ids = stringItems(item.hardConstraintFilterIds);
    if (item.effect === "hard_exclude" && ids.length === 0)
      hardExcludeWithoutReferences += 1;
    if (item.effect !== "hard_exclude" && ids.length > 0)
      nonHardExcludeWithReferences += 1;
    references.push(...ids);
  }
  const referencedSet = new Set(references);
  return Object.freeze({
    duplicateReferenceCount: references.length - referencedSet.size,
    expectedHardLeafCount: expectedSet.size,
    flatHardConstraintFields: Object.freeze([...flatFields].sort()),
    hardExcludeCriteriaWithoutReferences: hardExcludeWithoutReferences,
    nonHardExcludeCriteriaWithReferences: nonHardExcludeWithReferences,
    referencedHardLeafCount: [...referencedSet].filter((id) =>
      expectedSet.has(id),
    ).length,
    sameEmploymentHardClauseCount,
    sameEmploymentHardLeafIdsMissingFromPredicate: missingFromPredicate,
    unknownReferenceCount: [...referencedSet].filter(
      (id) => !expectedSet.has(id),
    ).length,
    unknownReferenceTargets: Object.freeze(
      [...referencedSet]
        .filter((id) => !expectedSet.has(id))
        .map((id) => rootNodeTokens(filters.root).get(id) ?? "absent")
        .sort(),
    ),
    unreferencedHardLeafCount: [...expectedSet].filter(
      (id) => !referencedSet.has(id),
    ).length,
  });
}

export type StrategyGenerationFilterDiagnosis = Readonly<{
  code: string;
  path: string;
  leafKind: string | null;
  leafField: string | null;
  hardConstraintCount: number | null;
  totalLeafCount: number | null;
}>;

/**
 * Re-run the domain Filters normalizer on the raw output. Only the error code,
 * a structural path of property names and indices, and the closed kind/field
 * tokens of the node at that path leave; no literal value or identifier does.
 */
export function diagnoseStrategyGenerationFilters(
  filtersSchemaVersion: 2 | 3,
  output: unknown,
): StrategyGenerationFilterDiagnosis | null {
  if (!isRecord(output) || !isRecord(output.content)) return null;
  const filters = output.content.filters;
  const result =
    filtersSchemaVersion === 3
      ? normalizeStrategyFiltersV3(filters)
      : normalizeStrategyFiltersV2(filters);
  if (result.ok) return null;
  const segments = result.error.path.split(".");
  let node: unknown = { filters };
  let leaf: JsonRecord | null = null;
  for (const segment of segments) {
    if (Array.isArray(node)) node = node[Number(segment)];
    else if (isRecord(node)) node = node[segment];
    else break;
    if (isRecord(node) && typeof node.kind === "string") leaf = node;
  }
  const token = (value: unknown) =>
    typeof value === "string" && /^[a-z_]{1,64}$/u.test(value) ? value : null;
  return Object.freeze({
    code: result.error.code,
    path: segments
      .map((segment) =>
        /^(?:\d{1,4}|[A-Za-z]{1,40})$/u.test(segment) ? segment : "?",
      )
      .join("."),
    leafKind: token(leaf?.kind),
    leafField: token(leaf?.field),
    hardConstraintCount:
      isRecord(filters) && Array.isArray(filters.hardConstraints)
        ? filters.hardConstraints.length
        : null,
    totalLeafCount:
      isRecord(filters) && Array.isArray(filters.hardConstraints)
        ? collectLeaves(filters.root).length +
          filters.hardConstraints.flatMap((clause) => collectLeaves(clause))
            .length
        : null,
  });
}

const groundingValidationCodes: ReadonlySet<string> = new Set([
  "strategy_anti_pattern_coverage_invalid",
  "strategy_coordinate_evidence_invalid",
  "strategy_source_manifest_invalid",
]);

const unreachable = async (): Promise<never> => {
  throw new Error("canary_unreachable");
};

type FailedGeneration = Parameters<
  StrategyGenerationStore["failStrategyGeneration"]
>[0];

/** Mirror the production worker with an in-memory store; nothing persists. */
async function runCanaryCase(
  input: ExactStrategyGenerationInput,
  generator: StrategyGenerator,
) {
  const jobId = randomUUID();
  let completion: CompleteStrategyGenerationCommand | undefined;
  let failure: FailedGeneration | undefined;
  const store = Object.freeze({
    claimStrategyGeneration: async () => ({
      claim: { aiRunId: randomUUID(), executionAttemptNumber: 1, jobId },
      outcome: "claimed" as const,
    }),
    completeStrategyGeneration: async (
      command: CompleteStrategyGenerationCommand,
    ) => {
      completion = command;
      return {
        criterionCount: command.output.content.criteria.items.length,
        filterCount: command.output.content.filters.hardConstraints.length,
        outcome: "created" as const,
        sourceCount: command.output.grounding.entries.reduce(
          (count, entry) => count + entry.sources.length,
          0,
        ),
        versionId: randomUUID(),
        versionNumber: 1,
      };
    },
    deadLetterStrategyGeneration: unreachable,
    failStrategyGeneration: async (command: FailedGeneration) => {
      failure = command;
      return { jobStatus: "failed" as const, outcome: "failed" as const };
    },
    heartbeatStrategyGeneration: async () => ({
      outcome: "extended" as const,
    }),
    loadStrategyGenerationInput: async () => ({
      input,
      outcome: "loaded" as const,
    }),
    registerStrategyWorkflowRun: unreachable,
  } satisfies StrategyGenerationStore);
  const result = await runStrategyGeneration(store, generator, {
    claimToken: randomUUID(),
    companyId: input.company.id,
    correlationId: randomUUID(),
    jobId,
    outboxEventId: randomUUID(),
    roleId: input.role.id,
    workflowRunId: `a5-20-strategy-generation-canary-${randomUUID()}`,
  });
  return { completion, failure, result };
}

export function strategyGenerationCanaryPlan() {
  return Object.freeze({
    schemaVersion: 1,
    provider: "openai",
    maximumProviderCalls: strategyGenerationCanaryCases.length,
    automaticRetry: false,
    persistence: "none_in_memory_store",
    syntheticRoleBrainItems: roleFacts.length,
    syntheticCompanyBrainItems: 1,
    cases: strategyGenerationCanaryCases.map((canaryCase) =>
      Object.freeze({
        caseId: canaryCase.caseId,
        promptId: canaryCase.promptId,
        promptVersion: canaryCase.promptVersion,
        role: canaryCase.role,
        model: canaryCase.model,
        mappingContractId: canaryCase.mappingContractId,
        templateHash: canaryCase.templateHash,
        schemaHash: canaryCase.schemaHash,
      }),
    ),
    semanticChecks: Object.freeze([
      "filters_schema_version_matches_prompt_pair",
      "every_route_has_person_location_boundary",
      "every_route_has_current_title_anchor",
      "founder_executive_and_management_hard_exclusions",
      "no_v3_leaf_in_v2_output",
    ]),
  });
}

export type StrategyGenerationCanaryDependencies = Readonly<{
  /** Called only after every hash pin matches. */
  createGenerator: () => Promise<StrategyGenerator>;
  now: () => number;
  outputSchemas: StrategyGenerationCanarySchemas;
}>;

/** One provider call per case; results are closed tokens and usage only. */
export async function executeStrategyGenerationCanary(
  dependencies: StrategyGenerationCanaryDependencies,
) {
  const pins = verifyStrategyGenerationCanaryPins(dependencies.outputSchemas);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    provider: "openai",
    automaticRetry: false,
  } as const;
  if (pins.some((pin) => !pin.templateHashMatched || !pin.schemaHashMatched))
    return Object.freeze({
      ...base,
      outcome: "hash_pin_mismatch" as const,
      providerCalls: 0,
      cases: pins.map((pin) =>
        Object.freeze({
          caseId: pin.canaryCase.caseId,
          schemaHashMatched: pin.schemaHashMatched,
          templateHashMatched: pin.templateHashMatched,
        }),
      ),
    });
  const generator = await dependencies.createGenerator();
  const cases = [];
  let providerCalls = 0;
  for (const pin of pins) {
    const input = await buildStrategyGenerationCanaryInput(
      pin,
      dependencies.now(),
    );
    let caseCalls = 0;
    let rawOutput: unknown;
    const counted: StrategyGenerator = Object.freeze({
      generate: async (generationInput: ExactStrategyGenerationInput) => {
        caseCalls += 1;
        const outcome = await generator.generate(generationInput);
        // Held in memory only for closed-count diagnostics below.
        if (outcome.outcome === "succeeded") rawOutput = outcome.output;
        return outcome;
      },
    });
    const { completion, failure, result } = await runCanaryCase(input, counted);
    providerCalls += caseCalls;
    const analysis =
      completion === undefined
        ? null
        : analyzeStrategyGenerationCanaryFilters(
            pin.canaryCase.filtersSchemaVersion,
            completion.output.content.filters,
          );
    const validationErrorCode = result.validationErrorCode;
    const providerFailed =
      failure !== undefined &&
      failure.errorCode !== "strategy_output_invalid" &&
      failure.errorCode !== "strategy_sources_invalid";
    const schemaAccepted =
      completion !== undefined
        ? true
        : providerFailed || failure === undefined
          ? null
          : failure.errorCode === "strategy_sources_invalid" ||
            (validationErrorCode !== null &&
              groundingValidationCodes.has(validationErrorCode));
    const groundingAccepted =
      completion !== undefined ? true : schemaAccepted === true ? false : null;
    const usage = completion ?? failure;
    const passed =
      result.outcome === "completed" &&
      analysis !== null &&
      analysis.failingChecks.length === 0;
    cases.push(
      Object.freeze({
        caseId: pin.canaryCase.caseId,
        promptId: pin.canaryCase.promptId,
        promptVersion: pin.canaryCase.promptVersion,
        role: pin.canaryCase.role,
        model: pin.canaryCase.model,
        mappingContractId: pin.canaryCase.mappingContractId,
        templateHashMatched: pin.templateHashMatched,
        schemaHashMatched: pin.schemaHashMatched,
        providerCalls: caseCalls,
        outcome: result.outcome,
        providerErrorCode: failure?.errorCode ?? null,
        validationErrorCode,
        schemaAccepted,
        groundingAccepted,
        semanticAccepted: analysis === null ? null : passed,
        failingChecks: analysis?.failingChecks ?? [],
        warningCodes: result.warningCodes,
        usage:
          usage === undefined
            ? null
            : Object.freeze({
                inputTokens: usage.inputTokenCount,
                outputTokens: usage.outputTokenCount,
                status: usage.usageMeasurementStatus,
              }),
        criterionCount: result.criterionCount,
        sourceCount: result.sourceCount,
        hardLeafPartition:
          rawOutput === undefined
            ? null
            : diagnoseStrategyGenerationHardLeafPartition(rawOutput),
        filterDiagnosis:
          rawOutput === undefined
            ? null
            : diagnoseStrategyGenerationFilters(
                pin.canaryCase.filtersSchemaVersion,
                rawOutput,
              ),
        filters:
          analysis === null
            ? null
            : Object.freeze({
                filtersSchemaVersion: analysis.filtersSchemaVersion,
                routeCount: analysis.routeCount,
                routesWithCurrentTitleAnchor:
                  analysis.routesWithCurrentTitleAnchor,
                locationBounded: analysis.locationBounded,
                hardConstraintCount: analysis.hardConstraintCount,
                exclusions: analysis.exclusions,
                leafFieldInventory: analysis.leafFieldInventory,
                v3LeafFieldsUsed: analysis.v3LeafFieldsUsed,
              }),
        passed,
      }),
    );
  }
  const underTest = cases.filter((item) => item.role === "under_test");
  return Object.freeze({
    ...base,
    // Only the prompt under review gates the canary; references are evidence.
    outcome:
      underTest.length > 0 && underTest.every((item) => item.passed)
        ? ("under_test_passed" as const)
        : ("under_test_failed" as const),
    referenceCasesPassed: cases
      .filter((item) => item.role !== "under_test")
      .every((item) => item.passed),
    providerCalls,
    cases,
  });
}
