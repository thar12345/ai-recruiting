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

export const strategyFeedbackReviewMaximumInputs = 50 as const;
export const strategyFeedbackReviewWarningCodes = Object.freeze([
  "firm_constraint_changed",
  "limited_feedback_evidence",
] as const);
export type StrategyFeedbackReviewWarningCode =
  (typeof strategyFeedbackReviewWarningCodes)[number];

export type StrategyFeedbackReviewInput = Readonly<{
  feedbackEventId: string;
  kind: "client_pass" | "cpl_rejection" | "strategy_edit";
  occurredAt: string;
  reasonCode: string | null;
  reasonText: string | null;
  structuredFeedback: unknown;
}>;

export type StrategyFeedbackReviewProviderOutput = Readonly<{
  afterState: StrategyContentV2 | StrategyContentV3;
  changedBlocks: readonly StrategyContentBlock[];
  reason: string;
  schemaVersion: 1;
  sourceFeedbackEventIds: readonly string[];
  warnings: readonly Readonly<{
    code: StrategyFeedbackReviewWarningCode;
    message: string;
    requiresAcknowledgement: boolean;
  }>[];
}>;

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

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

/**
 * A proposal keeps its base's Filters contract: a V2 base yields a V2
 * after-state and a V3 base a V3 after-state.
 */
function compareProposedContent(baseContent: unknown, afterContent: unknown) {
  const version = record(record(baseContent)?.filters)?.schemaVersion;
  if (version === 3) {
    const base = normalizeStrategyContentV3(baseContent);
    const after = normalizeStrategyContentV3(afterContent);
    if (!base.ok || !after.ok) return null;
    const comparison = compareStrategyContentV3(base.value, after.value);
    return comparison.ok
      ? { after: after.value, base: base.value, comparison: comparison.value }
      : null;
  }
  const base = normalizeStrategyContentV2(baseContent);
  const after = normalizeStrategyContentV2(afterContent);
  if (!base.ok || !after.ok) return null;
  const comparison = compareStrategyContentV2(base.value, after.value);
  return comparison.ok
    ? { after: after.value, base: base.value, comparison: comparison.value }
    : null;
}

function baseContentIsSupported(baseContent: unknown): boolean {
  const version = record(record(baseContent)?.filters)?.schemaVersion;
  return version === 3
    ? normalizeStrategyContentV3(baseContent).ok
    : normalizeStrategyContentV2(baseContent).ok;
}

export type StrategyFeedbackReviewValidation =
  | Readonly<{
      kind: "no_change" | "strategy_changed";
      output: StrategyFeedbackReviewProviderOutput;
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

/** Validate the complete proposed state against the exact persisted input set. */
export function validateStrategyFeedbackReviewProposal(
  input: Readonly<{
    baseContent: unknown;
    feedbackInputs: readonly StrategyFeedbackReviewInput[];
  }>,
  outputInput: unknown,
): StrategyFeedbackReviewValidation {
  const raw = record(outputInput);
  if (
    !baseContentIsSupported(input.baseContent) ||
    raw === null ||
    !exactKeys(raw, [
      "afterState",
      "changedBlocks",
      "reason",
      "schemaVersion",
      "sourceFeedbackEventIds",
      "warnings",
    ]) ||
    raw.schemaVersion !== 1 ||
    canonicalText(raw.reason, 500) === null ||
    !Array.isArray(raw.changedBlocks) ||
    !Array.isArray(raw.sourceFeedbackEventIds) ||
    !Array.isArray(raw.warnings) ||
    raw.warnings.length > 10
  ) {
    return Object.freeze({ kind: "invalid", reason: "output_invalid" });
  }
  const compared = compareProposedContent(input.baseContent, raw.afterState);
  if (compared === null)
    return Object.freeze({ kind: "invalid", reason: "after_state_invalid" });
  const { after, base, comparison } = compared;
  if (
    raw.changedBlocks.length !== new Set(raw.changedBlocks).size ||
    raw.changedBlocks.some(
      (block) => block !== "filters" && block !== "criteria",
    ) ||
    canonicalStrategyJson(raw.changedBlocks) !==
      canonicalStrategyJson(comparison.changedBlocks)
  ) {
    return Object.freeze({
      kind: "invalid",
      reason: "changed_blocks_invalid",
    });
  }
  const allowed = new Set(
    input.feedbackInputs.map(({ feedbackEventId }) => feedbackEventId),
  );
  if (
    raw.sourceFeedbackEventIds.length < 1 ||
    raw.sourceFeedbackEventIds.length > strategyFeedbackReviewMaximumInputs ||
    raw.sourceFeedbackEventIds.length !==
      new Set(raw.sourceFeedbackEventIds).size ||
    raw.sourceFeedbackEventIds.some(
      (id) => typeof id !== "string" || !uuid.test(id) || !allowed.has(id),
    )
  ) {
    return Object.freeze({ kind: "invalid", reason: "sources_invalid" });
  }
  const warnings: Array<{
    code: StrategyFeedbackReviewWarningCode;
    message: string;
    requiresAcknowledgement: boolean;
  }> = [];
  for (const value of raw.warnings) {
    const warning = record(value);
    const message = warning && canonicalText(warning.message, 500);
    if (
      warning === null ||
      !exactKeys(warning, ["code", "message", "requiresAcknowledgement"]) ||
      typeof warning.code !== "string" ||
      !strategyFeedbackReviewWarningCodes.includes(
        warning.code as StrategyFeedbackReviewWarningCode,
      ) ||
      message === null ||
      typeof warning.requiresAcknowledgement !== "boolean"
    ) {
      return Object.freeze({ kind: "invalid", reason: "output_invalid" });
    }
    warnings.push({
      code: warning.code as StrategyFeedbackReviewWarningCode,
      message,
      requiresAcknowledgement: warning.requiresAcknowledgement,
    });
  }
  const hardChanged =
    canonicalStrategyJson(base.filters.hardConstraints) !==
    canonicalStrategyJson(after.filters.hardConstraints);
  if (
    hardChanged &&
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
    afterState: after,
    changedBlocks: Object.freeze(
      comparison.changedBlocks as readonly StrategyContentBlock[],
    ),
    reason: raw.reason as string,
    schemaVersion: 1 as const,
    sourceFeedbackEventIds: Object.freeze([
      ...raw.sourceFeedbackEventIds,
    ] as string[]),
    warnings: Object.freeze(warnings.map((warning) => Object.freeze(warning))),
  });
  return Object.freeze({
    kind:
      comparison.changedBlocks.length === 0
        ? ("no_change" as const)
        : ("strategy_changed" as const),
    output,
  });
}
