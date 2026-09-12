import {
  canonicalStrategyJson,
  compareStrategyContentV2,
  compareStrategyContentV3,
  normalizeStrategyContentV2,
  normalizeStrategyContentV3,
  type StrategyContentBlock,
  type StrategyContentV2,
  type StrategyContentV3,
} from "./strategy.ts";

function filtersSchemaVersionOf(content: unknown): unknown {
  if (typeof content !== "object" || content === null) return undefined;
  const filters = (content as { filters?: unknown }).filters;
  return typeof filters === "object" && filters !== null
    ? (filters as { schemaVersion?: unknown }).schemaVersion
    : undefined;
}

/** A proposal keeps its base's Filters contract (V2 or V3). */
function compareProposedContent(baseContent: unknown, afterContent: unknown) {
  if (filtersSchemaVersionOf(baseContent) === 3) {
    const base = normalizeStrategyContentV3(baseContent);
    const after = normalizeStrategyContentV3(afterContent);
    if (!base.ok) return "base_invalid" as const;
    if (!after.ok) return null;
    const comparison = compareStrategyContentV3(base.value, after.value);
    return comparison.ok
      ? { after: after.value, base: base.value, comparison: comparison.value }
      : null;
  }
  const base = normalizeStrategyContentV2(baseContent);
  const after = normalizeStrategyContentV2(afterContent);
  if (!base.ok) return "base_invalid" as const;
  if (!after.ok) return null;
  const comparison = compareStrategyContentV2(base.value, after.value);
  return comparison.ok
    ? { after: after.value, base: base.value, comparison: comparison.value }
    : null;
}

export const strategyExpansionQualifiedThreshold = 20 as const;
export const strategyExpansionMinimumEvidenceCoverage = 0.5 as const;
export const strategyExpansionMaximumSourceReferences = 20 as const;

export type StrategyExpansionTriggerInput = Readonly<{
  countsChecksum: string;
  eligibleCount: number;
  isLatestCompletion: boolean;
  medianEvidenceCoverage: number | null;
  qualifiedCount: number;
  runSource: "candidate_csv" | "crust_search" | "linkedin_url_import";
  scoringPendingCount: number;
  scoringProcessingCount: number;
  terminalStatus: "cancelled" | "completed" | "failed";
}>;

export type StrategyExpansionTrigger =
  | Readonly<{
      kind: "eligible";
      qualifiedCount: number;
    }>
  | Readonly<{
      kind: "evidence_limited";
      qualifiedCount: number;
      reason: "coverage_below_minimum" | "no_eligible_signal";
    }>
  | Readonly<{
      kind: "not_eligible";
      reason:
        | "completion_stale"
        | "enough_qualified_candidates"
        | "import_run"
        | "invalid_counts"
        | "scoring_incomplete"
        | "run_not_successful";
    }>;

const checksumPattern = /^[0-9a-f]{64}$/u;

/** Decide from one immutable completion revision; never infer from live rows. */
export function evaluateStrategyExpansionTrigger(
  input: StrategyExpansionTriggerInput,
): StrategyExpansionTrigger {
  if (
    !checksumPattern.test(input.countsChecksum) ||
    !Number.isSafeInteger(input.eligibleCount) ||
    input.eligibleCount < 0 ||
    !Number.isSafeInteger(input.qualifiedCount) ||
    input.qualifiedCount < 0 ||
    input.qualifiedCount > input.eligibleCount ||
    !Number.isSafeInteger(input.scoringPendingCount) ||
    input.scoringPendingCount < 0 ||
    !Number.isSafeInteger(input.scoringProcessingCount) ||
    input.scoringProcessingCount < 0 ||
    (input.medianEvidenceCoverage !== null &&
      (!Number.isFinite(input.medianEvidenceCoverage) ||
        input.medianEvidenceCoverage < 0 ||
        input.medianEvidenceCoverage > 1))
  ) {
    return Object.freeze({ kind: "not_eligible", reason: "invalid_counts" });
  }
  if (input.runSource !== "crust_search") {
    return Object.freeze({ kind: "not_eligible", reason: "import_run" });
  }
  if (input.terminalStatus !== "completed") {
    return Object.freeze({
      kind: "not_eligible",
      reason: "run_not_successful",
    });
  }
  if (!input.isLatestCompletion) {
    return Object.freeze({ kind: "not_eligible", reason: "completion_stale" });
  }
  if (input.scoringPendingCount > 0 || input.scoringProcessingCount > 0) {
    return Object.freeze({
      kind: "not_eligible",
      reason: "scoring_incomplete",
    });
  }
  if (input.qualifiedCount >= strategyExpansionQualifiedThreshold) {
    return Object.freeze({
      kind: "not_eligible",
      reason: "enough_qualified_candidates",
    });
  }
  if (input.eligibleCount === 0 || input.medianEvidenceCoverage === null) {
    return Object.freeze({
      kind: "evidence_limited",
      qualifiedCount: input.qualifiedCount,
      reason: "no_eligible_signal",
    });
  }
  if (input.medianEvidenceCoverage < strategyExpansionMinimumEvidenceCoverage) {
    return Object.freeze({
      kind: "evidence_limited",
      qualifiedCount: input.qualifiedCount,
      reason: "coverage_below_minimum",
    });
  }
  return Object.freeze({
    kind: "eligible",
    qualifiedCount: input.qualifiedCount,
  });
}

export const strategyExpansionSourceKinds = Object.freeze([
  "aggregate",
  "company_brain",
  "role_brain",
  "strategy",
] as const);
export type StrategyExpansionSourceKind =
  (typeof strategyExpansionSourceKinds)[number];

export const strategyExpansionWarningCodes = Object.freeze([
  "firm_constraint_changed",
  "limited_recall_expected",
] as const);
export type StrategyExpansionWarningCode =
  (typeof strategyExpansionWarningCodes)[number];

export type StrategyExpansionProviderOutput = Readonly<{
  afterState: StrategyContentV2 | StrategyContentV3;
  changedBlocks: readonly StrategyContentBlock[];
  reason: string;
  schemaVersion: 1;
  sourceReferences: readonly Readonly<{
    sourceKey: string;
    sourceKind: StrategyExpansionSourceKind;
  }>[];
  warnings: readonly Readonly<{
    code: StrategyExpansionWarningCode;
    message: string;
    requiresAcknowledgement: boolean;
  }>[];
}>;

export type StrategyExpansionProposalValidation =
  | Readonly<{
      kind: "no_change";
      output: StrategyExpansionProviderOutput;
    }>
  | Readonly<{
      firmConstraintChanged: boolean;
      kind: "proposed_change";
      output: StrategyExpansionProviderOutput;
    }>
  | Readonly<{
      kind: "invalid";
      reason:
        | "after_state_invalid"
        | "changed_blocks_invalid"
        | "firm_constraint_warning_required"
        | "output_invalid"
        | "sources_invalid";
    }>;

export type StrategyExpansionGroundingInput = Readonly<{
  aggregates: unknown;
  baseContent: unknown;
  companyBrain: unknown;
  roleBrain: unknown;
}>;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function canonicalText(value: unknown, maximum: number): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFC").trim().replace(/\s+/gu, " ");
  return normalized === value &&
    normalized.length > 0 &&
    [...normalized].length <= maximum &&
    !/[\p{Cc}\p{Cs}]/u.test(normalized)
    ? normalized
    : null;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function collectStableKeys(value: unknown, keys: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectStableKeys(item, keys);
    return;
  }
  const item = record(value);
  if (item === null) return;
  if (typeof item.id === "string") keys.add(item.id);
  for (const nested of Object.values(item)) collectStableKeys(nested, keys);
}

function brainKeys(value: unknown): Set<string> {
  const keys = new Set<string>();
  if (!Array.isArray(value)) return keys;
  for (const itemValue of value) {
    const item = record(itemValue);
    if (typeof item?.key === "string") keys.add(item.key);
  }
  return keys;
}

/** Validate a complete, compiler-ready after-state and its visible rationale. */
export function validateStrategyExpansionProposal(
  groundingInput: StrategyExpansionGroundingInput,
  outputInput: unknown,
): StrategyExpansionProposalValidation {
  const raw = record(outputInput);
  const baseSupported =
    filtersSchemaVersionOf(groundingInput.baseContent) === 3
      ? normalizeStrategyContentV3(groundingInput.baseContent).ok
      : normalizeStrategyContentV2(groundingInput.baseContent).ok;
  if (
    !baseSupported ||
    raw === null ||
    !exactKeys(raw, [
      "afterState",
      "changedBlocks",
      "reason",
      "schemaVersion",
      "sourceReferences",
      "warnings",
    ]) ||
    raw.schemaVersion !== 1 ||
    canonicalText(raw.reason, 500) === null ||
    !Array.isArray(raw.changedBlocks) ||
    !Array.isArray(raw.sourceReferences) ||
    !Array.isArray(raw.warnings)
  ) {
    return Object.freeze({ kind: "invalid", reason: "output_invalid" });
  }
  const compared = compareProposedContent(
    groundingInput.baseContent,
    raw.afterState,
  );
  if (compared === null || compared === "base_invalid") {
    return Object.freeze({ kind: "invalid", reason: "after_state_invalid" });
  }
  const base = { value: compared.base };
  const after = { value: compared.after };
  const comparison = { value: compared.comparison };
  const changedBlocks = raw.changedBlocks;
  if (
    changedBlocks.length !== new Set(changedBlocks).size ||
    changedBlocks.some(
      (block) => block !== "filters" && block !== "criteria",
    ) ||
    canonicalStrategyJson(changedBlocks) !==
      canonicalStrategyJson(comparison.value.changedBlocks)
  ) {
    return Object.freeze({
      kind: "invalid",
      reason: "changed_blocks_invalid",
    });
  }
  if (
    raw.sourceReferences.length < 1 ||
    raw.sourceReferences.length > strategyExpansionMaximumSourceReferences
  ) {
    return Object.freeze({ kind: "invalid", reason: "sources_invalid" });
  }
  const sourceIdentities = new Set<string>();
  const aggregateRecord = record(groundingInput.aggregates);
  const strategyKeys = new Set<string>();
  collectStableKeys(base.value, strategyKeys);
  const allowedSources: Readonly<
    Record<StrategyExpansionSourceKind, ReadonlySet<string>>
  > = {
    aggregate: new Set(
      aggregateRecord === null ? [] : Object.keys(aggregateRecord),
    ),
    company_brain: brainKeys(groundingInput.companyBrain),
    role_brain: brainKeys(groundingInput.roleBrain),
    strategy: strategyKeys,
  };
  const sourceReferences: Array<{
    sourceKey: string;
    sourceKind: StrategyExpansionSourceKind;
  }> = [];
  for (const sourceInput of raw.sourceReferences) {
    const source = record(sourceInput);
    const sourceKey = source && canonicalText(source.sourceKey, 200);
    if (
      source === null ||
      !exactKeys(source, ["sourceKey", "sourceKind"]) ||
      sourceKey === null ||
      typeof source.sourceKind !== "string" ||
      !strategyExpansionSourceKinds.includes(
        source.sourceKind as StrategyExpansionSourceKind,
      ) ||
      !allowedSources[source.sourceKind as StrategyExpansionSourceKind].has(
        sourceKey,
      )
    ) {
      return Object.freeze({ kind: "invalid", reason: "sources_invalid" });
    }
    const identity = `${source.sourceKind}\u0000${sourceKey}`;
    if (sourceIdentities.has(identity)) {
      return Object.freeze({ kind: "invalid", reason: "sources_invalid" });
    }
    sourceIdentities.add(identity);
    sourceReferences.push({
      sourceKey,
      sourceKind: source.sourceKind as StrategyExpansionSourceKind,
    });
  }
  const warnings: Array<{
    code: StrategyExpansionWarningCode;
    message: string;
    requiresAcknowledgement: boolean;
  }> = [];
  for (const warningInput of raw.warnings) {
    const warning = record(warningInput);
    const message = warning && canonicalText(warning.message, 500);
    if (
      warning === null ||
      !exactKeys(warning, ["code", "message", "requiresAcknowledgement"]) ||
      message === null ||
      typeof warning.code !== "string" ||
      !strategyExpansionWarningCodes.includes(
        warning.code as StrategyExpansionWarningCode,
      ) ||
      typeof warning.requiresAcknowledgement !== "boolean"
    ) {
      return Object.freeze({ kind: "invalid", reason: "output_invalid" });
    }
    warnings.push({
      code: warning.code as StrategyExpansionWarningCode,
      message,
      requiresAcknowledgement: warning.requiresAcknowledgement,
    });
  }
  const firmConstraintChanged =
    canonicalStrategyJson(base.value.filters.hardConstraints) !==
    canonicalStrategyJson(after.value.filters.hardConstraints);
  if (
    firmConstraintChanged &&
    !warnings.some(
      (warning) =>
        warning.code === "firm_constraint_changed" &&
        warning.requiresAcknowledgement,
    )
  ) {
    return Object.freeze({
      kind: "invalid",
      reason: "firm_constraint_warning_required",
    });
  }
  const output = Object.freeze({
    afterState: after.value,
    changedBlocks: Object.freeze(
      comparison.value.changedBlocks as readonly StrategyContentBlock[],
    ),
    reason: raw.reason as string,
    schemaVersion: 1 as const,
    sourceReferences: Object.freeze(
      sourceReferences.map((source) => Object.freeze(source)),
    ),
    warnings: Object.freeze(warnings.map((warning) => Object.freeze(warning))),
  });
  return comparison.value.changedBlocks.length === 0
    ? Object.freeze({ kind: "no_change" as const, output })
    : Object.freeze({
        firmConstraintChanged,
        kind: "proposed_change" as const,
        output,
      });
}
