import {
  autonomousSourcingMonthlyCapOutcomes,
  autonomousSourcingOutsideCycleSpendKinds,
  autonomousSourcingPauseReasons,
  type AutonomousSourcingCostPart,
  type AutonomousSourcingMonthlyCapOutcome,
  type AutonomousSourcingOutsideCycleSpendKind,
} from "@provena/domain";
import {
  isValidAutonomousSourcingMonthlyCapMicroUsd,
  type AutonomousSourcingActivityCycle,
  type AutonomousSourcingActivityPort,
  type AutonomousSourcingActivityView,
  type AutonomousSourcingActor,
  type AutonomousSourcingCycleStatus,
  type AutonomousSourcingMonthPart,
  type AutonomousSourcingOutsideCycleSpendRow,
  type AutonomousSourcingOutsideCycleSpendStatus,
  type AutonomousSourcingStopReason,
  type LoadAutonomousSourcingActivityPortResult,
  type SetAutonomousSourcingMonthlyCapCommand,
  type SetAutonomousSourcingMonthlyCapResult,
} from "@provena/application";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableInteger,
  readNullableMember,
  readNullableString,
  readNullableTimestampText,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingActivityQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision
 * this adapter was not written for is refused instead of half-read. The arithmetic the
 * page relies on is checked too: a cycle's search and agent costs add up to its stored
 * cost, a known cost never exceeds the amount counted, and the month's four sources add
 * up to the number the paid doors read. A result that breaks one of them is a failed read,
 * which the page draws as unavailable and never as a smaller number. Identifiers are
 * normalized before any query. A row is never logged or echoed.
 */

const stopReasons = [
  "not_enabled",
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "provider_rate_limited",
  "provider_unavailable",
  "lookup_budget_exhausted",
  "persona_prompt_unavailable",
  "persona_agent_unavailable",
  "persona_budget_exhausted",
  "sourcing_search_active",
  "search_budget_exhausted",
  "judge_prompt_unavailable",
  "judge_unavailable",
  "judge_budget_exhausted",
] as const satisfies readonly AutonomousSourcingStopReason[];
const cycleStatuses = [
  "queued",
  "planning",
  "searching",
  "judging",
  "reviewing",
  "completed",
  "failed",
] as const satisfies readonly AutonomousSourcingCycleStatus[];
const cycleTriggers = ["switch_on", "threshold", "manual"] as const;
const endedStatuses: readonly AutonomousSourcingCycleStatus[] = [
  "completed",
  "failed",
];

/** The statuses of each kind of spend outside cycles: a build, a lookup and a learning run. */
const outsideStatuses = {
  company_check: [
    "dispatching",
    "resolved",
    "unresolved",
    "failed",
    "ambiguous",
    "interrupted",
    "not_sent",
  ],
  learning_run: ["queued", "drafting", "completed", "superseded", "failed"],
  target_list_build: [
    "queued",
    "researching",
    "confirming",
    "completed",
    "failed",
  ],
} as const satisfies Record<
  AutonomousSourcingOutsideCycleSpendKind,
  readonly AutonomousSourcingOutsideCycleSpendStatus[]
>;

const maximumListed = 100;
const maximumAmount = 1_000_000_000_000;

const loadKeys = [
  "outcome",
  "settingsJson",
  "monthJson",
  "cyclesJson",
  "cyclesTruncated",
  "otherJson",
  "otherTruncated",
] as const;
const settingsKeys = [
  "hasSettings",
  "enabled",
  "lockVersion",
  "pauseReason",
  "monthlyCapMicroUsd",
  "policyMonthlyCapMicroUsd",
  "effectiveCapMicroUsd",
] as const;
const monthKeys = [
  "monthStartsAt",
  "monthResetsAt",
  "spentMicroUsd",
  "inFlightMicroUsd",
  "capReached",
  "parts",
] as const;
const partsKeys = [
  "cycles",
  "targetListBuilds",
  "companyChecks",
  "learningRuns",
] as const;
const partKeys = ["count", "exa", "ai"] as const;
const costKeys = ["chargedMicroUsd", "knownMicroUsd", "unknownCount"] as const;
const cycleKeys = [
  "cycleId",
  "cycleNumber",
  "status",
  "trigger",
  "stopReason",
  "failureReason",
  "createdAt",
  "startedAt",
  "completedAt",
  "counts",
  "spend",
] as const;
const countKeys = [
  "companiesPlanned",
  "searched",
  "profilesFound",
  "judged",
  "queued",
  "rejectSamples",
  "waiting",
  "approved",
  "rejected",
] as const;
const spendKeys = ["chargedMicroUsd", "exa", "ai", "callsInFlight"] as const;
const otherKeys = ["kind", "id", "createdAt", "status", "exa", "ai"] as const;

function fail(): never {
  throw new Error("Invalid autonomous sourcing activity database result.");
}

function readCostPart(value: unknown): AutonomousSourcingCostPart {
  const record = readRecord(value, costKeys);
  const chargedMicroUsd = readInteger(record.chargedMicroUsd, 0, maximumAmount);
  const knownMicroUsd = readInteger(record.knownMicroUsd, 0, maximumAmount);
  const unknownCount = readInteger(record.unknownCount, 0);
  // What is known is a part of what the cap counted, never more.
  if (knownMicroUsd > chargedMicroUsd) fail();
  return Object.freeze({ chargedMicroUsd, knownMicroUsd, unknownCount });
}

function readNullableCostPart(
  value: unknown,
): AutonomousSourcingCostPart | null {
  return value === null ? null : readCostPart(value);
}

function readDateText(value: unknown): Date {
  return new Date(readTimestampText(value));
}

function readNullableDateText(value: unknown): Date | null {
  const text = readNullableTimestampText(value);
  return text === null ? null : new Date(text);
}

function readSettings(
  value: unknown,
): AutonomousSourcingActivityView["settings"] {
  const record = readRecord(value, settingsKeys);
  const hasSettings = readBoolean(record.hasSettings);
  const enabled = readBoolean(record.enabled);
  const lockVersion = readInteger(record.lockVersion, 0);
  const pauseReason = readNullableMember(
    record.pauseReason,
    autonomousSourcingPauseReasons,
  );
  const monthlyCapMicroUsd = readNullableInteger(
    record.monthlyCapMicroUsd,
    1,
    maximumAmount,
  );
  const policyMonthlyCapMicroUsd = readInteger(
    record.policyMonthlyCapMicroUsd,
    1,
    maximumAmount,
  );
  const effectiveCapMicroUsd = readInteger(
    record.effectiveCapMicroUsd,
    1,
    maximumAmount,
  );
  // A Role that was never switched on has no row, so nothing to hold a cap, a pause or a lock.
  if (
    !hasSettings &&
    (enabled ||
      lockVersion !== 0 ||
      pauseReason !== null ||
      monthlyCapMicroUsd !== null)
  ) {
    fail();
  }
  // Only a Role that is switched on can be paused.
  if (pauseReason !== null && !enabled) fail();
  if (
    effectiveCapMicroUsd !== (monthlyCapMicroUsd ?? policyMonthlyCapMicroUsd)
  ) {
    fail();
  }
  return Object.freeze({
    effectiveCapMicroUsd,
    enabled,
    hasSettings,
    lockVersion,
    monthlyCapMicroUsd,
    pauseReason,
    policyMonthlyCapMicroUsd,
  });
}

/** Which of a source's two costs it has: the other is null. */
type PartShape = "both" | "exa_only" | "ai_only";

function readMonthPart(
  value: unknown,
  shape: PartShape,
): AutonomousSourcingMonthPart {
  const record = readRecord(value, partKeys);
  const exa = readNullableCostPart(record.exa);
  const ai = readNullableCostPart(record.ai);
  if ((exa === null) !== (shape === "ai_only")) fail();
  if ((ai === null) !== (shape === "exa_only")) fail();
  return Object.freeze({ ai, count: readInteger(record.count, 0), exa });
}

function charged(part: AutonomousSourcingMonthPart): number {
  return (part.exa?.chargedMicroUsd ?? 0) + (part.ai?.chargedMicroUsd ?? 0);
}

function readMonth(value: unknown): AutonomousSourcingActivityView["month"] {
  const record = readRecord(value, monthKeys);
  const parts = readRecord(record.parts, partsKeys);
  const cycles = readMonthPart(parts.cycles, "both");
  const targetListBuilds = readMonthPart(parts.targetListBuilds, "both");
  const companyChecks = readMonthPart(parts.companyChecks, "exa_only");
  const learningRuns = readMonthPart(parts.learningRuns, "ai_only");
  const spentMicroUsd = readInteger(record.spentMicroUsd, 0, maximumAmount);
  // The four sources add up to the number every paid door reads, exactly.
  if (
    charged(cycles) +
      charged(targetListBuilds) +
      charged(companyChecks) +
      charged(learningRuns) !==
    spentMicroUsd
  ) {
    fail();
  }
  const startsAt = readDateText(record.monthStartsAt);
  const resetsAt = readDateText(record.monthResetsAt);
  if (resetsAt.getTime() <= startsAt.getTime()) fail();
  return Object.freeze({
    capReached: readBoolean(record.capReached),
    inFlightMicroUsd: readInteger(record.inFlightMicroUsd, 0, maximumAmount),
    parts: Object.freeze({
      companyChecks,
      cycles,
      learningRuns,
      targetListBuilds,
    }),
    resetsAt,
    spentMicroUsd,
    startsAt,
  });
}

function readCycle(value: unknown): AutonomousSourcingActivityCycle {
  const record = readRecord(value, cycleKeys);
  const status = readMember(record.status, cycleStatuses);
  const stopReason = readNullableMember(record.stopReason, stopReasons);
  const failureReason = readNullableString(record.failureReason);
  const completedAt = readNullableDateText(record.completedAt);
  const counts = readRecord(record.counts, countKeys);
  const spend = readRecord(record.spend, spendKeys);
  const exa = readCostPart(spend.exa);
  const ai = readCostPart(spend.ai);
  const chargedMicroUsd = readInteger(spend.chargedMicroUsd, 0, maximumAmount);
  // A cycle's search cost and agent cost are its stored cost.
  if (chargedMicroUsd !== exa.chargedMicroUsd + ai.chargedMicroUsd) fail();
  // The same rules the cycles table keeps: a stop reason only on a completed cycle, a
  // failure reason only on a failed one, and an end time exactly when it has ended.
  if (stopReason !== null && status !== "completed") fail();
  if (failureReason !== null && (status !== "failed" || failureReason === "")) {
    fail();
  }
  if ((completedAt === null) === endedStatuses.includes(status)) fail();
  return Object.freeze({
    completedAt,
    counts: Object.freeze({
      approved: readInteger(counts.approved, 0),
      companiesPlanned: readInteger(counts.companiesPlanned, 0),
      judged: readInteger(counts.judged, 0),
      profilesFound: readInteger(counts.profilesFound, 0),
      queued: readInteger(counts.queued, 0),
      rejectSamples: readInteger(counts.rejectSamples, 0),
      rejected: readInteger(counts.rejected, 0),
      searched: readInteger(counts.searched, 0),
      waiting: readInteger(counts.waiting, 0),
    }),
    createdAt: readDateText(record.createdAt),
    cycleId: readUuid(record.cycleId),
    cycleNumber: readInteger(record.cycleNumber, 1),
    failureReason,
    spend: Object.freeze({
      ai,
      callsInFlight: readInteger(spend.callsInFlight, 0),
      chargedMicroUsd,
      exa,
    }),
    startedAt: readNullableDateText(record.startedAt),
    status,
    stopReason,
    trigger: readMember(record.trigger, cycleTriggers),
  });
}

function readOutsideRow(
  value: unknown,
): AutonomousSourcingOutsideCycleSpendRow {
  const record = readRecord(value, otherKeys);
  const kind = readMember(
    record.kind,
    autonomousSourcingOutsideCycleSpendKinds,
  );
  const exa = readNullableCostPart(record.exa);
  const ai = readNullableCostPart(record.ai);
  // A build has both costs, a company check only a search cost and a learning run only an agent cost.
  if ((exa === null) !== (kind === "learning_run")) fail();
  if ((ai === null) !== (kind === "company_check")) fail();
  return Object.freeze({
    ai,
    createdAt: readDateText(record.createdAt),
    exa,
    id: readUuid(record.id),
    kind,
    status: readMember(record.status, outsideStatuses[kind]),
  });
}

function readList<T>(
  value: unknown,
  truncated: unknown,
  read: (item: unknown) => T,
): Readonly<{ items: readonly T[]; truncated: boolean }> {
  if (!Array.isArray(value) || value.length > maximumListed) fail();
  const flag = readBoolean(truncated);
  // The read lists at most 100 and says more exist only when it stopped at 100.
  if (flag && value.length !== maximumListed) fail();
  return Object.freeze({
    items: Object.freeze(value.map(read)),
    truncated: flag,
  });
}

function readActivityView(
  row: Readonly<Record<string, unknown>>,
): AutonomousSourcingActivityView {
  const settings = readSettings(row.settingsJson);
  const month = readMonth(row.monthJson);
  const cycles = readList(row.cyclesJson, row.cyclesTruncated, readCycle);
  const other = readList(row.otherJson, row.otherTruncated, readOutsideRow);
  // Newest first, each cycle once.
  if (
    cycles.items.some(
      (cycle, index) =>
        index > 0 && cycle.cycleNumber >= cycles.items[index - 1]!.cycleNumber,
    )
  ) {
    fail();
  }
  if (
    other.items.some(
      (item, index) =>
        index > 0 &&
        item.createdAt.getTime() > other.items[index - 1]!.createdAt.getTime(),
    ) ||
    new Set(other.items.map((item) => item.id)).size !== other.items.length
  ) {
    fail();
  }
  return Object.freeze({
    cycles: cycles.items,
    cyclesTruncated: cycles.truncated,
    month,
    other: other.items,
    otherTruncated: other.truncated,
    settings,
  });
}

const capKeys = [
  "outcome",
  "monthlyCapMicroUsd",
  "effectiveCapMicroUsd",
  "pauseReason",
  "pauseDeferred",
  "lockVersion",
  "wasReplayed",
] as const;
/** Refused before the Role's settings were read: nothing about them is known. */
const bareCapOutcomes: readonly AutonomousSourcingMonthlyCapOutcome[] = [
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
];

function readCapResult(
  row: Readonly<Record<string, unknown>>,
): SetAutonomousSourcingMonthlyCapResult {
  const outcome = readMember(row.outcome, autonomousSourcingMonthlyCapOutcomes);
  const pauseDeferred = readBoolean(row.pauseDeferred);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (wasReplayed !== (outcome === "replayed")) fail();
  if (bareCapOutcomes.includes(outcome)) {
    if (
      row.monthlyCapMicroUsd !== null ||
      row.effectiveCapMicroUsd !== null ||
      row.pauseReason !== null ||
      row.lockVersion !== null ||
      pauseDeferred
    ) {
      fail();
    }
    return Object.freeze({
      effectiveCapMicroUsd: null,
      lockVersion: null,
      monthlyCapMicroUsd: null,
      outcome,
      pauseDeferred: false,
      pauseReason: null,
      wasReplayed: false,
    });
  }
  const monthlyCapMicroUsd = readNullableInteger(
    row.monthlyCapMicroUsd,
    1,
    maximumAmount,
  );
  if (!isValidAutonomousSourcingMonthlyCapMicroUsd(monthlyCapMicroUsd)) fail();
  const effectiveCapMicroUsd = readInteger(
    row.effectiveCapMicroUsd,
    1,
    maximumAmount,
  );
  const pauseReason = readNullableMember(
    row.pauseReason,
    autonomousSourcingPauseReasons,
  );
  const lockVersion = readInteger(row.lockVersion, 0);
  if (
    monthlyCapMicroUsd !== null &&
    effectiveCapMicroUsd !== monthlyCapMicroUsd
  ) {
    fail();
  }
  // A Role never switched on has no row: no cap, no pause, lock version 0.
  if (
    outcome === "not_switched_on" &&
    (monthlyCapMicroUsd !== null || pauseReason !== null || lockVersion !== 0)
  ) {
    fail();
  }
  // A pause or a clearing says which pause the Role holds, and a deferral is only
  // reported for a cap that was saved or replayed.
  if (outcome === "paused" && pauseReason === null) fail();
  if (outcome === "unpaused" && pauseReason !== null) fail();
  if (pauseDeferred && outcome !== "saved" && outcome !== "replayed") {
    fail();
  }
  return Object.freeze({
    effectiveCapMicroUsd,
    lockVersion,
    monthlyCapMicroUsd,
    outcome,
    pauseDeferred,
    pauseReason,
    wasReplayed,
  });
}

/** The web doors: a Role's activity, and its monthly cap. */
export function createAutonomousSourcingActivityRepository(
  execute: AutonomousSourcingActivityQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingActivityPort {
  return Object.freeze({
    async loadAutonomousSourcingActivity(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<LoadAutonomousSourcingActivityPortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const role = normalizeUuidInput(roleId);
        if (memberId === null || authUserId === null || role === null) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome,
            loaded.settings_json as "settingsJson",
            loaded.month_json as "monthJson",
            loaded.cycles_json as "cyclesJson",
            loaded.cycles_truncated as "cyclesTruncated",
            loaded.other_json as "otherJson",
            loaded.other_truncated as "otherTruncated"
          from private.load_autonomous_sourcing_activity(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, loadKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          if (loadKeys.some((key) => key !== "outcome" && row[key] !== null)) {
            throw new Error();
          }
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          view: readActivityView(row),
        });
      } catch {
        throw createError();
      }
    },
    async setAutonomousSourcingMonthlyCap(
      command: SetAutonomousSourcingMonthlyCapCommand,
    ): Promise<SetAutonomousSourcingMonthlyCapResult> {
      try {
        const memberId = normalizeUuidInput(command.actorMemberId);
        const authUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          memberId === null ||
          authUserId === null ||
          roleId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0 ||
          !isValidAutonomousSourcingMonthlyCapMicroUsd(
            command.monthlyCapMicroUsd,
          )
        ) {
          throw new Error();
        }
        const rows = await execute`
          select capped.outcome,
            capped.monthly_cap_micro_usd as "monthlyCapMicroUsd",
            capped.effective_cap_micro_usd as "effectiveCapMicroUsd",
            capped.pause_reason as "pauseReason",
            capped.pause_deferred as "pauseDeferred",
            capped.lock_version as "lockVersion",
            capped.was_replayed as "wasReplayed"
          from private.set_autonomous_sourcing_monthly_cap(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.monthlyCapMicroUsd}::pg_catalog.int8,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid) as capped
        `;
        return readCapResult(readSingleRow(rows, capKeys));
      } catch {
        throw createError();
      }
    },
  });
}
