import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { Client, type ClientConfig } from "pg";

import { verifiedPostgresConnection } from "@provena/database/transport-security";
import {
  autonomousFitJudgeReplayInvalidReasons,
  autonomousFitJudgeReplayRequestOutcomes,
  autonomousJudgeReplayAllKinds,
  autonomousJudgeReplayAllStopReasons,
  autonomousJudgeReplayCostCapCeilingMicroUsd,
  autonomousJudgeReplayErrorCodes,
  autonomousJudgeReplayMaxDecisions,
  autonomousJudgeReplayRecordedStopReasons,
  autonomousJudgeReplayReserveMicroUsd,
  autonomousJudgeReplayStatuses,
  autonomousLearningReplayAttemptsMaximum,
  autonomousLearningReplayRequestOutcomes,
  autonomousLearningReplayStatuses,
  autonomousSourcingVerdicts,
  estimateAutonomousFitJudgeReplay,
  estimateAutonomousLearningReplayModelCalls,
  evaluateAutonomousFitJudgeReplayMarks,
  isAutonomousJudgeReplayLimitValid,
  isAutonomousLearningReplayLimitValid,
  isAutonomousLearningStatePossible,
  scoreAutonomousFitJudgeReplay,
  scoreAutonomousJudgeReplay,
  type AutonomousFitJudgeReplayBlock,
  type AutonomousFitJudgeReplayComparisonCell,
  type AutonomousFitJudgeReplayInferredCell,
  type AutonomousFitJudgeReplayRequestOutcome,
  type AutonomousFitJudgeReplayScore,
  type AutonomousFitJudgePassMarkVerdict,
  type AutonomousJudgeReplayCubeCell,
  type AutonomousJudgeReplayReadingCell,
  type AutonomousJudgeReplayStatus,
  type AutonomousLearningReplayRequestOutcome,
} from "@provena/domain";

import {
  loadMemberBootstrapConfig,
  readEnvironment,
  type MemberBootstrapConfig,
  type MemberBootstrapEnvironment,
} from "../members/bootstrap.js";

/*
 * Asks for a replay of a judge prompt against the decisions Members already made, of a learning prompt
 * on a time split (PRO-663), or of the fit judge on a Role's decisions (PRO-794), asks what a request
 * would select and cost, and reads a replay's report. The request is a file of identifiers and numbers
 * (at most 4,096 bytes) so that nothing travels in a command line, which pnpm prints unless it is run with
 * --silent. Nothing here reads a provider key, calls a provider or writes a prompt row: a request only
 * queues a replay, and the worker that runs it holds the provider key. An estimate runs in a read only
 * transaction that is rolled back. Output is identifiers, counts and closed codes: a learning replay's
 * lines, notes and names are never read here, and neither is a fit replay's profile, reason, quote or
 * reading, because no door returns them.
 */

const failureMessage = "Autonomous judge replay command failed.";
export const autonomousJudgeReplayUsageMessage = [
  "Usage:",
  "  pnpm --silent ai:judge-replay estimate --environment <local|staging|production> --request-file <path>",
  "  pnpm --silent ai:judge-replay request --environment <local|staging|production> --request-file <path>",
  "  pnpm --silent ai:judge-replay report --environment <local|staging|production> --request-file <path>",
  "A request file holds the exact keys actorMemberId, actorAuthUserId, promptVersionId, roleId (null for every Role), maxDecisions, costCapMicroUsd, idempotencyKey and correlationId, with an optional kind of prompt;",
  "a learning request file holds the exact keys kind (learning), actorMemberId, actorAuthUserId, learningPromptVersionId, roleId, testCycleNumber (a whole number or null), maxDecisions, costCapMicroUsd, acceptedMaxModelCalls (a whole number, required by request and null or a number for estimate), idempotencyKey and correlationId;",
  "a fit request file holds the exact keys kind (fit), actorMemberId, actorAuthUserId, promptVersionId, roleId, maxDecisions, costCapMicroUsd, acceptedMaxModelCalls (a whole number, required by request and null or a number for estimate), idempotencyKey and correlationId;",
  "a report file holds replayId, and compareWithReplayId as well to compare a fit replay with a batch judge replay of the same Role.",
].join("\n");
const requestFileBytes = 4_096;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type AutonomousJudgeReplayEnvironment = MemberBootstrapEnvironment;

export type AutonomousJudgeReplayArguments = Readonly<{
  action: "estimate" | "request" | "report";
  environment: AutonomousJudgeReplayEnvironment;
  requestFile: string;
}>;

export type AutonomousJudgeReplayRequest = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  correlationId: string;
  costCapMicroUsd: number;
  idempotencyKey: string;
  maxDecisions: number;
  promptVersionId: string;
  roleId: string | null;
}>;

const requestKeys = [
  "actorAuthUserId",
  "actorMemberId",
  "correlationId",
  "costCapMicroUsd",
  "idempotencyKey",
  "maxDecisions",
  "promptVersionId",
  "roleId",
] as const;

const requestOutcomes = [
  "estimated",
  "requested",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "cost_cap_too_low",
  "prompt_not_found",
  "prompt_retired",
  "role_not_found",
  "replay_active",
  "nothing_to_replay",
  "idempotency_conflict",
] as const;
export type AutonomousJudgeReplayRequestOutcome =
  (typeof requestOutcomes)[number];

export interface AutonomousJudgeReplayReceipt {
  readonly estimatedBatchCount: number | null;
  readonly estimatedMaxCostMicroUsd: number | null;
  readonly excludedConsentCount: number | null;
  readonly outboxEventId: string | null;
  readonly outcome: AutonomousJudgeReplayRequestOutcome;
  readonly replayId: string | null;
  readonly scopeCount: number | null;
  readonly selectedCount: number | null;
  readonly skippedProjectionCount: number | null;
  readonly skippedRedactedCount: number | null;
  readonly skippedSuppressedCount: number | null;
  readonly wasReplayed: boolean;
}

interface JudgeReplayDatabaseClient {
  readonly connect: () => Promise<void>;
  readonly end: () => Promise<void>;
  readonly query: (
    statement: string,
    parameters?: readonly unknown[],
  ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function flagMap(
  words: readonly string[],
): ReadonlyMap<string, string> | undefined {
  const flags = new Map<string, string>();
  for (let index = 0; index < words.length; index += 2) {
    const name = words[index];
    const value = words[index + 1];
    if (
      name === undefined ||
      value === undefined ||
      flags.has(name) ||
      (name !== "--environment" && name !== "--request-file")
    ) {
      return undefined;
    }
    flags.set(name, value);
  }
  return flags;
}

export function parseAutonomousJudgeReplayArguments(
  arguments_: readonly string[],
): AutonomousJudgeReplayArguments | undefined {
  const normalized = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  const [action, ...words] = normalized;
  if (action !== "estimate" && action !== "request" && action !== "report") {
    return undefined;
  }
  const flags = flagMap(words);
  const environment = flags?.get("--environment");
  const requestFile = flags?.get("--request-file");
  if (
    flags === undefined ||
    flags.size !== 2 ||
    (environment !== "local" &&
      environment !== "staging" &&
      environment !== "production") ||
    requestFile === undefined ||
    requestFile === ""
  ) {
    return undefined;
  }
  return { action, environment, requestFile };
}

/** A request file: exact keys, identifiers that are UUIDs, and limits inside the ceilings. */
export function parseAutonomousJudgeReplayRequest(
  value: unknown,
): AutonomousJudgeReplayRequest | null {
  if (!isRecord(value)) return null;
  // A request names its kind or leaves it out; a prompt request is the same keys either way.
  if (Object.hasOwn(value, "kind")) {
    if (value.kind !== "prompt") return null;
    return parseAutonomousJudgeReplayRequest(
      Object.fromEntries(
        Object.entries(value).filter(([key]) => key !== "kind"),
      ),
    );
  }
  if (!hasExactKeys(value, requestKeys)) return null;
  if (
    !isUuid(value.actorAuthUserId) ||
    !isUuid(value.actorMemberId) ||
    !isUuid(value.correlationId) ||
    !isUuid(value.idempotencyKey) ||
    !isUuid(value.promptVersionId) ||
    (value.roleId !== null && !isUuid(value.roleId)) ||
    typeof value.maxDecisions !== "number" ||
    typeof value.costCapMicroUsd !== "number" ||
    !isAutonomousJudgeReplayLimitValid(
      value.maxDecisions,
      value.costCapMicroUsd,
    )
  ) {
    return null;
  }
  return Object.freeze({
    actorAuthUserId: value.actorAuthUserId,
    actorMemberId: value.actorMemberId,
    correlationId: value.correlationId,
    costCapMicroUsd: value.costCapMicroUsd,
    idempotencyKey: value.idempotencyKey,
    maxDecisions: value.maxDecisions,
    promptVersionId: value.promptVersionId,
    roleId: value.roleId,
  });
}

export function parseAutonomousJudgeReplayReportRequest(
  value: unknown,
): Readonly<{ compareWithReplayId?: string; replayId: string }> | null {
  if (!isRecord(value) || !isUuid(value.replayId)) return null;
  if (hasExactKeys(value, ["replayId"])) {
    return Object.freeze({ replayId: value.replayId });
  }
  return hasExactKeys(value, ["compareWithReplayId", "replayId"]) &&
    isUuid(value.compareWithReplayId)
    ? Object.freeze({
        compareWithReplayId: value.compareWithReplayId,
        replayId: value.replayId,
      })
    : null;
}

export function autonomousJudgeReplayClientConfig(
  connectionString: string,
): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: "provena_autonomous_judge_replay",
    ...verifiedPostgresConnection(connectionString),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

function realClient(connectionString: string): JudgeReplayDatabaseClient {
  const client = new Client(
    autonomousJudgeReplayClientConfig(connectionString),
  );
  return {
    connect: async () => {
      await client.connect();
    },
    end: async () => {
      await client.end();
    },
    query: async (statement, parameters) => {
      const result =
        parameters === undefined
          ? await client.query<Record<string, unknown>>(statement)
          : await client.query<Record<string, unknown>>(statement, [
              ...parameters,
            ]);
      return { rows: result.rows };
    },
  };
}

// ---------------------------------------------------------------------------
// The request and the estimate
// ---------------------------------------------------------------------------

const receiptKeys = [
  "estimatedBatchCount",
  "estimatedMaxCostMicroUsd",
  "excludedConsentCount",
  "outboxEventId",
  "outcome",
  "replayId",
  "scopeCount",
  "selectedCount",
  "skippedProjectionCount",
  "skippedRedactedCount",
  "skippedSuppressedCount",
  "wasReplayed",
] as const;

function count(value: unknown, maximum: number): number {
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < 0 ||
    (value as number) > maximum
  ) {
    throw new Error(failureMessage);
  }
  return value as number;
}

function nullableCount(value: unknown, maximum: number): number | null {
  return value === null ? null : count(value, maximum);
}

function decimalText(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/u.test(value)) {
    throw new Error(failureMessage);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error(failureMessage);
  return parsed;
}

/**
 * The door's answer, held to what the request could produce: exact keys, a closed outcome, identifiers
 * exactly when a replay exists and counts that add up. Anything else is not a receipt.
 */
export function readAutonomousJudgeReplayReceipt(
  row: unknown,
  request: AutonomousJudgeReplayRequest,
): AutonomousJudgeReplayReceipt {
  if (!isRecord(row) || !hasExactKeys(row, receiptKeys)) {
    throw new Error(failureMessage);
  }
  const outcome = requestOutcomes.find(
    (candidate) => candidate === row.outcome,
  );
  if (outcome === undefined || typeof row.wasReplayed !== "boolean") {
    throw new Error(failureMessage);
  }
  const receipt: AutonomousJudgeReplayReceipt = {
    estimatedBatchCount: nullableCount(
      row.estimatedBatchCount,
      autonomousJudgeReplayMaxDecisions,
    ),
    estimatedMaxCostMicroUsd: decimalText(row.estimatedMaxCostMicroUsd),
    excludedConsentCount: nullableCount(row.excludedConsentCount, 2_000_000),
    outboxEventId:
      row.outboxEventId === null ? null : String(row.outboxEventId),
    outcome,
    replayId: row.replayId === null ? null : String(row.replayId),
    scopeCount: nullableCount(row.scopeCount, 2_000_000),
    selectedCount: nullableCount(
      row.selectedCount,
      autonomousJudgeReplayMaxDecisions,
    ),
    skippedProjectionCount: nullableCount(
      row.skippedProjectionCount,
      2_000_000,
    ),
    skippedRedactedCount: nullableCount(row.skippedRedactedCount, 2_000_000),
    skippedSuppressedCount: nullableCount(
      row.skippedSuppressedCount,
      2_000_000,
    ),
    wasReplayed: row.wasReplayed,
  };
  const counts = [
    receipt.scopeCount,
    receipt.selectedCount,
    receipt.excludedConsentCount,
    receipt.skippedRedactedCount,
    receipt.skippedProjectionCount,
    receipt.skippedSuppressedCount,
  ];
  const hasCounts = counts.every((entry) => entry !== null);
  if (!hasCounts && counts.some((entry) => entry !== null)) {
    throw new Error(failureMessage);
  }
  if (hasCounts) {
    const [scope, selected, consent, redacted, projection, suppressed] =
      counts as number[];
    if (
      selected! > request.maxDecisions ||
      selected! + consent! + redacted! + projection! + suppressed! > scope!
    ) {
      throw new Error(failureMessage);
    }
  }
  const hasIds = receipt.replayId !== null || receipt.outboxEventId !== null;
  if (hasIds && (!isUuid(receipt.replayId) || !isUuid(receipt.outboxEventId))) {
    throw new Error(failureMessage);
  }
  const hasEstimate =
    receipt.estimatedBatchCount !== null ||
    receipt.estimatedMaxCostMicroUsd !== null;
  if (hasEstimate) {
    if (
      receipt.estimatedBatchCount === null ||
      receipt.estimatedMaxCostMicroUsd === null ||
      receipt.estimatedBatchCount < 1 ||
      receipt.selectedCount === null ||
      receipt.estimatedBatchCount > receipt.selectedCount ||
      receipt.estimatedMaxCostMicroUsd !==
        receipt.estimatedBatchCount * 2 * autonomousJudgeReplayReserveMicroUsd
    ) {
      throw new Error(failureMessage);
    }
  }
  if (outcome === "estimated") {
    if (hasIds || !hasEstimate || !hasCounts || receipt.wasReplayed) {
      throw new Error(failureMessage);
    }
  } else if (outcome === "requested") {
    if (!hasIds || !hasEstimate || !hasCounts || receipt.wasReplayed) {
      throw new Error(failureMessage);
    }
  } else if (outcome === "replayed") {
    if (!hasIds || hasEstimate || !hasCounts || !receipt.wasReplayed) {
      throw new Error(failureMessage);
    }
  } else if (hasIds || hasEstimate || receipt.wasReplayed) {
    throw new Error(failureMessage);
  }
  return Object.freeze(receipt);
}

// ---------------------------------------------------------------------------
// PRO-663. A learning replay's request and estimate
// ---------------------------------------------------------------------------

export type AutonomousLearningReplayRequest = Readonly<{
  acceptedMaxModelCalls: number | null;
  actorAuthUserId: string;
  actorMemberId: string;
  correlationId: string;
  costCapMicroUsd: number;
  idempotencyKey: string;
  learningPromptVersionId: string;
  maxDecisions: number;
  roleId: string;
  testCycleNumber: number | null;
}>;

const learningRequestKeys = [
  "acceptedMaxModelCalls",
  "actorAuthUserId",
  "actorMemberId",
  "correlationId",
  "costCapMicroUsd",
  "idempotencyKey",
  "kind",
  "learningPromptVersionId",
  "maxDecisions",
  "roleId",
  "testCycleNumber",
] as const;

function isWholeNumber(value: unknown, minimum: number, maximum: number) {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
  );
}

/**
 * A learning request file: exact keys, identifiers that are UUIDs, one Role, a test cycle number or null,
 * limits inside the ceilings with room for the learning call and one judge batch, and an accepted maximum
 * of model calls that is a whole number or null. `request` refuses a null one, which is the action's to
 * check.
 */
export function parseAutonomousLearningReplayRequest(
  value: unknown,
): AutonomousLearningReplayRequest | null {
  if (
    !isRecord(value) ||
    value.kind !== "learning" ||
    !hasExactKeys(value, learningRequestKeys)
  ) {
    return null;
  }
  if (
    !isUuid(value.actorAuthUserId) ||
    !isUuid(value.actorMemberId) ||
    !isUuid(value.correlationId) ||
    !isUuid(value.idempotencyKey) ||
    !isUuid(value.learningPromptVersionId) ||
    !isUuid(value.roleId) ||
    (value.testCycleNumber !== null &&
      !isWholeNumber(value.testCycleNumber, 1, 2_147_483_647)) ||
    (value.acceptedMaxModelCalls !== null &&
      !isWholeNumber(value.acceptedMaxModelCalls, 1, 2_147_483_647)) ||
    typeof value.maxDecisions !== "number" ||
    typeof value.costCapMicroUsd !== "number" ||
    !isAutonomousLearningReplayLimitValid(
      value.maxDecisions,
      value.costCapMicroUsd,
    )
  ) {
    return null;
  }
  return Object.freeze({
    acceptedMaxModelCalls: value.acceptedMaxModelCalls as number | null,
    actorAuthUserId: value.actorAuthUserId,
    actorMemberId: value.actorMemberId,
    correlationId: value.correlationId,
    costCapMicroUsd: value.costCapMicroUsd,
    idempotencyKey: value.idempotencyKey,
    learningPromptVersionId: value.learningPromptVersionId,
    maxDecisions: value.maxDecisions,
    roleId: value.roleId,
    testCycleNumber: value.testCycleNumber as number | null,
  });
}

/** What a learning request or estimate answered: identifiers, cycle numbers, counts and the call estimate. */
export interface AutonomousLearningReplayReceipt {
  readonly cutoffAt: string | null;
  readonly estimatedBatchCount: number | null;
  readonly estimatedMaxCostMicroUsd: number | null;
  readonly estimatedModelCalls: number | null;
  readonly excludedConsentCount: number | null;
  readonly maxModelCalls: number | null;
  readonly outboxEventId: string | null;
  readonly outcome: AutonomousLearningReplayRequestOutcome;
  readonly replayId: string | null;
  readonly scopeCount: number | null;
  readonly selectedCount: number | null;
  readonly skippedBeforeCutoffCount: number | null;
  readonly skippedProjectionCount: number | null;
  readonly skippedRedactedCount: number | null;
  readonly skippedSuppressedCount: number | null;
  readonly testCycleNumber: number | null;
  readonly trainingCycleNumber: number | null;
  readonly trainingDecisionCount: number | null;
  readonly trainingExcludedConsentCount: number | null;
  readonly wasReplayed: boolean;
}

const learningReceiptKeys = [
  "cutoffAt",
  "estimatedBatchCount",
  "estimatedMaxCostMicroUsd",
  "estimatedModelCalls",
  "excludedConsentCount",
  "maxModelCalls",
  "outboxEventId",
  "outcome",
  "replayId",
  "scopeCount",
  "selectedCount",
  "skippedBeforeCutoffCount",
  "skippedProjectionCount",
  "skippedRedactedCount",
  "skippedSuppressedCount",
  "testCycleNumber",
  "trainingCycleNumber",
  "trainingDecisionCount",
  "trainingExcludedConsentCount",
  "wasReplayed",
] as const;

/**
 * Which groups of figures a learning answer carries, in the order the door fills them: T the test cycle
 * number, R the training cycle number, C the cut-off, S the scored counts, N the training counts, E the
 * estimate and I the replay's identifiers. A group is all or nothing.
 */
function learningReceiptGroups(
  receipt: AutonomousLearningReplayReceipt,
): string {
  const groupOf = (
    letter: string,
    values: readonly (number | string | null)[],
  ): string => {
    const present = values.filter((entry) => entry !== null).length;
    if (present !== 0 && present !== values.length) {
      throw new Error(failureMessage);
    }
    return present === 0 ? "" : letter;
  };
  return [
    groupOf("T", [receipt.testCycleNumber]),
    groupOf("R", [receipt.trainingCycleNumber]),
    groupOf("C", [receipt.cutoffAt]),
    groupOf("S", [
      receipt.scopeCount,
      receipt.selectedCount,
      receipt.excludedConsentCount,
      receipt.skippedBeforeCutoffCount,
      receipt.skippedProjectionCount,
      receipt.skippedRedactedCount,
      receipt.skippedSuppressedCount,
    ]),
    groupOf("N", [
      receipt.trainingDecisionCount,
      receipt.trainingExcludedConsentCount,
    ]),
    groupOf("E", [
      receipt.estimatedBatchCount,
      receipt.estimatedModelCalls,
      receipt.maxModelCalls,
      receipt.estimatedMaxCostMicroUsd,
    ]),
    groupOf("I", [receipt.replayId, receipt.outboxEventId]),
  ].join("");
}

/**
 * The shapes the learning door really answers each outcome in. It fills the figures stage by stage and
 * stops at the refusal, so a refusal carries what had been worked out by then: the test cycle alone for a
 * test cycle that is not decided or has no decided cycle before it, the cycles and cut-off for a retired
 * judge prompt, and so on. A refusal the door stored under the idempotency key and answers again carries
 * none. A request that loses the race for the one-active key to another request answers replay_active with
 * the figures it had worked out, because the insert is rolled back and the door's variables are not.
 */
const learningReceiptShapes: ReadonlyMap<
  AutonomousLearningReplayRequestOutcome,
  readonly string[]
> = new Map<AutonomousLearningReplayRequestOutcome, readonly string[]>([
  ["estimate_exceeded", ["", "TRCSNE"]],
  ["estimated", ["TRCSNE"]],
  ["judge_prompt_retired", ["", "TRC"]],
  ["no_training_decisions", ["", "TRCSN"]],
  ["nothing_to_replay", ["", "TRCS"]],
  ["replayed", ["TRCSNI"]],
  ["replay_active", ["", "TRCSNE"]],
  ["requested", ["TRCSNEI"]],
  ["test_cycle_not_decided", ["", "T"]],
  ["too_few_decided_cycles", ["", "T"]],
]);

/**
 * The learning door's answer, held to what the request could produce: exact keys, a closed outcome,
 * identifiers exactly when a replay exists, counts that add up, and an estimate that is the domain's
 * arithmetic over the batch count. A request that was accepted at fewer calls than the most is never a
 * receipt of a written replay.
 */
export function readAutonomousLearningReplayReceipt(
  row: unknown,
  request: AutonomousLearningReplayRequest,
): AutonomousLearningReplayReceipt {
  if (!isRecord(row) || !hasExactKeys(row, learningReceiptKeys)) {
    throw new Error(failureMessage);
  }
  const outcome = autonomousLearningReplayRequestOutcomes.find(
    (candidate) => candidate === row.outcome,
  );
  if (outcome === undefined || typeof row.wasReplayed !== "boolean") {
    throw new Error(failureMessage);
  }
  const receipt: AutonomousLearningReplayReceipt = {
    cutoffAt: timestamp(row.cutoffAt),
    estimatedBatchCount: nullableCount(
      row.estimatedBatchCount,
      autonomousJudgeReplayMaxDecisions,
    ),
    estimatedMaxCostMicroUsd: decimalText(row.estimatedMaxCostMicroUsd),
    estimatedModelCalls: nullableCount(
      row.estimatedModelCalls,
      2 * autonomousJudgeReplayMaxDecisions + 2,
    ),
    excludedConsentCount: nullableCount(row.excludedConsentCount, 2_000_000),
    maxModelCalls: nullableCount(
      row.maxModelCalls,
      2 * autonomousJudgeReplayMaxDecisions + 2,
    ),
    outboxEventId:
      row.outboxEventId === null ? null : String(row.outboxEventId),
    outcome,
    replayId: row.replayId === null ? null : String(row.replayId),
    scopeCount: nullableCount(row.scopeCount, 2_000_000),
    selectedCount: nullableCount(
      row.selectedCount,
      autonomousJudgeReplayMaxDecisions,
    ),
    skippedBeforeCutoffCount: nullableCount(
      row.skippedBeforeCutoffCount,
      2_000_000,
    ),
    skippedProjectionCount: nullableCount(
      row.skippedProjectionCount,
      2_000_000,
    ),
    skippedRedactedCount: nullableCount(row.skippedRedactedCount, 2_000_000),
    skippedSuppressedCount: nullableCount(
      row.skippedSuppressedCount,
      2_000_000,
    ),
    testCycleNumber: nullableCount(row.testCycleNumber, 2_147_483_647),
    trainingCycleNumber: nullableCount(row.trainingCycleNumber, 2_147_483_647),
    trainingDecisionCount: nullableCount(row.trainingDecisionCount, 500),
    trainingExcludedConsentCount: nullableCount(
      row.trainingExcludedConsentCount,
      2_000_000,
    ),
    wasReplayed: row.wasReplayed,
  };
  const groups = learningReceiptGroups(receipt);
  const allowed = learningReceiptShapes.get(outcome) ?? [""];
  if (!allowed.includes(groups)) throw new Error(failureMessage);
  if (receipt.wasReplayed !== (outcome === "replayed")) {
    throw new Error(failureMessage);
  }
  if (groups.includes("S")) {
    const [scope, selected, consent, redacted, projection, suppressed] = [
      receipt.scopeCount,
      receipt.selectedCount,
      receipt.excludedConsentCount,
      receipt.skippedRedactedCount,
      receipt.skippedProjectionCount,
      receipt.skippedSuppressedCount,
    ] as number[];
    if (
      selected! > request.maxDecisions ||
      selected! + consent! + redacted! + projection! + suppressed! > scope!
    ) {
      throw new Error(failureMessage);
    }
  }
  // What the door always answers: nothing selected for nothing to replay, something selected and no
  // training decision left for no training decisions.
  if (groups.includes("S")) {
    if (outcome === "nothing_to_replay" && receipt.selectedCount !== 0) {
      throw new Error(failureMessage);
    }
    if (
      outcome === "no_training_decisions" &&
      (receipt.selectedCount === 0 || receipt.trainingDecisionCount !== 0)
    ) {
      throw new Error(failureMessage);
    }
  }
  if (groups.includes("R")) {
    if (
      receipt.trainingCycleNumber! < 1 ||
      receipt.trainingCycleNumber! >= receipt.testCycleNumber!
    ) {
      throw new Error(failureMessage);
    }
  }
  if (
    groups.includes("T") &&
    request.testCycleNumber !== null &&
    receipt.testCycleNumber !== request.testCycleNumber
  ) {
    throw new Error(failureMessage);
  }
  if (groups.includes("I")) {
    if (!isUuid(receipt.replayId) || !isUuid(receipt.outboxEventId)) {
      throw new Error(failureMessage);
    }
  }
  if (groups.includes("E")) {
    const batches = receipt.estimatedBatchCount!;
    if (batches < 1 || batches > receipt.selectedCount!) {
      throw new Error(failureMessage);
    }
    const expected = estimateAutonomousLearningReplayModelCalls(batches);
    if (
      receipt.estimatedModelCalls !== expected.expected ||
      receipt.maxModelCalls !== expected.maximum ||
      receipt.estimatedMaxCostMicroUsd !== expected.maximumCostMicroUsd
    ) {
      throw new Error(failureMessage);
    }
  }
  // A refusal for want of training decisions counts none; an estimate or a written replay counts some.
  if (
    (groups.includes("E") || outcome === "replayed") &&
    receipt.trainingDecisionCount! < 1
  ) {
    throw new Error(failureMessage);
  }
  if (outcome === "estimate_exceeded") {
    if (
      request.acceptedMaxModelCalls === null ||
      (groups.includes("E") &&
        request.acceptedMaxModelCalls >= receipt.maxModelCalls!)
    ) {
      throw new Error(failureMessage);
    }
  }
  return Object.freeze(receipt);
}

/**
 * Runs the learning request door as the release operator. An estimate is a dry run in a read only
 * transaction that is rolled back, so it writes nothing; a request commits. A request without an accepted
 * maximum of model calls is never sent.
 */
export async function requestAutonomousLearningReplay(
  config: MemberBootstrapConfig,
  action: "estimate" | "request",
  request: AutonomousLearningReplayRequest,
  createClient: (
    connectionString: string,
  ) => JudgeReplayDatabaseClient = realClient,
): Promise<AutonomousLearningReplayReceipt> {
  const dryRun = action === "estimate";
  if (!dryRun && request.acceptedMaxModelCalls === null) {
    throw new Error(failureMessage);
  }
  const client = createClient(config.directUrl);
  let connected = false;
  let transactionStarted = false;
  try {
    await client.connect();
    connected = true;
    await client.query(dryRun ? "begin read only" : "begin");
    transactionStarted = true;
    await client.query("set local statement_timeout = '20s'");
    await client.query("set local lock_timeout = '5s'");
    await client.query("set local role provena_release_operator");
    const result = await client.query(
      `select door.outcome, door.replay_id::text as "replayId",
         door.outbox_event_id::text as "outboxEventId",
         door.test_cycle_number as "testCycleNumber",
         door.training_cycle_number as "trainingCycleNumber",
         to_char(door.cutoff_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "cutoffAt",
         door.training_decision_count as "trainingDecisionCount",
         door.training_excluded_consent_count as "trainingExcludedConsentCount",
         door.scope_count as "scopeCount", door.selected_count as "selectedCount",
         door.excluded_consent_count as "excludedConsentCount",
         door.skipped_redacted_count as "skippedRedactedCount",
         door.skipped_projection_count as "skippedProjectionCount",
         door.skipped_suppressed_count as "skippedSuppressedCount",
         door.skipped_before_cutoff_count as "skippedBeforeCutoffCount",
         door.estimated_batch_count as "estimatedBatchCount",
         door.estimated_model_calls as "estimatedModelCalls",
         door.max_model_calls as "maxModelCalls",
         door.estimated_max_cost_micro_usd::text as "estimatedMaxCostMicroUsd",
         door.was_replayed as "wasReplayed"
       from private.request_autonomous_sourcing_learning_replay_v2(
         $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::integer, $6::integer, $7::bigint,
         $8::integer, $9::uuid, $10::uuid, $11::boolean) as door`,
      [
        request.actorMemberId,
        request.actorAuthUserId,
        request.learningPromptVersionId,
        request.roleId,
        request.testCycleNumber,
        request.maxDecisions,
        request.costCapMicroUsd,
        request.acceptedMaxModelCalls,
        request.idempotencyKey,
        request.correlationId,
        dryRun,
      ],
    );
    if (result.rows.length !== 1) throw new Error(failureMessage);
    const receipt = readAutonomousLearningReplayReceipt(
      result.rows[0],
      request,
    );
    // A dry run answers estimated or a refusal, and never a replay; a request never answers estimated.
    if (
      (dryRun &&
        (receipt.outcome === "requested" || receipt.outcome === "replayed")) ||
      (!dryRun && receipt.outcome === "estimated")
    ) {
      throw new Error(failureMessage);
    }
    await client.query(dryRun ? "rollback" : "commit");
    transactionStarted = false;
    return receipt;
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

/**
 * Runs the request door as the release operator. An estimate is a dry run in a read only transaction
 * that is rolled back, so it writes nothing; a request commits.
 */
export async function requestAutonomousJudgeReplay(
  config: MemberBootstrapConfig,
  action: "estimate" | "request",
  request: AutonomousJudgeReplayRequest,
  createClient: (
    connectionString: string,
  ) => JudgeReplayDatabaseClient = realClient,
): Promise<AutonomousJudgeReplayReceipt> {
  const client = createClient(config.directUrl);
  const dryRun = action === "estimate";
  let connected = false;
  let transactionStarted = false;
  try {
    await client.connect();
    connected = true;
    await client.query(dryRun ? "begin read only" : "begin");
    transactionStarted = true;
    await client.query("set local statement_timeout = '20s'");
    await client.query("set local lock_timeout = '5s'");
    await client.query("set local role provena_release_operator");
    const result = await client.query(
      `select door.outcome, door.replay_id::text as "replayId",
         door.outbox_event_id::text as "outboxEventId",
         door.scope_count as "scopeCount", door.selected_count as "selectedCount",
         door.excluded_consent_count as "excludedConsentCount",
         door.skipped_redacted_count as "skippedRedactedCount",
         door.skipped_projection_count as "skippedProjectionCount",
         door.skipped_suppressed_count as "skippedSuppressedCount",
         door.estimated_batch_count as "estimatedBatchCount",
         door.estimated_max_cost_micro_usd::text as "estimatedMaxCostMicroUsd",
         door.was_replayed as "wasReplayed"
       from private.request_autonomous_sourcing_judge_replay(
         $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::integer, $6::bigint, $7::uuid,
         $8::uuid, $9::boolean) as door`,
      [
        request.actorMemberId,
        request.actorAuthUserId,
        request.promptVersionId,
        request.roleId,
        request.maxDecisions,
        request.costCapMicroUsd,
        request.idempotencyKey,
        request.correlationId,
        dryRun,
      ],
    );
    if (result.rows.length !== 1) throw new Error(failureMessage);
    const receipt = readAutonomousJudgeReplayReceipt(result.rows[0], request);
    // A dry run answers estimated or a refusal, and never a replay; a request never answers estimated.
    if (
      (dryRun &&
        (receipt.outcome === "requested" || receipt.outcome === "replayed")) ||
      (!dryRun && receipt.outcome === "estimated")
    ) {
      throw new Error(failureMessage);
    }
    await client.query(dryRun ? "rollback" : "commit");
    transactionStarted = false;
    return receipt;
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

// ---------------------------------------------------------------------------
// PRO-794. A fit judge replay's request and estimate
// ---------------------------------------------------------------------------

export type AutonomousFitJudgeReplayRequest = Readonly<{
  acceptedMaxModelCalls: number | null;
  actorAuthUserId: string;
  actorMemberId: string;
  correlationId: string;
  costCapMicroUsd: number;
  idempotencyKey: string;
  maxDecisions: number;
  promptVersionId: string;
  roleId: string;
}>;

const fitRequestKeys = [
  "acceptedMaxModelCalls",
  "actorAuthUserId",
  "actorMemberId",
  "correlationId",
  "costCapMicroUsd",
  "idempotencyKey",
  "kind",
  "maxDecisions",
  "promptVersionId",
  "roleId",
] as const;

/**
 * A fit request file: exact keys, identifiers that are UUIDs, one Role, limits inside the ceilings and an
 * accepted maximum of model calls that is a whole number or null. `request` refuses a null one, which is
 * the action's to check.
 */
export function parseAutonomousFitJudgeReplayRequest(
  value: unknown,
): AutonomousFitJudgeReplayRequest | null {
  if (
    !isRecord(value) ||
    value.kind !== "fit" ||
    !hasExactKeys(value, fitRequestKeys)
  ) {
    return null;
  }
  if (
    !isUuid(value.actorAuthUserId) ||
    !isUuid(value.actorMemberId) ||
    !isUuid(value.correlationId) ||
    !isUuid(value.idempotencyKey) ||
    !isUuid(value.promptVersionId) ||
    !isUuid(value.roleId) ||
    (value.acceptedMaxModelCalls !== null &&
      !isWholeNumber(value.acceptedMaxModelCalls, 1, 2_147_483_647)) ||
    typeof value.maxDecisions !== "number" ||
    typeof value.costCapMicroUsd !== "number" ||
    !isAutonomousJudgeReplayLimitValid(
      value.maxDecisions,
      value.costCapMicroUsd,
    )
  ) {
    return null;
  }
  return Object.freeze({
    acceptedMaxModelCalls: value.acceptedMaxModelCalls as number | null,
    actorAuthUserId: value.actorAuthUserId,
    actorMemberId: value.actorMemberId,
    correlationId: value.correlationId,
    costCapMicroUsd: value.costCapMicroUsd,
    idempotencyKey: value.idempotencyKey,
    maxDecisions: value.maxDecisions,
    promptVersionId: value.promptVersionId,
    roleId: value.roleId,
  });
}

/** What a fit request or estimate answered: identifiers, counts and the call estimate. */
export interface AutonomousFitJudgeReplayReceipt {
  readonly estimatedBatchCount: number | null;
  readonly estimatedMaxCostMicroUsd: number | null;
  readonly estimatedMaxModelCalls: number | null;
  readonly excludedConsentCount: number | null;
  readonly outboxEventId: string | null;
  readonly outcome: AutonomousFitJudgeReplayRequestOutcome;
  readonly replayId: string | null;
  readonly scopeCount: number | null;
  readonly selectedCount: number | null;
  readonly skippedRedactedCount: number | null;
  readonly skippedSuppressedCount: number | null;
  readonly wasReplayed: boolean;
}

const fitReceiptKeys = [
  "estimatedBatchCount",
  "estimatedMaxCostMicroUsd",
  "estimatedMaxModelCalls",
  "excludedConsentCount",
  "outboxEventId",
  "outcome",
  "replayId",
  "scopeCount",
  "selectedCount",
  "skippedRedactedCount",
  "skippedSuppressedCount",
  "wasReplayed",
] as const;

/**
 * Which groups of figures a fit answer carries: S the scored counts, E the estimate and I the replay's
 * identifiers. A group is all or nothing. The door fills them in that order and stops at a refusal, so a
 * refusal carries what had been worked out by then, and one it stored under the idempotency key and
 * answers again carries none. A request that loses the race for the one active key answers
 * `replay_active` with the counts and estimate it had worked out, because its insert is rolled back and
 * the door's variables are not.
 */
const fitReceiptShapes: ReadonlyMap<
  AutonomousFitJudgeReplayRequestOutcome,
  readonly string[]
> = new Map<AutonomousFitJudgeReplayRequestOutcome, readonly string[]>([
  ["estimate_exceeded", ["", "SE"]],
  ["estimated", ["SE"]],
  ["nothing_to_replay", ["", "S"]],
  ["replayed", ["SEI"]],
  ["replay_active", ["", "SE"]],
  ["requested", ["SEI"]],
]);

function fitReceiptGroups(receipt: AutonomousFitJudgeReplayReceipt): string {
  const groupOf = (
    letter: string,
    values: readonly (number | string | null)[],
  ): string => {
    const present = values.filter((entry) => entry !== null).length;
    if (present !== 0 && present !== values.length) {
      throw new Error(failureMessage);
    }
    return present === 0 ? "" : letter;
  };
  return [
    groupOf("S", [
      receipt.scopeCount,
      receipt.selectedCount,
      receipt.excludedConsentCount,
      receipt.skippedRedactedCount,
      receipt.skippedSuppressedCount,
    ]),
    groupOf("E", [
      receipt.estimatedBatchCount,
      receipt.estimatedMaxModelCalls,
      receipt.estimatedMaxCostMicroUsd,
    ]),
    groupOf("I", [receipt.replayId, receipt.outboxEventId]),
  ].join("");
}

/**
 * The fit door's answer, held to what the request could produce: exact keys, a closed outcome, identifiers
 * exactly when a replay exists, counts that add up, and an estimate that is the domain's arithmetic over the
 * selected decisions: one batch each, four calls each, the judge's reserve for every call.
 */
export function readAutonomousFitJudgeReplayReceipt(
  row: unknown,
  request: AutonomousFitJudgeReplayRequest,
): AutonomousFitJudgeReplayReceipt {
  if (!isRecord(row) || !hasExactKeys(row, fitReceiptKeys)) {
    throw new Error(failureMessage);
  }
  const outcome = autonomousFitJudgeReplayRequestOutcomes.find(
    (candidate) => candidate === row.outcome,
  );
  if (outcome === undefined || typeof row.wasReplayed !== "boolean") {
    throw new Error(failureMessage);
  }
  const receipt: AutonomousFitJudgeReplayReceipt = {
    estimatedBatchCount: nullableCount(
      row.estimatedBatchCount,
      autonomousJudgeReplayMaxDecisions,
    ),
    estimatedMaxCostMicroUsd: decimalText(row.estimatedMaxCostMicroUsd),
    estimatedMaxModelCalls: nullableCount(
      row.estimatedMaxModelCalls,
      4 * autonomousJudgeReplayMaxDecisions,
    ),
    excludedConsentCount: nullableCount(row.excludedConsentCount, 2_000_000),
    outboxEventId:
      row.outboxEventId === null ? null : String(row.outboxEventId),
    outcome,
    replayId: row.replayId === null ? null : String(row.replayId),
    scopeCount: nullableCount(row.scopeCount, 2_000_000),
    selectedCount: nullableCount(
      row.selectedCount,
      autonomousJudgeReplayMaxDecisions,
    ),
    skippedRedactedCount: nullableCount(row.skippedRedactedCount, 2_000_000),
    skippedSuppressedCount: nullableCount(
      row.skippedSuppressedCount,
      2_000_000,
    ),
    wasReplayed: row.wasReplayed,
  };
  const groups = fitReceiptGroups(receipt);
  if (!(fitReceiptShapes.get(outcome) ?? [""]).includes(groups)) {
    throw new Error(failureMessage);
  }
  if (receipt.wasReplayed !== (outcome === "replayed")) {
    throw new Error(failureMessage);
  }
  if (groups.includes("S")) {
    const selected = receipt.selectedCount!;
    if (
      selected > request.maxDecisions ||
      selected +
        receipt.excludedConsentCount! +
        receipt.skippedRedactedCount! +
        receipt.skippedSuppressedCount! >
        receipt.scopeCount! ||
      (outcome === "nothing_to_replay") !== (selected === 0)
    ) {
      throw new Error(failureMessage);
    }
  }
  if (groups.includes("I")) {
    if (!isUuid(receipt.replayId) || !isUuid(receipt.outboxEventId)) {
      throw new Error(failureMessage);
    }
  }
  if (groups.includes("E")) {
    const expected = estimateAutonomousFitJudgeReplay(
      receipt.selectedCount!,
      autonomousJudgeReplayReserveMicroUsd,
    );
    if (
      expected.batches < 1 ||
      receipt.estimatedBatchCount !== expected.batches ||
      receipt.estimatedMaxModelCalls !== expected.maxModelCalls ||
      receipt.estimatedMaxCostMicroUsd !== expected.maxCostMicroUsd
    ) {
      throw new Error(failureMessage);
    }
  }
  if (outcome === "estimate_exceeded") {
    if (
      request.acceptedMaxModelCalls === null ||
      (groups.includes("E") &&
        request.acceptedMaxModelCalls >= receipt.estimatedMaxModelCalls!)
    ) {
      throw new Error(failureMessage);
    }
  }
  // A written replay was accepted at no fewer calls than the most it can make.
  if (
    (outcome === "requested" || outcome === "replayed") &&
    request.acceptedMaxModelCalls !== null &&
    request.acceptedMaxModelCalls < receipt.estimatedMaxModelCalls!
  ) {
    throw new Error(failureMessage);
  }
  return Object.freeze(receipt);
}

/**
 * Runs the fit request door as the release operator. An estimate is a dry run in a read only transaction
 * that is rolled back, so it writes nothing; a request commits. A request without an accepted maximum of
 * model calls is never sent.
 */
export async function requestAutonomousFitJudgeReplay(
  config: MemberBootstrapConfig,
  action: "estimate" | "request",
  request: AutonomousFitJudgeReplayRequest,
  createClient: (
    connectionString: string,
  ) => JudgeReplayDatabaseClient = realClient,
): Promise<AutonomousFitJudgeReplayReceipt> {
  const dryRun = action === "estimate";
  if (!dryRun && request.acceptedMaxModelCalls === null) {
    throw new Error(failureMessage);
  }
  const client = createClient(config.directUrl);
  let connected = false;
  let transactionStarted = false;
  try {
    await client.connect();
    connected = true;
    await client.query(dryRun ? "begin read only" : "begin");
    transactionStarted = true;
    await client.query("set local statement_timeout = '20s'");
    await client.query("set local lock_timeout = '5s'");
    await client.query("set local role provena_release_operator");
    const result = await client.query(
      `select door.outcome, door.replay_id::text as "replayId",
         door.outbox_event_id::text as "outboxEventId",
         door.scope_count as "scopeCount", door.selected_count as "selectedCount",
         door.excluded_consent_count as "excludedConsentCount",
         door.skipped_redacted_count as "skippedRedactedCount",
         door.skipped_suppressed_count as "skippedSuppressedCount",
         door.estimated_batch_count as "estimatedBatchCount",
         door.estimated_max_model_calls as "estimatedMaxModelCalls",
         door.estimated_max_cost_micro_usd::text as "estimatedMaxCostMicroUsd",
         door.was_replayed as "wasReplayed"
       from private.request_autonomous_sourcing_fit_judge_replay(
         $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::integer, $6::bigint, $7::integer,
         $8::uuid, $9::uuid, $10::boolean) as door`,
      [
        request.actorMemberId,
        request.actorAuthUserId,
        request.promptVersionId,
        request.roleId,
        request.maxDecisions,
        request.costCapMicroUsd,
        request.acceptedMaxModelCalls,
        request.idempotencyKey,
        request.correlationId,
        dryRun,
      ],
    );
    if (result.rows.length !== 1) throw new Error(failureMessage);
    const receipt = readAutonomousFitJudgeReplayReceipt(
      result.rows[0],
      request,
    );
    // A dry run answers estimated or a refusal, and never a replay; a request never answers estimated.
    if (
      (dryRun &&
        (receipt.outcome === "requested" || receipt.outcome === "replayed")) ||
      (!dryRun && receipt.outcome === "estimated")
    ) {
      throw new Error(failureMessage);
    }
    await client.query(dryRun ? "rollback" : "commit");
    transactionStarted = false;
    return receipt;
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

const populations = ["queue", "sample"] as const;
const humanDecisions = ["approved", "rejected"] as const;
const replayKeys = [
  "completedAt",
  "costCapMicroUsd",
  "costMicroUsd",
  "counts",
  "createdAt",
  "errorCode",
  "id",
  "kind",
  "learning",
  "maxDecisions",
  "promptVersionId",
  "results",
  "roleId",
  "status",
  "stopReason",
] as const;
const countKeys = [
  "excludedConsent",
  "scope",
  "selected",
  "skippedProjection",
  "skippedRedacted",
  "skippedSuppressed",
] as const;
const resultKeys = [
  "invalid",
  "judged",
  "notReached",
  "pending",
  "skippedConsentWithdrawn",
  "skippedProfileRedacted",
  "skippedSuppressed",
] as const;
const cellKeys = [
  "count",
  "human",
  "original",
  "population",
  "replay",
  "samePrompt",
] as const;
const readingKeys = [
  "compared",
  "matching",
  "population",
  "samePrompt",
] as const;

function closed<T extends string>(value: unknown, allowed: readonly T[]): T {
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined) throw new Error(failureMessage);
  return found;
}

function nullableClosed<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T | null {
  return value === null ? null : closed(value, allowed);
}

function countsObject<K extends string>(
  value: unknown,
  keys: readonly K[],
): Readonly<Record<K, number>> {
  if (!isRecord(value) || !hasExactKeys(value, keys)) {
    throw new Error(failureMessage);
  }
  const out = {} as Record<K, number>;
  for (const key of keys) out[key] = count(value[key], 2_000_000);
  return Object.freeze(out);
}

function timestamp(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new Error(failureMessage);
  }
  return value;
}

const learningBlockKeys = [
  "attempts",
  "baseLearningsVersionNumber",
  "costMicroUsd",
  "counts",
  "cutoffAt",
  "dropped",
  "learningPromptVersionId",
  "originalLearningsVersionNumber",
  "status",
  "stopReason",
  "testCycleNumber",
  "trainingCycleNumber",
] as const;
const learningCountKeys = [
  "agentLinesWritten",
  "examplesFilled",
  "examplesWritten",
  "humanLinesKept",
  "humanLinesScreenedOut",
  "skippedBeforeCutoff",
  "trainingDecisions",
  "trainingExcludedConsent",
] as const;
const learningDroppedKeys = [
  "dismissed",
  "duplicate",
  "mixedOutcome",
  "overLimit",
  "personalData",
  "protected",
  "uncited",
] as const;

/**
 * A learning replay's block of the report: cycle numbers, the cut-off, version numbers, counts and cost.
 * It has no place for a line, an example, a note or a name, and a key it does not know is refused.
 */
function readLearningBlock(
  value: unknown,
  replay: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> | null {
  if (replay.kind === "prompt" || replay.kind === "fit") {
    if (value !== null) throw new Error(failureMessage);
    return null;
  }
  if (!isRecord(value) || !hasExactKeys(value, learningBlockKeys)) {
    throw new Error(failureMessage);
  }
  const status = closed(value.status, autonomousLearningReplayStatuses);
  const stopReason = nullableClosed(value.stopReason, [
    ...autonomousJudgeReplayRecordedStopReasons,
  ]);
  const testCycleNumber = count(value.testCycleNumber, 2_147_483_647);
  const trainingCycleNumber = count(value.trainingCycleNumber, 2_147_483_647);
  const costMicroUsd = count(value.costMicroUsd, 1_000_000_000);
  const attempts = count(
    value.attempts,
    autonomousLearningReplayAttemptsMaximum,
  );
  if (
    !isUuid(value.learningPromptVersionId) ||
    trainingCycleNumber < 1 ||
    trainingCycleNumber >= testCycleNumber ||
    (status === "stopped") !== (stopReason !== null) ||
    costMicroUsd > (replay.costMicroUsd as number) ||
    (status === "completed" && attempts < 1) ||
    !isAutonomousLearningStatePossible(
      replay.status as AutonomousJudgeReplayStatus,
      status,
    )
  ) {
    throw new Error(failureMessage);
  }
  return Object.freeze({
    attempts,
    baseLearningsVersionNumber: nullableCount(
      value.baseLearningsVersionNumber,
      2_147_483_647,
    ),
    costMicroUsd,
    counts: countsObject(value.counts, learningCountKeys),
    cutoffAt: timestamp(value.cutoffAt),
    dropped: countsObject(value.dropped, learningDroppedKeys),
    learningPromptVersionId: value.learningPromptVersionId,
    originalLearningsVersionNumber: nullableCount(
      value.originalLearningsVersionNumber,
      2_147_483_647,
    ),
    status,
    stopReason,
    testCycleNumber,
    trainingCycleNumber,
  });
}

export interface AutonomousJudgeReplayReportView {
  readonly replay: Readonly<Record<string, unknown>>;
  readonly score: ReturnType<typeof scoreAutonomousJudgeReplay>;
}

/**
 * The report door's three documents, read with exact keys and closed values and turned into the scores.
 * A cube or reading count that contradicts itself is refused by the domain's own check.
 */
function readReportDocuments(
  row: unknown,
  replayId: string,
): Readonly<{
  cube: AutonomousJudgeReplayCubeCell[];
  readings: AutonomousJudgeReplayReadingCell[];
  replay: Readonly<Record<string, unknown>>;
}> {
  if (
    !isRecord(row) ||
    !hasExactKeys(row, ["cubeJson", "outcome", "readingsJson", "replayJson"]) ||
    row.outcome !== "loaded" ||
    !isRecord(row.replayJson) ||
    !hasExactKeys(row.replayJson, replayKeys) ||
    !Array.isArray(row.cubeJson) ||
    !Array.isArray(row.readingsJson)
  ) {
    throw new Error(failureMessage);
  }
  const replay = row.replayJson;
  if (replay.id !== replayId || !isUuid(replay.promptVersionId)) {
    throw new Error(failureMessage);
  }
  if (replay.roleId !== null && !isUuid(replay.roleId)) {
    throw new Error(failureMessage);
  }
  const costMicroUsd = count(replay.costMicroUsd, 1_000_000_000);
  const view = Object.freeze({
    completedAt: timestamp(replay.completedAt),
    costCapMicroUsd: count(
      replay.costCapMicroUsd,
      autonomousJudgeReplayCostCapCeilingMicroUsd,
    ),
    costMicroUsd,
    counts: countsObject(replay.counts, countKeys),
    createdAt: timestamp(replay.createdAt),
    errorCode: nullableClosed(
      replay.errorCode,
      autonomousJudgeReplayErrorCodes,
    ),
    id: replay.id,
    kind: closed(replay.kind, autonomousJudgeReplayAllKinds),
    learning: readLearningBlock(replay.learning, {
      costMicroUsd,
      kind: closed(replay.kind, autonomousJudgeReplayAllKinds),
      status: closed(replay.status, autonomousJudgeReplayStatuses),
    }),
    maxDecisions: count(replay.maxDecisions, autonomousJudgeReplayMaxDecisions),
    promptVersionId: replay.promptVersionId,
    results: countsObject(replay.results, resultKeys),
    roleId: replay.roleId,
    status: closed(replay.status, autonomousJudgeReplayStatuses),
    stopReason: nullableClosed(replay.stopReason, [
      ...autonomousJudgeReplayAllStopReasons,
    ]),
  });
  const cube: AutonomousJudgeReplayCubeCell[] = row.cubeJson.map((entry) => {
    if (!isRecord(entry) || !hasExactKeys(entry, cellKeys)) {
      throw new Error(failureMessage);
    }
    if (typeof entry.samePrompt !== "boolean") throw new Error(failureMessage);
    return Object.freeze({
      count: count(entry.count, 2_000_000),
      human: closed(entry.human, humanDecisions),
      original: closed(entry.original, autonomousSourcingVerdicts),
      population: closed(entry.population, populations),
      replay: closed(entry.replay, autonomousSourcingVerdicts),
      samePrompt: entry.samePrompt,
    });
  });
  const readings: AutonomousJudgeReplayReadingCell[] = row.readingsJson.map(
    (entry) => {
      if (!isRecord(entry) || !hasExactKeys(entry, readingKeys)) {
        throw new Error(failureMessage);
      }
      if (typeof entry.samePrompt !== "boolean")
        throw new Error(failureMessage);
      return Object.freeze({
        compared: count(entry.compared, 2_000_000),
        matching: count(entry.matching, 2_000_000),
        population: closed(entry.population, populations),
        samePrompt: entry.samePrompt,
      });
    },
  );
  const judged = cube.reduce((total, cell) => total + cell.count, 0);
  if (judged !== view.results.judged) throw new Error(failureMessage);
  return Object.freeze({ cube, readings, replay: view });
}

export function readAutonomousJudgeReplayReport(
  row: unknown,
  replayId: string,
): AutonomousJudgeReplayReportView {
  const { cube, readings, replay } = readReportDocuments(row, replayId);
  return Object.freeze({
    replay,
    score: scoreAutonomousJudgeReplay({ cube, readings }),
  });
}

export interface AutonomousFitJudgeReplayReportView extends AutonomousJudgeReplayReportView {
  /** The figures the fit judge adds to the batch judge's, and the cross cube when one was asked for. */
  readonly fit: AutonomousFitJudgeReplayScore;
  /** The pass marks a replay can read, each with the two numbers it compared. */
  readonly passMarks: readonly AutonomousFitJudgePassMarkVerdict[];
}

const fitBlockKeys = [
  "brainChanged",
  "briefId",
  "briefRoleBrainVersionId",
  "cost",
  "inferred",
  "invalid",
  "turns",
] as const;
const fitCostKeys = [
  "averageMicroUsd",
  "calls",
  "cycleCapMicroUsd",
  "judgedPerCycleMax",
  "maxMicroUsd",
  "p90MicroUsd",
  "profiles",
  "totalMicroUsd",
  "unpricedCalls",
] as const;
const fitInferredKeys = [
  "count",
  "human",
  "inferredReadings",
  "mustHaveReadings",
  "replay",
  "withInferred",
  "withInferredMet",
] as const;
const fitComparisonKeys = [
  "count",
  "fit",
  "human",
  "population",
  "prompt",
] as const;

function nullableUuid(value: unknown): string | null {
  if (value === null) return null;
  if (!isUuid(value)) throw new Error(failureMessage);
  return value;
}

function readFitBlock(value: unknown): AutonomousFitJudgeReplayBlock {
  if (!isRecord(value) || !hasExactKeys(value, fitBlockKeys)) {
    throw new Error(failureMessage);
  }
  const { cost, invalid, turns } = value;
  if (
    !isRecord(cost) ||
    !hasExactKeys(cost, fitCostKeys) ||
    !isRecord(invalid) ||
    !hasExactKeys(invalid, ["approved", "byReason", "rejected"]) ||
    !isRecord(turns) ||
    !hasExactKeys(turns, ["one", "two"]) ||
    !Array.isArray(value.inferred) ||
    !Array.isArray(invalid.byReason)
  ) {
    throw new Error(failureMessage);
  }
  const money = (entry: unknown) => nullableCount(entry, 1_000_000_000);
  const inferred = value.inferred.map(
    (entry): AutonomousFitJudgeReplayInferredCell => {
      if (!isRecord(entry) || !hasExactKeys(entry, fitInferredKeys)) {
        throw new Error(failureMessage);
      }
      if (typeof entry.withInferredMet !== "boolean") {
        throw new Error(failureMessage);
      }
      return Object.freeze({
        count: count(entry.count, 2_000_000),
        human: closed(entry.human, humanDecisions),
        inferredReadings: count(entry.inferredReadings, 100_000_000),
        mustHaveReadings: count(entry.mustHaveReadings, 100_000_000),
        replay: closed(entry.replay, autonomousSourcingVerdicts),
        withInferred: count(entry.withInferred, 2_000_000),
        withInferredMet: entry.withInferredMet,
      });
    },
  );
  return Object.freeze({
    brainChanged: count(value.brainChanged, 2_000_000),
    briefId: nullableUuid(value.briefId),
    briefRoleBrainVersionId: nullableUuid(value.briefRoleBrainVersionId),
    cost: Object.freeze({
      averageMicroUsd: money(cost.averageMicroUsd),
      calls: count(cost.calls, 100_000_000),
      cycleCapMicroUsd: count(cost.cycleCapMicroUsd, 1_000_000_000),
      judgedPerCycleMax: count(cost.judgedPerCycleMax, 1_000_000),
      maxMicroUsd: money(cost.maxMicroUsd),
      p90MicroUsd: money(cost.p90MicroUsd),
      profiles: count(cost.profiles, 2_000_000),
      totalMicroUsd: count(cost.totalMicroUsd, 1_000_000_000),
      unpricedCalls: count(cost.unpricedCalls, 100_000_000),
    }),
    inferred: Object.freeze(inferred),
    invalid: Object.freeze({
      approved: count(invalid.approved, 2_000_000),
      byReason: Object.freeze(
        invalid.byReason.map((entry: unknown) => {
          if (!isRecord(entry) || !hasExactKeys(entry, ["count", "reason"])) {
            throw new Error(failureMessage);
          }
          return Object.freeze({
            count: count(entry.count, 2_000_000),
            reason: closed(
              entry.reason,
              autonomousFitJudgeReplayInvalidReasons,
            ),
          });
        }),
      ),
      rejected: count(invalid.rejected, 2_000_000),
    }),
    turns: Object.freeze({
      one: count(turns.one, 2_000_000),
      two: count(turns.two, 2_000_000),
    }),
  });
}

function readFitComparison(
  value: unknown,
): readonly AutonomousFitJudgeReplayComparisonCell[] {
  if (!Array.isArray(value)) throw new Error(failureMessage);
  return Object.freeze(
    value.map((entry: unknown): AutonomousFitJudgeReplayComparisonCell => {
      if (!isRecord(entry) || !hasExactKeys(entry, fitComparisonKeys)) {
        throw new Error(failureMessage);
      }
      return Object.freeze({
        count: count(entry.count, 2_000_000),
        fit: closed(entry.fit, autonomousSourcingVerdicts),
        human: closed(entry.human, humanDecisions),
        population: closed(entry.population, populations),
        prompt: closed(entry.prompt, autonomousSourcingVerdicts),
      });
    }),
  );
}

/**
 * A fit replay's report: the batch judge report's three documents, read as they are, and the fit door's
 * two, read with exact keys and closed values and scored by the domain. A block that contradicts the
 * cube, or a comparison asked for and not answered, is refused.
 */
export function readAutonomousFitJudgeReplayReport(
  row: unknown,
  fitRow: unknown,
  replayId: string,
  compareWithReplayId: string | null,
): AutonomousFitJudgeReplayReportView {
  const { cube, readings, replay } = readReportDocuments(row, replayId);
  if (
    replay.kind !== "fit" ||
    !isRecord(fitRow) ||
    !hasExactKeys(fitRow, ["comparisonJson", "fitJson", "outcome"]) ||
    fitRow.outcome !== "loaded" ||
    (compareWithReplayId === null) !== (fitRow.comparisonJson === null)
  ) {
    throw new Error(failureMessage);
  }
  const fitBlock = readFitBlock(fitRow.fitJson);
  const comparison =
    fitRow.comparisonJson === null
      ? null
      : readFitComparison(fitRow.comparisonJson);
  let fit: AutonomousFitJudgeReplayScore;
  try {
    fit = scoreAutonomousFitJudgeReplay({
      comparison,
      cube,
      fit: fitBlock,
      readings,
    });
  } catch {
    throw new Error(failureMessage);
  }
  return Object.freeze({
    fit,
    passMarks: evaluateAutonomousFitJudgeReplayMarks(fit),
    replay,
    score: scoreAutonomousJudgeReplay({ cube, readings }),
  });
}

export async function readAutonomousJudgeReplayReportFromDatabase(
  config: MemberBootstrapConfig,
  replayId: string,
  createClient: (
    connectionString: string,
  ) => JudgeReplayDatabaseClient = realClient,
  compareWithReplayId: string | null = null,
): Promise<
  AutonomousJudgeReplayReportView | AutonomousFitJudgeReplayReportView
> {
  const client = createClient(config.directUrl);
  let connected = false;
  let transactionStarted = false;
  try {
    await client.connect();
    connected = true;
    await client.query("begin read only");
    transactionStarted = true;
    await client.query("set local statement_timeout = '20s'");
    await client.query("set local role provena_release_operator");
    const result = await client.query(
      `select door.outcome, door.replay_json as "replayJson", door.cube_json as "cubeJson",
         door.readings_json as "readingsJson"
       from private.read_autonomous_sourcing_judge_replay_report($1::uuid) as door`,
      [replayId],
    );
    if (result.rows.length !== 1) throw new Error(failureMessage);
    let view:
      AutonomousJudgeReplayReportView | AutonomousFitJudgeReplayReportView =
      readAutonomousJudgeReplayReport(result.rows[0], replayId);
    // A fit replay's own figures come from a second door, read in the same read only transaction.
    if (view.replay.kind === "fit") {
      const fitResult = await client.query(
        `select door.outcome, door.fit_json as "fitJson", door.comparison_json as "comparisonJson"
         from private.read_autonomous_sourcing_fit_judge_replay_report($1::uuid, $2::uuid) as door`,
        [replayId, compareWithReplayId],
      );
      if (fitResult.rows.length !== 1) throw new Error(failureMessage);
      view = readAutonomousFitJudgeReplayReport(
        result.rows[0],
        fitResult.rows[0],
        replayId,
        compareWithReplayId,
      );
    }
    await client.query("rollback");
    transactionStarted = false;
    return view;
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

// ---------------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------------

interface JudgeReplayDependencies {
  readonly loadConfig: (
    environment: AutonomousJudgeReplayEnvironment,
  ) => MemberBootstrapConfig;
  readonly readReport: (
    config: MemberBootstrapConfig,
    replayId: string,
    compareWithReplayId: string | null,
  ) => Promise<
    AutonomousJudgeReplayReportView | AutonomousFitJudgeReplayReportView
  >;
  readonly readTextFile: (path: string) => Promise<string>;
  readonly request: (
    config: MemberBootstrapConfig,
    action: "estimate" | "request",
    request: AutonomousJudgeReplayRequest,
  ) => Promise<AutonomousJudgeReplayReceipt>;
  readonly requestFit: (
    config: MemberBootstrapConfig,
    action: "estimate" | "request",
    request: AutonomousFitJudgeReplayRequest,
  ) => Promise<AutonomousFitJudgeReplayReceipt>;
  readonly requestLearning: (
    config: MemberBootstrapConfig,
    action: "estimate" | "request",
    request: AutonomousLearningReplayRequest,
  ) => Promise<AutonomousLearningReplayReceipt>;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

export async function runAutonomousJudgeReplayCli(
  arguments_: readonly string[],
  dependencies: JudgeReplayDependencies,
): Promise<number> {
  const parsed = parseAutonomousJudgeReplayArguments(arguments_);
  if (parsed === undefined) {
    dependencies.stderr(autonomousJudgeReplayUsageMessage);
    return 2;
  }
  let value: unknown;
  try {
    value = JSON.parse(await dependencies.readTextFile(parsed.requestFile));
  } catch {
    dependencies.stderr(autonomousJudgeReplayUsageMessage);
    return 2;
  }
  try {
    if (parsed.action === "report") {
      const report = parseAutonomousJudgeReplayReportRequest(value);
      if (report === null) {
        dependencies.stderr(autonomousJudgeReplayUsageMessage);
        return 2;
      }
      const view = await dependencies.readReport(
        dependencies.loadConfig(parsed.environment),
        report.replayId,
        report.compareWithReplayId ?? null,
      );
      // A comparison is a fit replay's: asking for one of another kind is a usage error.
      if (report.compareWithReplayId !== undefined && !("fit" in view)) {
        dependencies.stderr(autonomousJudgeReplayUsageMessage);
        return 2;
      }
      dependencies.stdout(JSON.stringify(view));
      return 0;
    }
    if (isRecord(value) && value.kind === "fit") {
      const fit = parseAutonomousFitJudgeReplayRequest(value);
      // As for a learning request, a request is sent only with the accepted maximum of model calls.
      if (
        fit === null ||
        (parsed.action === "request" && fit.acceptedMaxModelCalls === null)
      ) {
        dependencies.stderr(autonomousJudgeReplayUsageMessage);
        return 2;
      }
      const receipt = await dependencies.requestFit(
        dependencies.loadConfig(parsed.environment),
        parsed.action,
        fit,
      );
      dependencies.stdout(JSON.stringify(receipt));
      return receipt.outcome === "estimated" ||
        receipt.outcome === "requested" ||
        receipt.outcome === "replayed"
        ? 0
        : 1;
    }
    if (isRecord(value) && value.kind === "learning") {
      const learning = parseAutonomousLearningReplayRequest(value);
      // A request is sent only with the accepted maximum of model calls, so a missing one is a usage error
      // and never a call to the door.
      if (
        learning === null ||
        (parsed.action === "request" && learning.acceptedMaxModelCalls === null)
      ) {
        dependencies.stderr(autonomousJudgeReplayUsageMessage);
        return 2;
      }
      const learned = await dependencies.requestLearning(
        dependencies.loadConfig(parsed.environment),
        parsed.action,
        learning,
      );
      dependencies.stdout(JSON.stringify(learned));
      return learned.outcome === "estimated" ||
        learned.outcome === "requested" ||
        learned.outcome === "replayed"
        ? 0
        : 1;
    }
    const request = parseAutonomousJudgeReplayRequest(value);
    if (request === null) {
      dependencies.stderr(autonomousJudgeReplayUsageMessage);
      return 2;
    }
    const receipt = await dependencies.request(
      dependencies.loadConfig(parsed.environment),
      parsed.action,
      request,
    );
    dependencies.stdout(JSON.stringify(receipt));
    return receipt.outcome === "estimated" ||
      receipt.outcome === "requested" ||
      receipt.outcome === "replayed"
      ? 0
      : 1;
  } catch {
    dependencies.stderr(failureMessage);
    return 1;
  }
}

async function readBoundedFile(path: string): Promise<string> {
  const text = await readFile(path, "utf8");
  if (Buffer.byteLength(text, "utf8") > requestFileBytes) {
    throw new Error(failureMessage);
  }
  return text;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runAutonomousJudgeReplayCli(process.argv.slice(2), {
    loadConfig: (environment) =>
      loadMemberBootstrapConfig(environment, readEnvironment()),
    readReport: (config, replayId, compareWithReplayId) =>
      readAutonomousJudgeReplayReportFromDatabase(
        config,
        replayId,
        realClient,
        compareWithReplayId,
      ),
    readTextFile: readBoundedFile,
    request: (config, action, request) =>
      requestAutonomousJudgeReplay(config, action, request),
    requestFit: (config, action, request) =>
      requestAutonomousFitJudgeReplay(config, action, request),
    requestLearning: (config, action, request) =>
      requestAutonomousLearningReplay(config, action, request),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
