import {
  canonicalStrategyJson,
  normalizeStrategyAgentMemberMessage,
  strategyAgentAssistantMessageMaximumCodePoints,
  strategyAgentInputMaximumCodePoints,
  strategyAgentInputMaximumMessageCount,
  strategyAgentInputMaximumStrategyVersionCount,
  strategyAgentInputMaximumUtf8Bytes,
  type StrategyContentBlock,
  type StrategyContentSourceKindV1,
  type StrategyCriteriaV1,
  type StrategyFiltersV1,
  type StrategyFiltersV2,
  type StrategyFiltersV3,
  type StrategyValidationResult,
} from "./strategy.ts";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;
const keyPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const disallowedTextPattern = /[\p{Cc}\p{Cs}]/u;

export type StrategyAgentAssistantKind =
  | "grounded_explanation"
  | "out_of_scope_refusal"
  | "proposed_change"
  | "pushback_warning";

export type StrategyAgentRefusalTopic =
  | "candidate_or_sourcing_execution"
  | "feedback_corpus_analysis"
  | "outreach_or_messaging"
  | "pipeline_performance"
  | "rejection_diagnosis"
  | "unrelated";

export type StrategyAgentHistoryMessageSourceV1 = Readonly<{
  claimKey: string;
  contentChecksum: string;
  sourceKey: string;
  sourceKind:
    | "company_brain_item"
    | "member_message"
    | "role_brain_item"
    | "strategy_item";
  sourceOrdinal: number;
}>;

export type StrategyAgentHistoryMessageV1 = Readonly<{
  aiRunId: string | null;
  assistantKind: StrategyAgentAssistantKind | null;
  content: string;
  id: string;
  memberId: string | null;
  messageRole: "assistant" | "member";
  refusalTopic: StrategyAgentRefusalTopic | null;
  sequenceNumber: number;
  sources: readonly StrategyAgentHistoryMessageSourceV1[];
  warningCode: "brain_contradiction" | null;
}>;

export type StrategyAgentHistoryVersionSourceV1 = Readonly<{
  block: StrategyContentBlock;
  contentChecksum: string;
  itemKey: string;
  sourceKey: string;
  sourceKind: StrategyContentSourceKindV1;
  sourceOrdinal: number;
}>;

export type StrategyCanonicalJsonValue =
  | boolean
  | null
  | number
  | string
  | readonly StrategyCanonicalJsonValue[]
  | Readonly<{ [key: string]: StrategyCanonicalJsonValue }>;

export type StrategyAgentHistoryVersionV1 = Readonly<{
  contentChecksum: string | null;
  createdByMemberId: string | null;
  creationChannel:
    "agent_confirmed" | "brain_generation" | "direct_edit" | null;
  groundingChecksum: string | null;
  id: string;
  initiatedByMemberId: string | null;
  changeReason: string | null;
  parentVersionId: string | null;
  readableDiff: StrategyCanonicalJsonValue;
  sources: readonly StrategyAgentHistoryVersionSourceV1[];
  versionNumber: number;
}>;

export type StrategyAgentHistoryManifestV1 = Readonly<{
  conversationId: string;
  messageHistoryThroughSequenceNumber: number;
  messages: readonly StrategyAgentHistoryMessageV1[];
  schemaVersion: 1;
  strategyHistoryThroughVersionNumber: number;
  strategyId: string;
  strategyVersions: readonly StrategyAgentHistoryVersionV1[];
}>;

export type StrategyAgentInputMeasurement = Readonly<{
  canonicalCodePointCount: number;
  canonicalJson: string;
  canonicalUtf8ByteCount: number;
  messageCount: number;
  strategyVersionCount: number;
  withinBounds: boolean;
}>;

export type StrategyProposalReadableDiffV1 = Readonly<{
  changedBlocks: readonly StrategyContentBlock[];
  schemaVersion: 1;
}>;

export type StrategyChangeProposalChecksumInputV1 = Readonly<{
  baseContentChecksum: string;
  baseGroundingChecksum: string;
  baseStrategyLockVersion: number;
  baseStrategyVersionId: string;
  changedBlocks: readonly StrategyContentBlock[];
  criteria: StrategyCriteriaV1 | null;
  diffChecksum: string;
  filters: StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3 | null;
  memberMessageId: string;
  requiresWarningAcknowledgement: boolean;
  schemaVersion: 1;
  strategyId: string;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sorted = [...expected].sort();
  return (
    actual.length === sorted.length &&
    actual.every((key, index) => key === sorted[index])
  );
}

function invalidHistory<T>(path: string): StrategyValidationResult<T> {
  return Object.freeze({
    error: Object.freeze({
      code: "strategy_agent_history_invalid" as const,
      kind: "validation" as const,
      path,
    }),
    ok: false as const,
  });
}

function canonicalText(value: unknown, maximum: number): string | null {
  return typeof value === "string" &&
    value.length > 0 &&
    value.trim() === value &&
    value.normalize("NFC") === value &&
    [...value].length <= maximum &&
    !disallowedTextPattern.test(value)
    ? value
    : null;
}

function nullableUuid(value: unknown): string | null | undefined {
  return value === null
    ? null
    : typeof value === "string" && uuidPattern.test(value)
      ? value
      : undefined;
}

function nullableChecksum(value: unknown): string | null | undefined {
  return value === null
    ? null
    : typeof value === "string" && checksumPattern.test(value)
      ? value
      : undefined;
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

function jsonValue(value: unknown): StrategyCanonicalJsonValue | undefined {
  try {
    canonicalStrategyJson(value);
    return value as StrategyCanonicalJsonValue;
  } catch {
    return undefined;
  }
}

function normalizeMessageSources(
  input: unknown,
): readonly StrategyAgentHistoryMessageSourceV1[] | null {
  if (!Array.isArray(input) || input.length > 200) return null;
  const sources: StrategyAgentHistoryMessageSourceV1[] = [];
  for (const raw of input) {
    if (
      !isRecord(raw) ||
      !hasExactKeys(raw, [
        "claimKey",
        "contentChecksum",
        "sourceKey",
        "sourceKind",
        "sourceOrdinal",
      ]) ||
      typeof raw.claimKey !== "string" ||
      !keyPattern.test(raw.claimKey) ||
      typeof raw.contentChecksum !== "string" ||
      !checksumPattern.test(raw.contentChecksum) ||
      canonicalText(raw.sourceKey, 200) === null ||
      (raw.sourceKind !== "company_brain_item" &&
        raw.sourceKind !== "member_message" &&
        raw.sourceKind !== "role_brain_item" &&
        raw.sourceKind !== "strategy_item") ||
      !Number.isSafeInteger(raw.sourceOrdinal) ||
      (raw.sourceOrdinal as number) < 0 ||
      (raw.sourceOrdinal as number) >= 100
    ) {
      return null;
    }
    sources.push(
      Object.freeze({
        claimKey: raw.claimKey,
        contentChecksum: raw.contentChecksum,
        sourceKey: raw.sourceKey as string,
        sourceKind: raw.sourceKind,
        sourceOrdinal: raw.sourceOrdinal as number,
      }),
    );
  }
  const nextOrdinal = new Map<string, number>();
  const identities = new Set<string>();
  let prior: StrategyAgentHistoryMessageSourceV1 | undefined;
  for (const source of sources) {
    const expected = nextOrdinal.get(source.claimKey) ?? 0;
    const identity = `${source.claimKey}\u0000${source.sourceOrdinal}`;
    if (
      source.sourceOrdinal !== expected ||
      identities.has(identity) ||
      (prior !== undefined &&
        (compareUtf8(prior.claimKey, source.claimKey) > 0 ||
          (prior.claimKey === source.claimKey &&
            prior.sourceOrdinal >= source.sourceOrdinal)))
    ) {
      return null;
    }
    nextOrdinal.set(source.claimKey, expected + 1);
    identities.add(identity);
    prior = source;
  }
  return Object.freeze(sources);
}

function normalizeHistoryMessage(
  value: unknown,
): StrategyAgentHistoryMessageV1 | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      "aiRunId",
      "assistantKind",
      "content",
      "id",
      "memberId",
      "messageRole",
      "refusalTopic",
      "sequenceNumber",
      "sources",
      "warningCode",
    ]) ||
    typeof value.id !== "string" ||
    !uuidPattern.test(value.id) ||
    !Number.isSafeInteger(value.sequenceNumber) ||
    (value.sequenceNumber as number) < 1 ||
    (value.messageRole !== "assistant" && value.messageRole !== "member")
  ) {
    return null;
  }
  const aiRunId = nullableUuid(value.aiRunId);
  const memberId = nullableUuid(value.memberId);
  const sources = normalizeMessageSources(value.sources);
  if (aiRunId === undefined || memberId === undefined || sources === null) {
    return null;
  }
  if (value.messageRole === "member") {
    const content = normalizeStrategyAgentMemberMessage(value.content);
    if (
      content === null ||
      content !== value.content ||
      aiRunId !== null ||
      memberId === null ||
      value.assistantKind !== null ||
      value.refusalTopic !== null ||
      value.warningCode !== null ||
      sources.length !== 0
    ) {
      return null;
    }
    return Object.freeze({
      aiRunId,
      assistantKind: null,
      content,
      id: value.id,
      memberId,
      messageRole: value.messageRole,
      refusalTopic: null,
      sequenceNumber: value.sequenceNumber as number,
      sources,
      warningCode: null,
    });
  }
  const content = canonicalText(
    value.content,
    strategyAgentAssistantMessageMaximumCodePoints,
  );
  const assistantKind = value.assistantKind;
  const validAssistantKind =
    assistantKind === "grounded_explanation" ||
    assistantKind === "out_of_scope_refusal" ||
    assistantKind === "proposed_change" ||
    assistantKind === "pushback_warning";
  const validRefusalTopic =
    value.refusalTopic === "candidate_or_sourcing_execution" ||
    value.refusalTopic === "feedback_corpus_analysis" ||
    value.refusalTopic === "outreach_or_messaging" ||
    value.refusalTopic === "pipeline_performance" ||
    value.refusalTopic === "rejection_diagnosis" ||
    value.refusalTopic === "unrelated";
  if (
    content === null ||
    aiRunId === null ||
    memberId !== null ||
    !validAssistantKind ||
    (assistantKind === "out_of_scope_refusal") !== validRefusalTopic ||
    (assistantKind === "pushback_warning") !==
      (value.warningCode === "brain_contradiction") ||
    (assistantKind === "out_of_scope_refusal"
      ? sources.length !== 0
      : sources.length === 0)
  ) {
    return null;
  }
  return Object.freeze({
    aiRunId,
    assistantKind,
    content,
    id: value.id,
    memberId,
    messageRole: value.messageRole,
    refusalTopic:
      assistantKind === "out_of_scope_refusal"
        ? (value.refusalTopic as StrategyAgentRefusalTopic)
        : null,
    sequenceNumber: value.sequenceNumber as number,
    sources,
    warningCode:
      assistantKind === "pushback_warning" ? "brain_contradiction" : null,
  });
}

function normalizeVersionSources(
  input: unknown,
): readonly StrategyAgentHistoryVersionSourceV1[] | null {
  if (!Array.isArray(input) || input.length > 1_200) return null;
  const sources: StrategyAgentHistoryVersionSourceV1[] = [];
  for (const raw of input) {
    if (
      !isRecord(raw) ||
      !hasExactKeys(raw, [
        "block",
        "contentChecksum",
        "itemKey",
        "sourceKey",
        "sourceKind",
        "sourceOrdinal",
      ]) ||
      (raw.block !== "filters" && raw.block !== "criteria") ||
      typeof raw.itemKey !== "string" ||
      !keyPattern.test(raw.itemKey) ||
      canonicalText(raw.sourceKey, 200) === null ||
      typeof raw.contentChecksum !== "string" ||
      !checksumPattern.test(raw.contentChecksum) ||
      (raw.sourceKind !== "company_brain_item" &&
        raw.sourceKind !== "human_reason" &&
        raw.sourceKind !== "member_message" &&
        raw.sourceKind !== "role_brain_item") ||
      !Number.isSafeInteger(raw.sourceOrdinal) ||
      (raw.sourceOrdinal as number) < 0 ||
      (raw.sourceOrdinal as number) >= 20
    ) {
      return null;
    }
    sources.push(
      Object.freeze({
        block: raw.block,
        contentChecksum: raw.contentChecksum,
        itemKey: raw.itemKey,
        sourceKey: raw.sourceKey as string,
        sourceKind: raw.sourceKind,
        sourceOrdinal: raw.sourceOrdinal as number,
      }),
    );
  }
  const nextOrdinal = new Map<string, number>();
  let prior: StrategyAgentHistoryVersionSourceV1 | undefined;
  for (const source of sources) {
    const identity = `${source.block}\u0000${source.itemKey}`;
    const expected = nextOrdinal.get(identity) ?? 0;
    const blockOrder = source.block === "filters" ? 0 : 1;
    const priorBlockOrder = prior?.block === "filters" ? 0 : 1;
    if (
      source.sourceOrdinal !== expected ||
      (prior !== undefined &&
        (priorBlockOrder > blockOrder ||
          (prior.block === source.block &&
            (compareUtf8(prior.itemKey, source.itemKey) > 0 ||
              (prior.itemKey === source.itemKey &&
                prior.sourceOrdinal >= source.sourceOrdinal)))))
    ) {
      return null;
    }
    nextOrdinal.set(identity, expected + 1);
    prior = source;
  }
  return Object.freeze(sources);
}

function normalizeHistoryVersion(
  value: unknown,
): StrategyAgentHistoryVersionV1 | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      "changeReason",
      "contentChecksum",
      "createdByMemberId",
      "creationChannel",
      "groundingChecksum",
      "id",
      "initiatedByMemberId",
      "parentVersionId",
      "readableDiff",
      "sources",
      "versionNumber",
    ]) ||
    typeof value.id !== "string" ||
    !uuidPattern.test(value.id) ||
    !Number.isSafeInteger(value.versionNumber) ||
    (value.versionNumber as number) < 1
  ) {
    return null;
  }
  const parentVersionId = nullableUuid(value.parentVersionId);
  const initiatedByMemberId = nullableUuid(value.initiatedByMemberId);
  const createdByMemberId = nullableUuid(value.createdByMemberId);
  const contentChecksum = nullableChecksum(value.contentChecksum);
  const groundingChecksum = nullableChecksum(value.groundingChecksum);
  const readableDiff = jsonValue(value.readableDiff);
  const sources = normalizeVersionSources(value.sources);
  const changeReason =
    value.changeReason === null
      ? null
      : normalizeStrategyAgentMemberMessage(value.changeReason);
  if (
    parentVersionId === undefined ||
    initiatedByMemberId === undefined ||
    createdByMemberId === undefined ||
    contentChecksum === undefined ||
    groundingChecksum === undefined ||
    readableDiff === undefined ||
    sources === null ||
    changeReason !== value.changeReason ||
    (value.creationChannel !== null &&
      value.creationChannel !== "agent_confirmed" &&
      value.creationChannel !== "brain_generation" &&
      value.creationChannel !== "direct_edit")
  ) {
    return null;
  }
  return Object.freeze({
    changeReason,
    contentChecksum,
    createdByMemberId,
    creationChannel: value.creationChannel,
    groundingChecksum,
    id: value.id,
    initiatedByMemberId,
    parentVersionId,
    readableDiff,
    sources,
    versionNumber: value.versionNumber as number,
  });
}

export function normalizeStrategyAgentHistoryManifestV1(
  input: unknown,
): StrategyValidationResult<StrategyAgentHistoryManifestV1> {
  if (
    !isRecord(input) ||
    !hasExactKeys(input, [
      "conversationId",
      "messageHistoryThroughSequenceNumber",
      "messages",
      "schemaVersion",
      "strategyHistoryThroughVersionNumber",
      "strategyId",
      "strategyVersions",
    ]) ||
    input.schemaVersion !== 1 ||
    typeof input.conversationId !== "string" ||
    !uuidPattern.test(input.conversationId) ||
    typeof input.strategyId !== "string" ||
    !uuidPattern.test(input.strategyId) ||
    !Array.isArray(input.messages) ||
    input.messages.length < 1 ||
    input.messages.length > strategyAgentInputMaximumMessageCount ||
    !Array.isArray(input.strategyVersions) ||
    input.strategyVersions.length < 1 ||
    input.strategyVersions.length >
      strategyAgentInputMaximumStrategyVersionCount
  ) {
    return invalidHistory("history");
  }
  const messages: StrategyAgentHistoryMessageV1[] = [];
  for (const [index, raw] of input.messages.entries()) {
    const message = normalizeHistoryMessage(raw);
    if (message === null || message.sequenceNumber !== index + 1) {
      return invalidHistory(`history.messages.${index}`);
    }
    messages.push(message);
  }
  const strategyVersions: StrategyAgentHistoryVersionV1[] = [];
  for (const [index, raw] of input.strategyVersions.entries()) {
    const version = normalizeHistoryVersion(raw);
    if (version === null || version.versionNumber !== index + 1) {
      return invalidHistory(`history.strategyVersions.${index}`);
    }
    strategyVersions.push(version);
  }
  if (
    input.messageHistoryThroughSequenceNumber !== messages.length ||
    input.strategyHistoryThroughVersionNumber !== strategyVersions.length
  ) {
    return invalidHistory("history.cutoffs");
  }
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      conversationId: input.conversationId,
      messageHistoryThroughSequenceNumber: messages.length,
      messages: Object.freeze(messages),
      schemaVersion: 1 as const,
      strategyHistoryThroughVersionNumber: strategyVersions.length,
      strategyId: input.strategyId,
      strategyVersions: Object.freeze(strategyVersions),
    }),
  });
}

export function canonicalStrategyAgentHistoryJson(
  input: StrategyAgentHistoryManifestV1,
): string {
  const normalized = normalizeStrategyAgentHistoryManifestV1(input);
  if (!normalized.ok) throw new TypeError(normalized.error.code);
  return canonicalStrategyJson(normalized.value);
}

async function sha256(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function checksumStrategyAgentHistoryV1(
  input: StrategyAgentHistoryManifestV1,
): Promise<string> {
  return sha256(canonicalStrategyAgentHistoryJson(input));
}

/** Hash the exact prompt-free, count-free Strategy-agent business envelope. */
export async function checksumStrategyAgentBusinessDataEnvelope(
  input: unknown,
): Promise<string> {
  return sha256(canonicalStrategyJson(input));
}

/** Measure the canonical private business-data envelope without truncating it. */
export function measureStrategyAgentInput(
  input: unknown,
  counts: Readonly<{ messageCount: number; strategyVersionCount: number }>,
): StrategyAgentInputMeasurement {
  const canonicalJson = canonicalStrategyJson(input);
  const canonicalCodePointCount = [...canonicalJson].length;
  const canonicalUtf8ByteCount = new TextEncoder().encode(canonicalJson).length;
  const validCounts =
    Number.isSafeInteger(counts.messageCount) &&
    counts.messageCount >= 1 &&
    counts.messageCount <= strategyAgentInputMaximumMessageCount &&
    Number.isSafeInteger(counts.strategyVersionCount) &&
    counts.strategyVersionCount >= 1 &&
    counts.strategyVersionCount <=
      strategyAgentInputMaximumStrategyVersionCount;
  return Object.freeze({
    canonicalCodePointCount,
    canonicalJson,
    canonicalUtf8ByteCount,
    messageCount: counts.messageCount,
    strategyVersionCount: counts.strategyVersionCount,
    withinBounds:
      validCounts &&
      canonicalCodePointCount <= strategyAgentInputMaximumCodePoints &&
      canonicalUtf8ByteCount <= strategyAgentInputMaximumUtf8Bytes,
  });
}

export async function checksumStrategyProposalDiffV1(
  readableDiff: StrategyProposalReadableDiffV1,
): Promise<string> {
  const canonicalBlocks = (["filters", "criteria"] as const).filter((block) =>
    readableDiff.changedBlocks.includes(block),
  );
  if (
    readableDiff.schemaVersion !== 1 ||
    readableDiff.changedBlocks.length < 1 ||
    readableDiff.changedBlocks.length > 2 ||
    canonicalBlocks.length !== readableDiff.changedBlocks.length ||
    readableDiff.changedBlocks.some(
      (block, index) => block !== canonicalBlocks[index],
    )
  ) {
    throw new TypeError("strategy_proposal_invalid");
  }
  return sha256(canonicalStrategyJson(readableDiff));
}

export function canonicalStrategyChangeProposalJsonV1(
  input: StrategyChangeProposalChecksumInputV1,
): string {
  const changedBlocks = ["filters", "criteria"].filter((block) =>
    input.changedBlocks.includes(block as StrategyContentBlock),
  ) as StrategyContentBlock[];
  if (
    input.schemaVersion !== 1 ||
    !uuidPattern.test(input.strategyId) ||
    !uuidPattern.test(input.baseStrategyVersionId) ||
    !uuidPattern.test(input.memberMessageId) ||
    !checksumPattern.test(input.baseContentChecksum) ||
    !checksumPattern.test(input.baseGroundingChecksum) ||
    !checksumPattern.test(input.diffChecksum) ||
    !Number.isSafeInteger(input.baseStrategyLockVersion) ||
    input.baseStrategyLockVersion < 0 ||
    input.changedBlocks.length < 1 ||
    input.changedBlocks.length > 2 ||
    changedBlocks.length !== input.changedBlocks.length ||
    changedBlocks.some(
      (block, index) => block !== input.changedBlocks[index],
    ) ||
    changedBlocks.includes("filters") !== (input.filters !== null) ||
    changedBlocks.includes("criteria") !== (input.criteria !== null) ||
    typeof input.requiresWarningAcknowledgement !== "boolean"
  ) {
    throw new TypeError("strategy_proposal_invalid");
  }
  return canonicalStrategyJson({
    baseContentChecksum: input.baseContentChecksum,
    baseGroundingChecksum: input.baseGroundingChecksum,
    baseStrategyLockVersion: input.baseStrategyLockVersion,
    baseStrategyVersionId: input.baseStrategyVersionId,
    changedBlocks: Object.freeze(changedBlocks),
    criteria: input.criteria,
    diffChecksum: input.diffChecksum,
    filters: input.filters,
    memberMessageId: input.memberMessageId,
    requiresWarningAcknowledgement: input.requiresWarningAcknowledgement,
    schemaVersion: 1,
    strategyId: input.strategyId,
  });
}

export async function checksumStrategyChangeProposalV1(
  input: StrategyChangeProposalChecksumInputV1,
): Promise<string> {
  return sha256(canonicalStrategyChangeProposalJsonV1(input));
}
