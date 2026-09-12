import {
  sourcingCrustRouteSortWires,
  sourcingRankedSearchFitField,
  sourcingRankedSearchRowMaximum,
  sourcingCrustSearchRequestSchema,
  sourcingRunPolicyV2,
  sourcingRunRoutesEnvelopeSchema,
  type SourcingRunRoutesEnvelope,
  sourcingProfessionalSearchProjectionV1,
  sourcingProfileSchemaVersionForProjection,
  type SourcingProfessionalSearchProjection,
  strategyCrustdataApiVersion,
  strategyCrustdataContractPairSchema,
  strategyCrustdataFilterCapabilityMatrix,
  strategyCrustdataFilterCapabilityMatrixV2,
  strategyCrustdataFilterCapabilityMatrixV3,
  strategyCrustdataMappingContractId,
  strategyCrustdataMappingContractIdV2,
  strategyCrustdataMappingContractIdV3,
  strategyCrustdataMappingManifest,
  strategyCrustdataMappingManifestV2,
  strategyCrustdataMappingManifestV3,
  strategyCrustdataWireFilterSchema,
  strategyCrustdataWireFilterSchemaV3,
  type SourcingCrustSearchRequest,
  type StrategyCrustdataWireFilterV3,
} from "@provena/contracts";
import {
  allocateStrategyRouteLimits,
  canonicalStrategyJson,
  normalizeStrategyFiltersV1,
  normalizeStrategyFiltersV2,
  normalizeStrategyFiltersV3,
  normalizeSuppressionLinkedInUrl,
  strategyRetrievalRoutesV3,
  strategyRouteDefaultSortV3,
  type StrategyCompanyCohortEmploymentV3,
  type StrategyCompanyCohortQueryV3,
  type StrategyRetrievalRouteV3,
  type StrategyRouteSortV3,
  type StrategyBooleanGroupV3,
  type StrategyEmploymentPredicateGroupV3,
  type StrategyFilterLeafV1,
  type StrategyFilterLeafV3,
  type StrategyFiltersV1,
  type StrategyFiltersV2,
  type StrategyFiltersV3,
  type StrategyHardConstraintV3,
} from "@provena/domain";

import { subtractClampedUtcMonths } from "./strategy-calendar.ts";
import { compileStrategyCompanyCohortSearchRequest } from "./strategy-company-cohort.ts";

export const strategyCrustdataCompilerId =
  "strategy-crustdata-compiler-v1" as const;
export const strategyCrustdataCompilerIdV2 =
  "strategy-crustdata-compiler-v2" as const;
export const strategyCrustdataCompilerIdV3 =
  "strategy-crustdata-compiler-v3" as const;

type StrategyCrustdataCompilerId =
  | typeof strategyCrustdataCompilerId
  | typeof strategyCrustdataCompilerIdV2
  | typeof strategyCrustdataCompilerIdV3;
type StrategyCrustdataMappingContractId =
  | typeof strategyCrustdataMappingContractId
  | typeof strategyCrustdataMappingContractIdV2
  | typeof strategyCrustdataMappingContractIdV3;
type StrategyCrustdataContractVersion = 1 | 2 | 3;

const checksumPattern = /^[0-9a-f]{64}$/u;
const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/u;
const canonicalLinkedInPathPattern = /^\/in\/[^/]+\/?$/u;
const requestBytesMaximum = 256 * 1024;
const provenaExclusionMaximum = 5_000;

type StrategyCrustdataCompilerErrorCode =
  | "compiled_filter_invalid"
  | "invalid_as_of_date"
  | "invalid_filters"
  | "strategy_requires_compatibility_review"
  | "unsupported_filters_schema_version"
  | "unsupported_mapping_contract";

export type StrategyCrustdataCompilerError = Readonly<{
  code: StrategyCrustdataCompilerErrorCode;
  field: string | null;
  filterId: string | null;
  path: string | null;
}>;

export type CompileStrategyCrustdataFiltersCommand = Readonly<{
  asOfDateUtc: string;
  filters: StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3;
  mappingContractId: string;
}>;

export type StrategyCrustdataFilterExplanation = Readonly<{
  boundaryDateUtc: string | null;
  sourceField: StrategyFilterLeafV3["field"];
  sourceKind: StrategyFilterLeafV3["kind"];
  wireField: string;
  wireOperator: string;
}>;

export type CompiledStrategyCrustdataFilters = Readonly<{
  apiVersion: typeof strategyCrustdataApiVersion;
  asOfDateUtc: string;
  compilerId: StrategyCrustdataCompilerId;
  explanationsByFilterId: Readonly<
    Record<string, StrategyCrustdataFilterExplanation>
  >;
  filterHash: string;
  mappingContractId: StrategyCrustdataMappingContractId;
  // V3 is the superset grammar; historical V1/V2 compilations parse under it.
  wireFilter: StrategyCrustdataWireFilterV3;
}>;

export type CompileStrategyCrustdataFiltersResult =
  | Readonly<{ ok: true; value: CompiledStrategyCrustdataFilters }>
  | Readonly<{ error: StrategyCrustdataCompilerError; ok: false }>;

export type BuildStrategyCrustdataSearchRequestCommand = Readonly<{
  compiled: unknown;
  excludedLinkedInProfileUrls: readonly string[];
  maximumExclusions: number;
  /** Exact response projection; the active scoring policy selects V1 or V2. */
  projection?: SourcingProfessionalSearchProjection;
  requestedBatchSize: number;
}>;

export type PreparedStrategyCrustdataSearchRequest = Readonly<{
  apiVersion: typeof strategyCrustdataApiVersion;
  asOfDateUtc: string;
  compilerId: StrategyCrustdataCompilerId;
  exclusionHash: string;
  filterHash: string;
  mappingContractId: StrategyCrustdataMappingContractId;
  projectionHash: string;
  request: SourcingCrustSearchRequest;
  requestHash: string;
  serializedRequestBytes: number;
}>;

export type BuildStrategyCrustdataSearchRequestErrorCode =
  | "duplicate_exclusion"
  | "exclusion_capacity_reached"
  | "invalid_compiled_filter"
  | "invalid_exclusion"
  | "invalid_exclusion_limit"
  | "invalid_projection"
  | "invalid_requested_batch_size"
  | "request_too_large";

export type BuildStrategyCrustdataSearchRequestResult =
  | Readonly<{ ok: true; value: PreparedStrategyCrustdataSearchRequest }>
  | Readonly<{
      error: Readonly<{ code: BuildStrategyCrustdataSearchRequestErrorCode }>;
      ok: false;
    }>;

type CompiledWireLeaf = Readonly<{
  field: string;
  type: string;
  value: unknown;
}>;

type CompiledWireNode =
  | CompiledWireLeaf
  | Readonly<{
      conditions: readonly CompiledWireNode[];
      op: "and" | "or";
    }>;

type CompiledPart = Readonly<{
  explanations: readonly (readonly [
    string,
    StrategyCrustdataFilterExplanation,
  ])[];
  node: CompiledWireNode;
}>;

type CompilePartResult =
  | Readonly<{ ok: true; value: CompiledPart }>
  | Readonly<{ error: StrategyCrustdataCompilerError; ok: false }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const keys = Object.keys(value).sort();
  return (
    keys.length === expected.length &&
    [...expected]
      .sort()
      .every((expectedKey, index) => expectedKey === keys[index])
  );
}

function freezeDeep<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) {
    return value;
  }
  for (const child of Object.values(value as Record<string, unknown>)) {
    freezeDeep(child);
  }
  return Object.freeze(value);
}

function compilerError(
  code: StrategyCrustdataCompilerErrorCode,
  details: Partial<Omit<StrategyCrustdataCompilerError, "code">> = {},
): CompileStrategyCrustdataFiltersResult & { ok: false } {
  return Object.freeze({
    error: Object.freeze({
      code,
      field: details.field ?? null,
      filterId: details.filterId ?? null,
      path: details.path ?? null,
    }),
    ok: false as const,
  });
}

function partError(
  code: StrategyCrustdataCompilerErrorCode,
  details: Partial<Omit<StrategyCrustdataCompilerError, "code">> = {},
): CompilePartResult & { ok: false } {
  return compilerError(code, details);
}

function buildError(
  code: BuildStrategyCrustdataSearchRequestErrorCode,
): BuildStrategyCrustdataSearchRequestResult & { ok: false } {
  return Object.freeze({ error: Object.freeze({ code }), ok: false as const });
}

function isUtcCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !isoDatePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function explanation(
  leaf: StrategyFilterLeafV3,
  wireField: string,
  wireOperator: string,
  boundaryDateUtc: string | null = null,
): StrategyCrustdataFilterExplanation {
  return Object.freeze({
    boundaryDateUtc,
    sourceField: leaf.field,
    sourceKind: leaf.kind,
    wireField,
    wireOperator,
  });
}

function compileLeaf(
  leaf: StrategyFilterLeafV3,
  asOfDateUtc: string,
  path: string,
  contractVersion: StrategyCrustdataContractVersion,
): CompilePartResult {
  if (contractVersion === 3) return compileLeafV3(leaf, asOfDateUtc, path);
  // Historical vocabularies admit only V1 leaf shapes.
  return compileHistoricalLeaf(
    leaf as StrategyFilterLeafV1,
    asOfDateUtc,
    path,
    contractVersion === 2,
  );
}

function compiledPart(
  leaf: StrategyFilterLeafV3,
  node: CompiledWireNode,
  detail: StrategyCrustdataFilterExplanation,
): CompilePartResult {
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      explanations: Object.freeze([Object.freeze([leaf.id, detail] as const)]),
      node,
    }),
  });
}

/**
 * Every V2 leaf keeps its exact V2 wire meaning. A closed-vocabulary leaf is
 * one equality per value, grouped with OR when it names several values.
 */
function compileLeafV3(
  leaf: StrategyFilterLeafV3,
  asOfDateUtc: string,
  path: string,
): CompilePartResult {
  const manifest = strategyCrustdataMappingManifestV3;
  const capabilityMatrix = strategyCrustdataFilterCapabilityMatrixV3;
  switch (leaf.kind) {
    case "text": {
      if (
        capabilityMatrix.text[leaf.field].execution !==
        "supported_by_published_registry"
      ) {
        return partError("strategy_requires_compatibility_review", {
          field: leaf.field,
          filterId: leaf.id,
          path,
        });
      }
      const wireField = manifest.text.fields[leaf.field];
      const wireOperator =
        leaf.polarity === "exclude"
          ? manifest.text.operators.exclude.phrase
          : manifest.text.operators.include[leaf.match];
      return compiledPart(
        leaf,
        Object.freeze({
          field: wireField,
          type: wireOperator,
          value: leaf.value,
        }),
        explanation(leaf, wireField, wireOperator),
      );
    }
    case "set": {
      if (
        capabilityMatrix.set[leaf.field].execution !==
        "supported_by_published_registry"
      ) {
        return partError("strategy_requires_compatibility_review", {
          field: leaf.field,
          filterId: leaf.id,
          path,
        });
      }
      const wireField = manifest.set.fields[leaf.field];
      const wireOperator = manifest.set.operators[leaf.polarity];
      return compiledPart(
        leaf,
        Object.freeze({
          field: wireField,
          type: wireOperator,
          value: Object.freeze([...leaf.values]),
        }),
        explanation(leaf, wireField, wireOperator),
      );
    }
    case "enum_set": {
      const wireField = manifest.enumSet.fields[leaf.field];
      const wireOperator = manifest.enumSet.operator;
      const equalities = leaf.values.map((value) =>
        Object.freeze({ field: wireField, type: wireOperator, value }),
      );
      const node: CompiledWireNode =
        equalities.length === 1
          ? equalities[0]!
          : Object.freeze({
              conditions: Object.freeze(equalities),
              op: "or" as const,
            });
      return compiledPart(
        leaf,
        node,
        explanation(leaf, wireField, wireOperator),
      );
    }
    case "integer_bound": {
      const wireField = manifest.integerBounds.fields[leaf.field];
      const wireOperator = manifest.integerBounds.operators[leaf.comparison];
      return compiledPart(
        leaf,
        Object.freeze({
          field: wireField,
          type: wireOperator,
          value: leaf.value,
        }),
        explanation(leaf, wireField, wireOperator),
      );
    }
    case "tenure_months": {
      const { path: wireField, operators } = manifest.tenureMonths;
      const wireOperator = operators[leaf.comparison];
      const boundaryDateUtc = subtractClampedUtcMonths(
        asOfDateUtc,
        leaf.months,
      );
      return compiledPart(
        leaf,
        Object.freeze({
          field: wireField,
          type: wireOperator,
          value: boundaryDateUtc,
        }),
        explanation(leaf, wireField, wireOperator, boundaryDateUtc),
      );
    }
    case "recency_months": {
      const wireField = manifest.recencyMonths.fields[leaf.field];
      const wireOperator = manifest.recencyMonths.operator;
      const boundaryDateUtc = subtractClampedUtcMonths(
        asOfDateUtc,
        leaf.months,
      );
      return compiledPart(
        leaf,
        Object.freeze({
          field: wireField,
          type: wireOperator,
          value: boundaryDateUtc,
        }),
        explanation(leaf, wireField, wireOperator, boundaryDateUtc),
      );
    }
    case "radius": {
      const { path: wireField, operators, unit } = manifest.radius;
      const wireOperator = operators[leaf.relation];
      const value =
        leaf.center.kind === "label"
          ? Object.freeze({
              distance: leaf.radiusKm,
              location: leaf.center.value,
              unit,
            })
          : Object.freeze({
              distance: leaf.radiusKm,
              lat_lng: Object.freeze([
                leaf.center.latitude,
                leaf.center.longitude,
              ] as const),
              unit,
            });
      return compiledPart(
        leaf,
        Object.freeze({ field: wireField, type: wireOperator, value }),
        explanation(leaf, wireField, wireOperator),
      );
    }
    case "boolean": {
      const condition = manifest.booleans[leaf.field];
      return compiledPart(
        leaf,
        Object.freeze({
          field: condition.path,
          type: condition.operator,
          value: condition.value,
        }),
        explanation(leaf, condition.path, condition.operator),
      );
    }
  }
}

function compileHistoricalLeaf(
  leaf: StrategyFilterLeafV1,
  asOfDateUtc: string,
  path: string,
  supportsCurrentRoleDescription: boolean,
): CompilePartResult {
  let node: CompiledWireLeaf;
  let detail: StrategyCrustdataFilterExplanation;
  const capabilityMatrix = supportsCurrentRoleDescription
    ? strategyCrustdataFilterCapabilityMatrixV2
    : strategyCrustdataFilterCapabilityMatrix;
  const mappingManifest = supportsCurrentRoleDescription
    ? strategyCrustdataMappingManifestV2
    : strategyCrustdataMappingManifest;

  switch (leaf.kind) {
    case "text": {
      const capability = capabilityMatrix.text[leaf.field];
      if (capability.execution !== "supported_by_published_registry") {
        return partError("strategy_requires_compatibility_review", {
          field: leaf.field,
          filterId: leaf.id,
          path,
        });
      }
      const wireField = mappingManifest.text.fields[leaf.field];
      const wireOperator =
        leaf.polarity === "exclude"
          ? mappingManifest.text.operators.exclude.phrase
          : mappingManifest.text.operators.include[leaf.match];
      node = Object.freeze({
        field: wireField,
        type: wireOperator,
        value: leaf.value,
      });
      detail = explanation(leaf, wireField, wireOperator);
      break;
    }
    case "set": {
      const capability = capabilityMatrix.set[leaf.field];
      if (capability.execution !== "supported_by_published_registry") {
        return partError("strategy_requires_compatibility_review", {
          field: leaf.field,
          filterId: leaf.id,
          path,
        });
      }
      const wireField = mappingManifest.set.fields[leaf.field];
      const wireOperator = mappingManifest.set.operators[leaf.polarity];
      node = Object.freeze({
        field: wireField,
        type: wireOperator,
        value: Object.freeze([...leaf.values]),
      });
      detail = explanation(leaf, wireField, wireOperator);
      break;
    }
    case "integer_bound": {
      const { path: wireField, operators } = mappingManifest.headcount;
      const wireOperator = operators[leaf.comparison];
      node = Object.freeze({
        field: wireField,
        type: wireOperator,
        value: leaf.value,
      });
      detail = explanation(leaf, wireField, wireOperator);
      break;
    }
    case "tenure_months": {
      const { path: wireField, operators } = mappingManifest.tenureMonths;
      const wireOperator = operators[leaf.comparison];
      const boundaryDateUtc = subtractClampedUtcMonths(
        asOfDateUtc,
        leaf.months,
      );
      node = Object.freeze({
        field: wireField,
        type: wireOperator,
        value: boundaryDateUtc,
      });
      detail = explanation(leaf, wireField, wireOperator, boundaryDateUtc);
      break;
    }
    case "radius": {
      const { path: wireField, operators, unit } = mappingManifest.radius;
      const wireOperator = operators[leaf.relation];
      const value =
        leaf.center.kind === "label"
          ? Object.freeze({
              distance: leaf.radiusKm,
              location: leaf.center.value,
              unit,
            })
          : Object.freeze({
              distance: leaf.radiusKm,
              lat_lng: Object.freeze([
                leaf.center.latitude,
                leaf.center.longitude,
              ] as const),
              unit,
            });
      node = Object.freeze({ field: wireField, type: wireOperator, value });
      detail = explanation(leaf, wireField, wireOperator);
      break;
    }
    case "boolean": {
      const {
        path: wireField,
        operator: wireOperator,
        value,
      } = mappingManifest.boolean;
      node = Object.freeze({ field: wireField, type: wireOperator, value });
      detail = explanation(leaf, wireField, wireOperator);
      break;
    }
  }

  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      explanations: Object.freeze([Object.freeze([leaf.id, detail] as const)]),
      node,
    }),
  });
}

function compilePredicateGroup(
  group: StrategyEmploymentPredicateGroupV3,
  asOfDateUtc: string,
  path: string,
  contractVersion: StrategyCrustdataContractVersion,
): CompilePartResult {
  const nodes: CompiledWireNode[] = [];
  const explanations: (readonly [
    string,
    StrategyCrustdataFilterExplanation,
  ])[] = [];
  for (const [index, child] of group.children.entries()) {
    const childPath = `${path}.children.${index}`;
    const compiled =
      "children" in child
        ? compilePredicateGroup(child, asOfDateUtc, childPath, contractVersion)
        : compileLeaf(child, asOfDateUtc, childPath, contractVersion);
    if (!compiled.ok) return compiled;
    nodes.push(compiled.value.node);
    explanations.push(...compiled.value.explanations);
  }
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      explanations: Object.freeze(explanations),
      node: Object.freeze({
        conditions: Object.freeze(nodes),
        op: strategyCrustdataMappingManifest.groups[group.kind],
      }),
    }),
  });
}

function compileDocumentGroup(
  group: StrategyBooleanGroupV3,
  asOfDateUtc: string,
  path: string,
  contractVersion: StrategyCrustdataContractVersion,
): CompilePartResult {
  const nodes: CompiledWireNode[] = [];
  const explanations: (readonly [
    string,
    StrategyCrustdataFilterExplanation,
  ])[] = [];
  for (const [index, child] of group.children.entries()) {
    const childPath = `${path}.children.${index}`;
    const compiled =
      "children" in child
        ? compileDocumentGroup(child, asOfDateUtc, childPath, contractVersion)
        : child.kind === "same_employment"
          ? compilePredicateGroup(
              child.predicate,
              asOfDateUtc,
              `${childPath}.predicate`,
              contractVersion,
            )
          : compileLeaf(child, asOfDateUtc, childPath, contractVersion);
    if (!compiled.ok) return compiled;
    nodes.push(compiled.value.node);
    explanations.push(...compiled.value.explanations);
  }
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      explanations: Object.freeze(explanations),
      node: Object.freeze({
        conditions: Object.freeze(nodes),
        op: strategyCrustdataMappingManifest.groups[group.kind],
      }),
    }),
  });
}

function compileHardConstraint(
  constraint: StrategyHardConstraintV3,
  asOfDateUtc: string,
  path: string,
  contractVersion: StrategyCrustdataContractVersion,
): CompilePartResult {
  return constraint.kind === "same_employment_hard"
    ? compilePredicateGroup(
        constraint.predicate,
        asOfDateUtc,
        `${path}.predicate`,
        contractVersion,
      )
    : compileLeaf(constraint, asOfDateUtc, path, contractVersion);
}

function canonicalFilterHashInput(
  asOfDateUtc: string,
  wireFilter: StrategyCrustdataWireFilterV3,
  compilerId: StrategyCrustdataCompilerId,
  mappingContractId: StrategyCrustdataMappingContractId,
): string {
  return canonicalStrategyJson({
    apiVersion: strategyCrustdataApiVersion,
    asOfDateUtc,
    compilerId,
    mappingContractId,
    wireFilter,
  });
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Compile one reviewed, exactly paired Strategy Filters document without effects or clocks. */
export async function compileStrategyCrustdataFilters(
  command: CompileStrategyCrustdataFiltersCommand,
): Promise<CompileStrategyCrustdataFiltersResult> {
  if (
    !isRecord(command) ||
    !hasExactKeys(command, ["asOfDateUtc", "filters", "mappingContractId"])
  ) {
    return compilerError("invalid_filters", { path: "command" });
  }
  if (!isUtcCalendarDate(command.asOfDateUtc)) {
    return compilerError("invalid_as_of_date", { path: "asOfDateUtc" });
  }
  if (
    !isRecord(command.filters) ||
    (command.filters.schemaVersion !== 1 &&
      command.filters.schemaVersion !== 2 &&
      command.filters.schemaVersion !== 3)
  ) {
    return compilerError("unsupported_filters_schema_version", {
      path: "filters.schemaVersion",
    });
  }
  const pair = strategyCrustdataContractPairSchema.safeParse({
    filtersSchemaVersion: command.filters.schemaVersion,
    mappingContractId: command.mappingContractId,
  });
  if (!pair.success) {
    return compilerError("unsupported_mapping_contract", {
      path: "mappingContractId",
    });
  }
  const contractVersion = pair.data.filtersSchemaVersion;
  const compilerId =
    contractVersion === 3
      ? strategyCrustdataCompilerIdV3
      : contractVersion === 2
        ? strategyCrustdataCompilerIdV2
        : strategyCrustdataCompilerId;
  const normalized =
    contractVersion === 3
      ? normalizeStrategyFiltersV3(command.filters)
      : contractVersion === 2
        ? normalizeStrategyFiltersV2(command.filters)
        : normalizeStrategyFiltersV1(command.filters);
  if (!normalized.ok) {
    return compilerError("invalid_filters", { path: normalized.error.path });
  }

  const root = compileDocumentGroup(
    normalized.value.root,
    command.asOfDateUtc,
    "filters.root",
    contractVersion,
  );
  if (!root.ok) return root;
  const nodes: CompiledWireNode[] = [root.value.node];
  const explanationEntries = [...root.value.explanations];
  for (const [
    index,
    constraint,
  ] of normalized.value.hardConstraints.entries()) {
    const compiled = compileHardConstraint(
      constraint,
      command.asOfDateUtc,
      `filters.hardConstraints.${index}`,
      contractVersion,
    );
    if (!compiled.ok) return compiled;
    nodes.push(compiled.value.node);
    explanationEntries.push(...compiled.value.explanations);
  }

  const wireCandidate = { conditions: nodes, op: "and" };
  const parsedWire =
    contractVersion === 3
      ? strategyCrustdataWireFilterSchemaV3.safeParse(wireCandidate)
      : strategyCrustdataWireFilterSchema.safeParse(wireCandidate);
  if (!parsedWire.success) {
    return compilerError("compiled_filter_invalid", { path: "wireFilter" });
  }
  const wireFilter = freezeDeep(parsedWire.data);
  const explanationsByFilterId = freezeDeep(
    Object.fromEntries(explanationEntries),
  );
  const asOfDateUtc = command.asOfDateUtc;
  const mappingContractId = pair.data.mappingContractId;
  const filterHashInput = canonicalFilterHashInput(
    asOfDateUtc,
    wireFilter,
    compilerId,
    mappingContractId,
  );
  const filterHash = await sha256(filterHashInput);
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      apiVersion: strategyCrustdataApiVersion,
      asOfDateUtc,
      compilerId,
      explanationsByFilterId,
      filterHash,
      mappingContractId,
      wireFilter,
    }),
  });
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

function canonicalizeLinkedInProfileUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2_048) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "https:" ||
    (parsed.hostname !== "linkedin.com" &&
      parsed.hostname !== "www.linkedin.com") ||
    parsed.port !== "" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    !canonicalLinkedInPathPattern.test(parsed.pathname)
  ) {
    return null;
  }
  const normalized = normalizeSuppressionLinkedInUrl(value);
  if (!normalized.ok) return null;
  const slug = normalized.value.normalizedValue.slice(
    "linkedin.com/in/".length,
  );
  const canonical = `https://www.linkedin.com/in/${encodeURIComponent(slug)}`;
  return canonical.length <= 2_048 ? canonical : null;
}

function parseCompiled(
  value: unknown,
): CompiledStrategyCrustdataFilters | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      "apiVersion",
      "asOfDateUtc",
      "compilerId",
      "explanationsByFilterId",
      "filterHash",
      "mappingContractId",
      "wireFilter",
    ]) ||
    value.apiVersion !== strategyCrustdataApiVersion ||
    !isUtcCalendarDate(value.asOfDateUtc) ||
    typeof value.filterHash !== "string" ||
    !checksumPattern.test(value.filterHash) ||
    !isRecord(value.explanationsByFilterId)
  ) {
    return null;
  }
  const pair =
    value.compilerId === strategyCrustdataCompilerId &&
    value.mappingContractId === strategyCrustdataMappingContractId
      ? Object.freeze({
          compilerId: strategyCrustdataCompilerId,
          mappingContractId: strategyCrustdataMappingContractId,
        })
      : value.compilerId === strategyCrustdataCompilerIdV2 &&
          value.mappingContractId === strategyCrustdataMappingContractIdV2
        ? Object.freeze({
            compilerId: strategyCrustdataCompilerIdV2,
            mappingContractId: strategyCrustdataMappingContractIdV2,
          })
        : value.compilerId === strategyCrustdataCompilerIdV3 &&
            value.mappingContractId === strategyCrustdataMappingContractIdV3
          ? Object.freeze({
              compilerId: strategyCrustdataCompilerIdV3,
              mappingContractId: strategyCrustdataMappingContractIdV3,
            })
          : null;
  if (pair === null) return null;
  const parsedWire =
    pair.compilerId === strategyCrustdataCompilerIdV3
      ? strategyCrustdataWireFilterSchemaV3.safeParse(value.wireFilter)
      : strategyCrustdataWireFilterSchema.safeParse(value.wireFilter);
  if (!parsedWire.success) return null;
  return freezeDeep({
    apiVersion: strategyCrustdataApiVersion,
    asOfDateUtc: value.asOfDateUtc,
    compilerId: pair.compilerId,
    explanationsByFilterId: { ...value.explanationsByFilterId } as Readonly<
      Record<string, StrategyCrustdataFilterExplanation>
    >,
    filterHash: value.filterHash,
    mappingContractId: pair.mappingContractId,
    wireFilter: parsedWire.data,
  });
}

/** Add only the bounded, deterministic run-specific Search request fields. */
export async function buildStrategyCrustdataSearchRequest(
  command: BuildStrategyCrustdataSearchRequestCommand,
): Promise<BuildStrategyCrustdataSearchRequestResult> {
  if (
    !isRecord(command) ||
    !(
      hasExactKeys(command, [
        "compiled",
        "excludedLinkedInProfileUrls",
        "maximumExclusions",
        "requestedBatchSize",
      ]) ||
      hasExactKeys(command, [
        "compiled",
        "excludedLinkedInProfileUrls",
        "maximumExclusions",
        "projection",
        "requestedBatchSize",
      ])
    )
  ) {
    return buildError("invalid_compiled_filter");
  }
  const projection: readonly string[] =
    command.projection ?? sourcingProfessionalSearchProjectionV1;
  if (
    !Array.isArray(projection) ||
    sourcingProfileSchemaVersionForProjection(projection) === null
  ) {
    return buildError("invalid_projection");
  }
  const compiled = parseCompiled(command.compiled);
  if (compiled === null) return buildError("invalid_compiled_filter");
  if (
    !Number.isSafeInteger(command.requestedBatchSize) ||
    command.requestedBatchSize < 100 ||
    command.requestedBatchSize > 500
  ) {
    return buildError("invalid_requested_batch_size");
  }
  if (
    !Number.isSafeInteger(command.maximumExclusions) ||
    command.maximumExclusions < 0 ||
    command.maximumExclusions > provenaExclusionMaximum
  ) {
    return buildError("invalid_exclusion_limit");
  }
  if (!Array.isArray(command.excludedLinkedInProfileUrls)) {
    return buildError("invalid_exclusion");
  }

  const exclusions: string[] = [];
  const seen = new Set<string>();
  for (const candidate of command.excludedLinkedInProfileUrls) {
    const canonical = canonicalizeLinkedInProfileUrl(candidate);
    if (canonical === null) return buildError("invalid_exclusion");
    if (seen.has(canonical)) return buildError("duplicate_exclusion");
    seen.add(canonical);
    exclusions.push(canonical);
  }
  if (exclusions.length > command.maximumExclusions) {
    return buildError("exclusion_capacity_reached");
  }
  exclusions.sort(compareUtf8);

  const requestCandidate = {
    fields: [...projection],
    filters: compiled.wireFilter,
    limit: command.requestedBatchSize,
    ...(exclusions.length === 0
      ? {}
      : { post_processing: { exclude_profiles: exclusions } }),
    // A Run reads only the head of the pool; recently updated profiles first
    // replaces the arbitrary oldest-indexed slice, with identity as tiebreak.
    sorts: [
      { field: "metadata.updated_at", order: "desc" },
      { field: "crustdata_person_id", order: "asc" },
    ],
  };
  const parsedRequest =
    sourcingCrustSearchRequestSchema.safeParse(requestCandidate);
  if (!parsedRequest.success) return buildError("invalid_exclusion");
  const request = freezeDeep(parsedRequest.data);
  const serializedRequest = canonicalStrategyJson(request);
  const serializedRequestBytes = new TextEncoder().encode(
    serializedRequest,
  ).byteLength;
  if (serializedRequestBytes > requestBytesMaximum) {
    return buildError("request_too_large");
  }

  // Both canonical payloads are captured before the first await so caller
  // mutation cannot change either identity while WebCrypto yields.
  const expectedFilterHashInput = canonicalFilterHashInput(
    compiled.asOfDateUtc,
    compiled.wireFilter,
    compiled.compilerId,
    compiled.mappingContractId,
  );
  const requestHashInput = canonicalStrategyJson({
    apiVersion: strategyCrustdataApiVersion,
    compilerId: compiled.compilerId,
    mappingContractId: compiled.mappingContractId,
    request,
  });
  const projectionHashInput = canonicalStrategyJson({
    apiVersion: strategyCrustdataApiVersion,
    fields: request.fields,
  });
  const exclusionHashInput = canonicalStrategyJson({
    excludedLinkedInProfileUrls: exclusions,
    schemaVersion: 1,
  });
  const [expectedFilterHash, requestHash, projectionHash, exclusionHash] =
    await Promise.all([
      sha256(expectedFilterHashInput),
      sha256(requestHashInput),
      sha256(projectionHashInput),
      sha256(exclusionHashInput),
    ]);
  if (expectedFilterHash !== compiled.filterHash) {
    return buildError("invalid_compiled_filter");
  }
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      apiVersion: strategyCrustdataApiVersion,
      asOfDateUtc: compiled.asOfDateUtc,
      compilerId: compiled.compilerId,
      exclusionHash,
      filterHash: compiled.filterHash,
      mappingContractId: compiled.mappingContractId,
      projectionHash,
      request,
      requestHash,
      serializedRequestBytes,
    }),
  });
}

/**
 * One retrieval route compiled against the reviewed whole-Strategy filter. A
 * filtered route carries its reviewed order; a ranked route carries the query
 * the provider ranks its exact pool by.
 */
export type CompiledStrategyCrustdataRoute = Readonly<{
  childId: string | null;
  /** The provider-neutral cohort of a company_cohort route; null otherwise. */
  cohort: Readonly<{
    companyQuery: StrategyCompanyCohortQueryV3;
    employment: StrategyCompanyCohortEmploymentV3;
    leftWithinMonths: number | null;
  }> | null;
  filterHash: string;
  intent: string | null;
  ordinal: number;
  share: number;
  wireFilter: StrategyCrustdataWireFilterV3;
}> &
  (
    | Readonly<{
        /** A company cohort route keeps its person template's reviewed order. */
        kind: "company_cohort" | "filtered";
        sort: StrategyRouteSortV3;
        sorts: (typeof sourcingCrustRouteSortWires)[StrategyRouteSortV3];
      }>
    | Readonly<{ kind: "ranked"; query: string }>
  );

export type CompileStrategyCrustdataRoutesResult =
  | Readonly<{ ok: true; value: readonly CompiledStrategyCrustdataRoute[] }>
  | Readonly<{
      error: Readonly<{ code: "invalid_compiled_filter" | "invalid_filters" }>;
      ok: false;
    }>;

function routeCompilerError(
  code: "invalid_compiled_filter" | "invalid_filters",
): CompileStrategyCrustdataRoutesResult & { ok: false } {
  return Object.freeze({ error: Object.freeze({ code }), ok: false as const });
}

/**
 * Split one exact compilation into its retrieval routes. A named route keeps
 * the compiled root group restricted to its own child, conjoined with every
 * hard constraint; content without routes is one route over the whole filter.
 */
export async function compileStrategyCrustdataRoutes(
  command: Readonly<{
    compiled: CompiledStrategyCrustdataFilters;
    filters: StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3;
  }>,
): Promise<CompileStrategyCrustdataRoutesResult> {
  const compiled = parseCompiled(command.compiled);
  if (compiled === null) return routeCompilerError("invalid_compiled_filter");
  let retrievalRoutes: readonly StrategyRetrievalRouteV3[];
  if (compiled.compilerId === strategyCrustdataCompilerIdV3) {
    const normalized = normalizeStrategyFiltersV3(command.filters);
    if (!normalized.ok) return routeCompilerError("invalid_filters");
    retrievalRoutes = strategyRetrievalRoutesV3(normalized.value);
  } else {
    // Historical Filters have no named routes: one route over the whole root.
    retrievalRoutes = Object.freeze([
      Object.freeze({
        childId: null,
        intent: null,
        kind: "filtered" as const,
        ordinal: 0,
        share: 100,
        sort: strategyRouteDefaultSortV3,
      }),
    ]);
  }
  const [rootNode, ...hardNodes] = compiled.wireFilter.conditions;
  if (rootNode === undefined || !("conditions" in rootNode)) {
    return routeCompilerError("invalid_compiled_filter");
  }
  const named = retrievalRoutes.some((route) => route.childId !== null);
  if (named && rootNode.conditions.length !== retrievalRoutes.length) {
    return routeCompilerError("invalid_compiled_filter");
  }
  const routes: CompiledStrategyCrustdataRoute[] = [];
  for (const route of retrievalRoutes) {
    const childNode = rootNode.conditions[route.ordinal];
    const wireCandidate =
      route.childId === null
        ? compiled.wireFilter
        : {
            conditions: [
              { conditions: [childNode], op: rootNode.op },
              ...hardNodes,
            ],
            op: "and",
          };
    const parsedWire =
      strategyCrustdataWireFilterSchemaV3.safeParse(wireCandidate);
    if (childNode === undefined || !parsedWire.success) {
      return routeCompilerError("invalid_compiled_filter");
    }
    const wireFilter = freezeDeep(parsedWire.data);
    const base = {
      childId: route.childId,
      cohort:
        route.kind === "company_cohort"
          ? Object.freeze({
              companyQuery: route.companyQuery,
              employment: route.employment,
              leftWithinMonths: route.leftWithinMonths,
            })
          : null,
      filterHash: await sha256(
        canonicalFilterHashInput(
          compiled.asOfDateUtc,
          wireFilter,
          compiled.compilerId,
          compiled.mappingContractId,
        ),
      ),
      intent: route.intent,
      ordinal: route.ordinal,
      share: route.share,
      wireFilter,
    };
    routes.push(
      Object.freeze(
        route.kind === "ranked"
          ? { ...base, kind: "ranked" as const, query: route.query }
          : {
              ...base,
              kind: route.kind,
              sort: route.sort,
              sorts: sourcingCrustRouteSortWires[route.sort],
            },
      ),
    );
  }
  return Object.freeze({ ok: true as const, value: Object.freeze(routes) });
}

export type BuildStrategyCrustdataRouteRequestsResult =
  | Readonly<{
      ok: true;
      value: Readonly<{
        envelope: SourcingRunRoutesEnvelope;
        whole: PreparedStrategyCrustdataSearchRequest;
      }>;
    }>
  | Readonly<{
      error: Readonly<{
        code:
          | BuildStrategyCrustdataSearchRequestErrorCode
          | "invalid_routes"
          | "ranked_route_limit_exceeded"
          | "route_limit_below_minimum";
      }>;
      ok: false;
    }>;

/**
 * Freeze a Run's retrieval plan. The whole-Strategy request keeps the Run's
 * exclusions and identity; each route stores its own request without them and
 * pins the hash of exactly what it will dispatch once they are spliced back.
 */
export async function buildStrategyCrustdataRouteRequests(
  command: BuildStrategyCrustdataSearchRequestCommand &
    Readonly<{ routes: readonly CompiledStrategyCrustdataRoute[] }>,
): Promise<BuildStrategyCrustdataRouteRequestsResult> {
  const { routes, ...wholeCommand } = command;
  const whole = await buildStrategyCrustdataSearchRequest(wholeCommand);
  if (!whole.ok) return whole;
  if (!Array.isArray(routes) || routes.length < 1) {
    return Object.freeze({
      error: Object.freeze({ code: "invalid_routes" as const }),
      ok: false as const,
    });
  }
  // A ranked route never asks for more rows than the provider's relevance
  // window; the rest of the batch follows the shares of the other routes.
  const shares = routes.map((route) => route.share);
  const limits = allocateStrategyRouteLimits({
    batchSize: command.requestedBatchSize,
    maximumLimits: routes.map((route) =>
      route.kind === "ranked" ? sourcingRankedSearchRowMaximum : null,
    ),
    minimumLimit: sourcingRunPolicyV2.retrieval.routeLimitMinimum,
    shares,
  });
  if (limits === null) {
    const unbounded = allocateStrategyRouteLimits({
      batchSize: command.requestedBatchSize,
      minimumLimit: sourcingRunPolicyV2.retrieval.routeLimitMinimum,
      shares,
    });
    return Object.freeze({
      error: Object.freeze({
        code:
          unbounded === null
            ? ("route_limit_below_minimum" as const)
            : ("ranked_route_limit_exceeded" as const),
      }),
      ok: false as const,
    });
  }
  const exclusions =
    whole.value.request.post_processing?.exclude_profiles ?? [];
  const envelopeRoutes = [];
  for (const [index, route] of routes.entries()) {
    const limit = limits[index] ?? 0;
    const request =
      route.kind === "ranked"
        ? {
            fields: [
              ...whole.value.request.fields,
              sourcingRankedSearchFitField,
            ],
            filters: route.wireFilter,
            limit,
            mode: "exact",
            search: { mode: "hybrid", query: route.query },
          }
        : {
            fields: [...whole.value.request.fields],
            filters: route.wireFilter,
            limit,
            sorts: route.sorts,
          };
    const dispatched = {
      ...request,
      ...(exclusions.length === 0
        ? {}
        : { post_processing: { exclude_profiles: [...exclusions] } }),
    };
    let cohort = null;
    if (route.cohort !== null) {
      const companyRequest = compileStrategyCompanyCohortSearchRequest({
        asOfDateUtc: whole.value.asOfDateUtc,
        query: route.cohort.companyQuery,
      });
      if (!companyRequest.ok) {
        return Object.freeze({
          error: Object.freeze({ code: "invalid_routes" as const }),
          ok: false as const,
        });
      }
      cohort = {
        companyQuery: route.cohort.companyQuery,
        companyRequest: companyRequest.value,
        companyRequestHash: await sha256(
          canonicalStrategyJson({
            apiVersion: strategyCrustdataApiVersion,
            request: companyRequest.value,
          }),
        ),
        employment: route.cohort.employment,
        leftWithinMonths: route.cohort.leftWithinMonths,
      };
    }
    envelopeRoutes.push({
      childId: route.childId,
      cohort,
      filterHash: route.filterHash,
      intent: route.intent,
      kind: route.kind,
      limit,
      ordinal: route.ordinal,
      request,
      requestHash: await sha256(
        canonicalStrategyJson({
          apiVersion: strategyCrustdataApiVersion,
          compilerId: whole.value.compilerId,
          mappingContractId: whole.value.mappingContractId,
          request: dispatched,
        }),
      ),
      share: route.share,
      ...(route.kind === "ranked"
        ? { query: route.query }
        : { sort: route.sort }),
    });
  }
  const envelope = sourcingRunRoutesEnvelopeSchema.safeParse({
    excludedLinkedInProfileUrls: [...exclusions],
    requestedBatchSize: command.requestedBatchSize,
    routes: envelopeRoutes,
    schemaVersion: 1,
  });
  if (!envelope.success) {
    return Object.freeze({
      error: Object.freeze({ code: "invalid_routes" as const }),
      ok: false as const,
    });
  }
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      envelope: freezeDeep(envelope.data),
      whole: whole.value,
    }),
  });
}
