import type {
  ClaimMarketRefreshRequestResult,
  DeadLetterMarketRefreshRequestResult,
  EstimateMarketRefreshResult,
  LoadActiveMarketRefreshResult,
  LoadMarketRefreshChangesPortResult,
  LoadMarketRefreshRunsPortCommand,
  LoadMarketRefreshRunsResult,
  MarketRefreshActiveRun,
  MarketRefreshChangeLists,
  MarketRefreshChangeRecords,
  MarketRefreshCounts,
  MarketRefreshEstimate,
  MarketRefreshRunView,
  MarketRefreshWebPort,
  MarketRefreshWorkerPort,
  OpenScheduledMarketRefreshResult,
  QueueMarketRefreshNewsResult,
  QueueMarketRefreshSnapshotsResult,
  ReadMarketRefreshRequestProgressResult,
  RequestMarketRefreshPortCommand,
  RequestMarketRefreshResult,
  SettleMarketRefreshRequestResult,
  TalentIntelligenceActor,
} from "@provena/application";
import {
  marketRefreshActiveOutcomes,
  marketRefreshChangeListLimit,
  marketRefreshChangesLoadOutcomes,
  marketRefreshClaimOutcomes,
  marketRefreshDeadLetterOutcomes,
  marketRefreshDecisions,
  marketRefreshEstimateOutcomes,
  marketRefreshFailureCodes,
  marketRefreshNewsOutcomes,
  marketRefreshNewsQueueOutcomes,
  marketRefreshOpenOutcomes,
  marketRefreshProgressOutcomes,
  marketRefreshRequestOutcomes,
  marketRefreshRunsLoadOutcomes,
  marketRefreshRunsPageMaximum,
  marketRefreshRunSettleOutcomes,
  marketRefreshSnapshotQueueOutcomes,
  marketRefreshStatuses,
  marketRefreshTriggers,
  type MarketRefreshChangeFacts,
  type MarketRefreshSnapshotFigures,
  type MarketRefreshSnapshotPair,
  type MarketRefreshStatus,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableMember,
  readNullableString,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type MarketRefreshQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this adapter was
 * not written for is refused instead of half-read, and each outcome's fields are checked against what
 * that outcome carries. A run document that names a correlation id or a job has a key the readers do
 * not know and is refused. Identifiers are normalized before any query. Nothing here logs or echoes a
 * row: a change names companies.
 */

function fail(): never {
  throw new Error("Invalid market refresh database result.");
}

const maximumMicroUsd = 1_000_000_000;
const maximumCount = 2_147_483_647;
const maximumBatchSize = 250;
const maximumNewsTasks = 600;
const maximumNameLength = 300;
const maximumCodeLength = 200;
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;

const estimateKeys = ["outcome", "estimateJson"] as const;
const estimateJsonKeys = [
  "today",
  "companyCount",
  "newsTaskCount",
  "estimatedMicroUsd",
  "capMicroUsd",
  "spentMicroUsd",
  "heldMicroUsd",
  "remainingMicroUsd",
  "manualRunsToday",
  "manualDailyLimit",
  "scheduledRunPending",
  "activeRun",
  "decision",
] as const;
const activeRunKeys = ["requestId", "trigger", "deadlineAt"] as const;
const requestKeys = [
  "outcome",
  "requestId",
  "estimateJson",
  "wasReplayed",
] as const;
const runsKeys = ["outcome", "runsJson", "hasMore"] as const;
const runJsonKeys = [
  "requestId",
  "trigger",
  "status",
  "resultCode",
  "requestedByMemberId",
  "requestedAt",
  "startedAt",
  "endedAt",
  "deadlineAt",
  "estimate",
  "newsOutcome",
  "counts",
] as const;
const runEstimateKeys = [
  "companyCount",
  "newsTaskCount",
  "estimatedMicroUsd",
  "remainingMicroUsd",
] as const;
const countsKeys = [
  "companiesChecked",
  "newsTasksRun",
  "signalsGained",
  "signalsLost",
  "companiesAdded",
  "spendMicroUsd",
] as const;
const changesKeys = ["outcome", "changesJson"] as const;
const changesJsonKeys = [
  "run",
  "window",
  "thresholds",
  "signals",
  "companiesAdded",
  "companiesDormant",
  "fundingPairs",
  "headcountPairs",
  "openness",
  "totals",
  "truncated",
] as const;
const windowKeys = ["from", "to"] as const;
const thresholdKeys = [
  "headcountMinPercent",
  "headcountMinPeople",
  "opennessMinPoints",
] as const;
const signalKeys = [
  "marketCompanyId",
  "companyName",
  "signalKind",
  "change",
  "reason",
  "occurredAt",
] as const;
const addedKeys = [
  "marketCompanyId",
  "companyName",
  "entryReason",
  "occurredAt",
] as const;
const dormantKeys = ["marketCompanyId", "companyName", "occurredAt"] as const;
const pairKeys = [
  "marketCompanyId",
  "companyName",
  "occurredAt",
  "before",
  "after",
] as const;
const figuresKeys = [
  "snapshotOn",
  "headcount",
  "fundingTotalUsd",
  "lastRoundToken",
  "lastRoundOn",
] as const;
const opennessKeys = [
  "marketCompanyId",
  "companyName",
  "before",
  "after",
  "occurredAt",
] as const;
const listNames: readonly MarketRefreshChangeLists[] = [
  "signals",
  "companiesAdded",
  "companiesDormant",
  "fundingPairs",
  "headcountPairs",
  "openness",
];
const entryReasons = ["role_target", "peer", "news_event", "member"] as const;
const signalChanges = ["gained", "lost"] as const;
const openKeys = ["outcome", "requestId", "waitUntil"] as const;
const activeKeys = ["outcome", "requestId", "trigger", "deadlineAt"] as const;
const claimKeys = [
  "outcome",
  "requestId",
  "trigger",
  "deadlineAt",
  "wasReplayed",
] as const;
const queueSnapshotsKeys = [
  "outcome",
  "queuedCount",
  "capDeferredCount",
  "hasMore",
] as const;
const queueNewsKeys = ["outcome", "industryTasks", "companyTasks"] as const;
const progressKeys = [
  "outcome",
  "trigger",
  "status",
  "pendingSnapshotJobs",
  "pendingNewsTasks",
  "snapshotQueueDone",
  "newsQueueDone",
  "deadlinePassed",
] as const;
const settleKeys = ["outcome", "status"] as const;
const deadLetterKeys = ["outcome"] as const;
const terminalStatuses = ["completed", "stopped_at_cap", "failed"] as const;
const settleFailureCodes = [
  "configuration_unavailable",
  "deadline_passed",
] as const;

function requireUuid(value: unknown): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function requireActor(actor: TalentIntelligenceActor) {
  return {
    authUserId: requireUuid(actor.actorAuthUserId),
    memberId: requireUuid(actor.actorMemberId),
  };
}

function requireInteger(
  value: unknown,
  minimum: number,
  maximum: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw new Error();
  }
  return value;
}

function readNull(value: unknown): void {
  if (value !== null) fail();
}

function readCount(value: unknown, maximum = maximumCount): number {
  return readInteger(value, 0, maximum);
}

function readMicroUsd(value: unknown): number {
  return readCount(value, maximumMicroUsd);
}

function readDay(value: unknown): string {
  if (
    typeof value !== "string" ||
    !datePattern.test(value) ||
    Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) ||
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) !== value
  ) {
    fail();
  }
  return value;
}

function readNullableDay(value: unknown): string | null {
  return value === null ? null : readDay(value);
}

function readInstant(value: unknown): Date {
  return new Date(readTimestampText(value));
}

function readNullableInstant(value: unknown): Date | null {
  return value === null ? null : readInstant(value);
}

/** A timestamp kept as an ISO text, so a step output and an ordering compare the same instant. */
function readIsoInstant(value: unknown): string {
  return readInstant(value).toISOString();
}

function readName(value: unknown): string {
  const name = readString(value);
  if (name === "" || name.length > maximumNameLength) fail();
  return name;
}

function readCode(value: unknown): string {
  const code = readString(value);
  if (code === "" || code.length > maximumCodeLength) fail();
  return code;
}

function readActiveRunDocument(value: unknown): MarketRefreshActiveRun {
  const record = readRecord(value, activeRunKeys);
  return Object.freeze({
    deadlineAt: readInstant(record.deadlineAt),
    requestId: readUuid(record.requestId),
    trigger: readMember(record.trigger, marketRefreshTriggers),
  });
}

function readEstimateDocument(value: unknown): MarketRefreshEstimate {
  const record = readRecord(value, estimateJsonKeys);
  return Object.freeze({
    activeRun:
      record.activeRun === null
        ? null
        : readActiveRunDocument(record.activeRun),
    capMicroUsd: readMicroUsd(record.capMicroUsd),
    companyCount: readCount(record.companyCount),
    decision: readMember(record.decision, marketRefreshDecisions),
    estimatedMicroUsd: readMicroUsd(record.estimatedMicroUsd),
    heldMicroUsd: readMicroUsd(record.heldMicroUsd),
    manualDailyLimit: readCount(record.manualDailyLimit),
    manualRunsToday: readCount(record.manualRunsToday),
    newsTaskCount: readCount(record.newsTaskCount),
    remainingMicroUsd: readMicroUsd(record.remainingMicroUsd),
    scheduledRunPending: readBoolean(record.scheduledRunPending),
    spentMicroUsd: readMicroUsd(record.spentMicroUsd),
    today: readDay(record.today),
  });
}

function readCounts(value: unknown): MarketRefreshCounts {
  const record = readRecord(value, countsKeys);
  return Object.freeze({
    companiesAdded: readCount(record.companiesAdded),
    companiesChecked: readCount(record.companiesChecked),
    newsTasksRun: readCount(record.newsTasksRun),
    signalsGained: readCount(record.signalsGained),
    signalsLost: readCount(record.signalsLost),
    spendMicroUsd: readMicroUsd(record.spendMicroUsd),
  });
}

/** A run whose members the table's own checks would refuse is refused here. */
function readRunDocument(value: unknown): MarketRefreshRunView {
  const record = readRecord(value, runJsonKeys);
  const trigger = readMember(record.trigger, marketRefreshTriggers);
  const status = readMember(record.status, marketRefreshStatuses);
  const resultCode = readNullableMember(
    record.resultCode,
    marketRefreshFailureCodes,
  );
  const requestedByMemberId = readNullableUuid(record.requestedByMemberId);
  const startedAt = readNullableInstant(record.startedAt);
  const endedAt = readNullableInstant(record.endedAt);
  const newsOutcome = readNullableMember(
    record.newsOutcome,
    marketRefreshNewsOutcomes,
  );
  let estimate: MarketRefreshRunView["estimate"] = null;
  if (record.estimate !== null) {
    const estimateRecord = readRecord(record.estimate, runEstimateKeys);
    estimate = Object.freeze({
      companyCount: readCount(estimateRecord.companyCount),
      estimatedMicroUsd: readMicroUsd(estimateRecord.estimatedMicroUsd),
      newsTaskCount: readCount(estimateRecord.newsTaskCount),
      remainingMicroUsd: readMicroUsd(estimateRecord.remainingMicroUsd),
    });
  }
  if (
    (trigger === "manual") !== (requestedByMemberId !== null) ||
    (trigger === "manual") !== (estimate !== null) ||
    (status === "failed") !== (resultCode !== null) ||
    (status === "queued") !== (startedAt === null) ||
    (status === "queued" || status === "running") !== (endedAt === null) ||
    (trigger === "scheduled" && status === "queued") ||
    (startedAt !== null &&
      endedAt !== null &&
      startedAt.getTime() > endedAt.getTime())
  ) {
    fail();
  }
  return Object.freeze({
    counts: readCounts(record.counts),
    deadlineAt: readInstant(record.deadlineAt),
    endedAt,
    estimate,
    newsOutcome,
    requestId: readUuid(record.requestId),
    requestedAt: readInstant(record.requestedAt),
    requestedByMemberId,
    resultCode,
    startedAt,
    status,
    trigger,
  });
}

function readFigures(value: unknown): MarketRefreshSnapshotFigures {
  const record = readRecord(value, figuresKeys);
  const headcount =
    record.headcount === null
      ? null
      : readInteger(record.headcount, 1, 10_000_000);
  const fundingTotalUsd =
    record.fundingTotalUsd === null
      ? null
      : readInteger(record.fundingTotalUsd, 0);
  const lastRoundToken = readNullableString(record.lastRoundToken);
  if (
    lastRoundToken !== null &&
    !/^[a-z0-9][a-z0-9_]{0,79}$/u.test(lastRoundToken)
  ) {
    fail();
  }
  return Object.freeze({
    fundingTotalUsd,
    headcount,
    lastRoundOn: readNullableDay(record.lastRoundOn),
    lastRoundToken,
    snapshotOn: readDay(record.snapshotOn),
  });
}

function readPair(value: unknown): MarketRefreshSnapshotPair {
  const record = readRecord(value, pairKeys);
  return Object.freeze({
    after: readFigures(record.after),
    before: readFigures(record.before),
    companyName: readName(record.companyName),
    marketCompanyId: readUuid(record.marketCompanyId),
    occurredAt: readIsoInstant(record.occurredAt),
  });
}

function readList<T>(
  value: unknown,
  read: (entry: unknown) => T,
): readonly T[] {
  if (!Array.isArray(value) || value.length > marketRefreshChangeListLimit) {
    fail();
  }
  return Object.freeze(value.map((entry) => read(entry)));
}

function readChangesDocument(value: unknown): MarketRefreshChangeRecords {
  const record = readRecord(value, changesJsonKeys);
  const run = readRunDocument(record.run);
  const windowRecord = readRecord(record.window, windowKeys);
  const from = readNullableInstant(windowRecord.from);
  const to = readNullableInstant(windowRecord.to);
  if (
    from?.getTime() !== run.startedAt?.getTime() ||
    to?.getTime() !== run.endedAt?.getTime()
  ) {
    fail();
  }
  const thresholdRecord = readRecord(record.thresholds, thresholdKeys);
  const thresholds = Object.freeze({
    headcountMinPercent: readInteger(
      thresholdRecord.headcountMinPercent,
      1,
      1000,
    ),
    headcountMinPeople: readInteger(
      thresholdRecord.headcountMinPeople,
      1,
      100_000,
    ),
    opennessMinPoints: readInteger(
      thresholdRecord.opennessMinPoints,
      1,
      10_000,
    ),
  });
  const facts: MarketRefreshChangeFacts = Object.freeze({
    companiesAdded: readList(record.companiesAdded, (entry) => {
      const added = readRecord(entry, addedKeys);
      return Object.freeze({
        companyName: readName(added.companyName),
        entryReason: readMember(added.entryReason, entryReasons),
        marketCompanyId: readUuid(added.marketCompanyId),
        occurredAt: readIsoInstant(added.occurredAt),
      });
    }),
    companiesDormant: readList(record.companiesDormant, (entry) => {
      const dormant = readRecord(entry, dormantKeys);
      return Object.freeze({
        companyName: readName(dormant.companyName),
        marketCompanyId: readUuid(dormant.marketCompanyId),
        occurredAt: readIsoInstant(dormant.occurredAt),
      });
    }),
    fundingPairs: readList(record.fundingPairs, readPair),
    headcountPairs: readList(record.headcountPairs, readPair),
    openness: readList(record.openness, (entry) => {
      const move = readRecord(entry, opennessKeys);
      return Object.freeze({
        after: readCount(move.after),
        before: move.before === null ? null : readCount(move.before),
        companyName: readName(move.companyName),
        marketCompanyId: readUuid(move.marketCompanyId),
        occurredAt: readIsoInstant(move.occurredAt),
      });
    }),
    signals: readList(record.signals, (entry) => {
      const signal = readRecord(entry, signalKeys);
      return Object.freeze({
        change: readMember(signal.change, signalChanges),
        companyName: readName(signal.companyName),
        marketCompanyId: readUuid(signal.marketCompanyId),
        occurredAt: readIsoInstant(signal.occurredAt),
        reason: readCode(signal.reason),
        signalKind: readCode(signal.signalKind),
      });
    }),
  });
  const totalsRecord = readRecord(record.totals, listNames);
  const truncatedRecord = readRecord(record.truncated, listNames);
  const totals = {} as Record<MarketRefreshChangeLists, number>;
  const truncated = {} as Record<MarketRefreshChangeLists, boolean>;
  for (const name of listNames) {
    const total = readCount(totalsRecord[name]);
    const cut = readBoolean(truncatedRecord[name]);
    const length = facts[name].length;
    if (
      length > total ||
      cut !== total > marketRefreshChangeListLimit ||
      (!cut && length !== total)
    ) {
      fail();
    }
    totals[name] = total;
    truncated[name] = cut;
  }
  if (run.status === "queued") {
    for (const name of listNames) if (totals[name] !== 0) fail();
  }
  return Object.freeze({
    facts,
    run,
    thresholds,
    totals: Object.freeze(totals),
    truncated: Object.freeze(truncated),
    window: Object.freeze({ from, to }),
  });
}

function readEstimated(rows: unknown): EstimateMarketRefreshResult {
  const row = readSingleRow(rows, estimateKeys);
  const outcome = readMember(row.outcome, marketRefreshEstimateOutcomes);
  if (outcome === "actor_forbidden") {
    readNull(row.estimateJson);
    return Object.freeze({ outcome });
  }
  return Object.freeze({
    estimate: readEstimateDocument(row.estimateJson),
    outcome,
  });
}

function readRequested(rows: unknown): RequestMarketRefreshResult {
  const row = readSingleRow(rows, requestKeys);
  const outcome = readMember(row.outcome, marketRefreshRequestOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (outcome === "invalid_request" || outcome === "actor_forbidden") {
    readNull(row.requestId);
    readNull(row.estimateJson);
    if (wasReplayed) fail();
    return Object.freeze({ outcome });
  }
  if (outcome === "queued") {
    const estimate =
      row.estimateJson === null ? null : readEstimateDocument(row.estimateJson);
    // A replay carries no estimate, and a fresh admission carries the one it was admitted under.
    if ((estimate === null) !== wasReplayed) fail();
    if (estimate !== null && estimate.decision !== "admissible") fail();
    return Object.freeze({
      estimate,
      outcome,
      requestId: readUuid(row.requestId),
      wasReplayed,
    });
  }
  readNull(row.requestId);
  if (wasReplayed) fail();
  const estimate = readEstimateDocument(row.estimateJson);
  if (estimate.decision !== outcome) fail();
  return Object.freeze({ estimate, outcome });
}

function readRuns(rows: unknown): LoadMarketRefreshRunsResult {
  const row = readSingleRow(rows, runsKeys);
  const outcome = readMember(row.outcome, marketRefreshRunsLoadOutcomes);
  const hasMore = readBoolean(row.hasMore);
  if (outcome !== "loaded") {
    readNull(row.runsJson);
    if (hasMore) fail();
    return Object.freeze({ outcome });
  }
  if (
    !Array.isArray(row.runsJson) ||
    row.runsJson.length > marketRefreshRunsPageMaximum
  ) {
    fail();
  }
  return Object.freeze({
    hasMore,
    outcome,
    runs: Object.freeze(row.runsJson.map((entry) => readRunDocument(entry))),
  });
}

function readChanges(rows: unknown): LoadMarketRefreshChangesPortResult {
  const row = readSingleRow(rows, changesKeys);
  const outcome = readMember(row.outcome, marketRefreshChangesLoadOutcomes);
  if (outcome !== "loaded") {
    readNull(row.changesJson);
    return Object.freeze({ outcome });
  }
  return Object.freeze({
    ...readChangesDocument(row.changesJson),
    outcome,
  });
}

function readOpened(rows: unknown): OpenScheduledMarketRefreshResult {
  const row = readSingleRow(rows, openKeys);
  const outcome = readMember(row.outcome, marketRefreshOpenOutcomes);
  if (outcome === "invalid_request") {
    readNull(row.requestId);
    readNull(row.waitUntil);
    return Object.freeze({ outcome });
  }
  if (outcome === "manual_running") {
    return Object.freeze({
      outcome,
      requestId: readUuid(row.requestId),
      waitUntil: readIsoInstant(row.waitUntil),
    });
  }
  readNull(row.waitUntil);
  return Object.freeze({ outcome, requestId: readUuid(row.requestId) });
}

function readActive(rows: unknown): LoadActiveMarketRefreshResult {
  const row = readSingleRow(rows, activeKeys);
  const outcome = readMember(row.outcome, marketRefreshActiveOutcomes);
  if (outcome === "none") {
    readNull(row.requestId);
    readNull(row.trigger);
    readNull(row.deadlineAt);
    return Object.freeze({ outcome });
  }
  return Object.freeze({
    deadlineAt: readIsoInstant(row.deadlineAt),
    outcome,
    requestId: readUuid(row.requestId),
    trigger: readMember(row.trigger, marketRefreshTriggers),
  });
}

function readClaimed(rows: unknown): ClaimMarketRefreshRequestResult {
  const row = readSingleRow(rows, claimKeys);
  const outcome = readMember(row.outcome, marketRefreshClaimOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (outcome !== "claimed") {
    readNull(row.requestId);
    readNull(row.trigger);
    readNull(row.deadlineAt);
    if (wasReplayed) fail();
    return Object.freeze({ outcome });
  }
  return Object.freeze({
    deadlineAt: readIsoInstant(row.deadlineAt),
    outcome,
    requestId: readUuid(row.requestId),
    trigger: readMember(row.trigger, marketRefreshTriggers),
    wasReplayed,
  });
}

function readQueuedSnapshots(rows: unknown): QueueMarketRefreshSnapshotsResult {
  const row = readSingleRow(rows, queueSnapshotsKeys);
  const outcome = readMember(row.outcome, marketRefreshSnapshotQueueOutcomes);
  const queuedCount = readCount(row.queuedCount, maximumBatchSize);
  const capDeferredCount = readCount(row.capDeferredCount);
  const hasMore = readBoolean(row.hasMore);
  if (outcome !== "queued") {
    if (queuedCount !== 0 || capDeferredCount !== 0 || hasMore) fail();
    return Object.freeze({ outcome });
  }
  // A cap deferral is counted when the queue finishes, so a batch with more to come defers nothing.
  if (hasMore && capDeferredCount !== 0) fail();
  return Object.freeze({ capDeferredCount, hasMore, outcome, queuedCount });
}

function readQueuedNews(rows: unknown): QueueMarketRefreshNewsResult {
  const row = readSingleRow(rows, queueNewsKeys);
  const outcome = readMember(row.outcome, marketRefreshNewsQueueOutcomes);
  const industryTasks = readCount(row.industryTasks, maximumNewsTasks);
  const companyTasks = readCount(row.companyTasks, maximumNewsTasks);
  if (outcome !== "queued") {
    if (industryTasks !== 0 || companyTasks !== 0) fail();
    return outcome === "stale"
      ? Object.freeze({ outcome })
      : Object.freeze({ companyTasks, industryTasks, outcome });
  }
  if (industryTasks + companyTasks === 0) fail();
  return Object.freeze({ companyTasks, industryTasks, outcome });
}

function readProgress(rows: unknown): ReadMarketRefreshRequestProgressResult {
  const row = readSingleRow(rows, progressKeys);
  const outcome = readMember(row.outcome, marketRefreshProgressOutcomes);
  const pendingSnapshotJobs = readCount(row.pendingSnapshotJobs);
  const pendingNewsTasks = readCount(row.pendingNewsTasks);
  const snapshotQueueDone = readBoolean(row.snapshotQueueDone);
  const newsQueueDone = readBoolean(row.newsQueueDone);
  const deadlinePassed = readBoolean(row.deadlinePassed);
  if (outcome === "not_found") {
    readNull(row.trigger);
    readNull(row.status);
    if (
      pendingSnapshotJobs !== 0 ||
      pendingNewsTasks !== 0 ||
      snapshotQueueDone ||
      newsQueueDone ||
      deadlinePassed
    ) {
      fail();
    }
    return Object.freeze({ outcome });
  }
  return Object.freeze({
    deadlinePassed,
    newsQueueDone,
    outcome,
    pendingNewsTasks,
    pendingSnapshotJobs,
    snapshotQueueDone,
    status: readMember(row.status, marketRefreshStatuses),
    trigger: readMember(row.trigger, marketRefreshTriggers),
  });
}

function readSettled(rows: unknown): SettleMarketRefreshRequestResult {
  const row = readSingleRow(rows, settleKeys);
  const outcome = readMember(row.outcome, marketRefreshRunSettleOutcomes);
  if (outcome === "not_found" || outcome === "invalid_request") {
    readNull(row.status);
    return Object.freeze({ outcome });
  }
  const status: MarketRefreshStatus = readMember(
    row.status,
    marketRefreshStatuses,
  );
  if (
    outcome === "settled" &&
    !(terminalStatuses as readonly string[]).includes(status)
  ) {
    fail();
  }
  return Object.freeze({ outcome, status });
}

function readDeadLettered(rows: unknown): DeadLetterMarketRefreshRequestResult {
  const row = readSingleRow(rows, deadLetterKeys);
  return Object.freeze({
    outcome: readMember(row.outcome, marketRefreshDeadLetterOutcomes),
  });
}

export function createMarketRefreshRepository(
  execute: MarketRefreshQueryExecutor,
  createError: () => Error,
): MarketRefreshWebPort & MarketRefreshWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    estimateMarketRefresh: (actor: TalentIntelligenceActor) =>
      run(async () => {
        const { authUserId, memberId } = requireActor(actor);
        const rows = await execute`
          select loaded.outcome, loaded.estimate_json as "estimateJson"
          from private.estimate_market_refresh(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid) as loaded
        `;
        return readEstimated(rows);
      }),

    requestMarketRefresh: (
      actor: TalentIntelligenceActor,
      command: RequestMarketRefreshPortCommand,
    ) =>
      run(async () => {
        const { authUserId, memberId } = requireActor(actor);
        const rows = await execute`
          select asked.outcome, asked.request_id as "requestId",
            asked.estimate_json as "estimateJson", asked.was_replayed as "wasReplayed"
          from private.request_market_refresh(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${requireUuid(command.idempotencyKey)}::pg_catalog.uuid,
            ${requireUuid(command.correlationId)}::pg_catalog.uuid) as asked
        `;
        return readRequested(rows);
      }),

    loadMarketRefreshRuns: (
      actor: TalentIntelligenceActor,
      command: LoadMarketRefreshRunsPortCommand,
    ) =>
      run(async () => {
        const { authUserId, memberId } = requireActor(actor);
        const before =
          command.before === null ? null : requireUuid(command.before);
        const limit = requireInteger(
          command.limit,
          1,
          marketRefreshRunsPageMaximum,
        );
        const rows = await execute`
          select loaded.outcome, loaded.runs_json as "runsJson",
            loaded.has_more as "hasMore"
          from private.load_market_refresh_runs(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${before}::pg_catalog.uuid, ${limit}::pg_catalog.int4) as loaded
        `;
        return readRuns(rows);
      }),

    loadMarketRefreshChanges: (
      actor: TalentIntelligenceActor,
      requestId: string,
    ) =>
      run(async () => {
        const { authUserId, memberId } = requireActor(actor);
        const rows = await execute`
          select loaded.outcome, loaded.changes_json as "changesJson"
          from private.load_market_refresh_changes(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${requireUuid(requestId)}::pg_catalog.uuid) as loaded
        `;
        return readChanges(rows);
      }),

    openScheduledMarketRefresh: (correlationId: string) =>
      run(async () => {
        const rows = await execute`
          select opened.outcome, opened.request_id as "requestId",
            opened.wait_until as "waitUntil"
          from private.open_scheduled_market_refresh(
            ${requireUuid(correlationId)}::pg_catalog.uuid) as opened
        `;
        return readOpened(rows);
      }),

    loadActiveMarketRefresh: () =>
      run(async () => {
        const rows = await execute`
          select active.outcome, active.request_id as "requestId",
            active.trigger as "trigger", active.deadline_at as "deadlineAt"
          from private.load_active_market_refresh() as active
        `;
        return readActive(rows);
      }),

    claimMarketRefreshRequest: (jobRunId: string) =>
      run(async () => {
        const rows = await execute`
          select claimed.outcome, claimed.request_id as "requestId",
            claimed.trigger as "trigger", claimed.deadline_at as "deadlineAt",
            claimed.was_replayed as "wasReplayed"
          from private.claim_market_refresh_request(
            ${requireUuid(jobRunId)}::pg_catalog.uuid) as claimed
        `;
        return readClaimed(rows);
      }),

    queueMarketRefreshSnapshots: (jobRunId: string, batchSize: number) =>
      run(async () => {
        const batch = requireInteger(batchSize, 1, maximumBatchSize);
        const rows = await execute`
          select queued.outcome, queued.queued_count as "queuedCount",
            queued.cap_deferred_count as "capDeferredCount", queued.has_more as "hasMore"
          from private.queue_market_refresh_snapshots(
            ${requireUuid(jobRunId)}::pg_catalog.uuid,
            ${batch}::pg_catalog.int4) as queued
        `;
        return readQueuedSnapshots(rows);
      }),

    queueMarketRefreshNews: (
      jobRunId: string,
      correlationId: string,
      available: boolean,
    ) =>
      run(async () => {
        if (typeof available !== "boolean") throw new Error();
        const rows = await execute`
          select queued.outcome, queued.industry_tasks as "industryTasks",
            queued.company_tasks as "companyTasks"
          from private.queue_market_refresh_news(
            ${requireUuid(jobRunId)}::pg_catalog.uuid,
            ${requireUuid(correlationId)}::pg_catalog.uuid,
            ${available}::pg_catalog.bool) as queued
        `;
        return readQueuedNews(rows);
      }),

    readMarketRefreshRequestProgress: (jobRunId: string) =>
      run(async () => {
        const rows = await execute`
          select progress.outcome, progress.trigger as "trigger",
            progress.status as "status",
            progress.pending_snapshot_jobs as "pendingSnapshotJobs",
            progress.pending_news_tasks as "pendingNewsTasks",
            progress.snapshot_queue_done as "snapshotQueueDone",
            progress.news_queue_done as "newsQueueDone",
            progress.deadline_passed as "deadlinePassed"
          from private.read_market_refresh_request_progress(
            ${requireUuid(jobRunId)}::pg_catalog.uuid) as progress
        `;
        return readProgress(rows);
      }),

    settleMarketRefreshRequest: (
      jobRunId: string,
      failureCode: (typeof settleFailureCodes)[number] | null,
    ) =>
      run(async () => {
        const code =
          failureCode === null
            ? null
            : readMember(failureCode, settleFailureCodes);
        const rows = await execute`
          select settled.outcome, settled.status as "status"
          from private.settle_market_refresh_request(
            ${requireUuid(jobRunId)}::pg_catalog.uuid,
            ${code}::pg_catalog.text) as settled
        `;
        return readSettled(rows);
      }),

    deadLetterMarketRefreshRequest: (jobRunId: string) =>
      run(async () => {
        const rows = await execute`
          select dead.outcome
          from private.dead_letter_market_refresh_request(
            ${requireUuid(jobRunId)}::pg_catalog.uuid) as dead
        `;
        return readDeadLettered(rows);
      }),
  });
}
