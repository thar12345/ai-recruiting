import {
  autonomousSourcingReviewDwellMaxMs,
  autonomousSourcingReviewMetricsSplits,
  autonomousSourcingSignalBuckets,
  autonomousSourcingTargetSourceGroups,
  isAutonomousSourcingApprovalCountsValid,
  isAutonomousSourcingDecisionTimeValid,
  type AutonomousSourcingApprovalCounts,
  type AutonomousSourcingDecisionTime,
  type AutonomousSourcingReviewMetricsSplit,
} from "@provena/domain";
import {
  isValidAutonomousSourcingReviewMetricsQuery,
  type AutonomousSourcingActor,
  type AutonomousSourcingCycleStatus,
  type AutonomousSourcingReviewMetricsCycleRow,
  type AutonomousSourcingReviewMetricsGroup,
  type AutonomousSourcingReviewMetricsGroupKey,
  type AutonomousSourcingReviewMetricsGroupRow,
  type AutonomousSourcingReviewMetricsPort,
  type AutonomousSourcingReviewMetricsQuery,
  type AutonomousSourcingReviewMetricsRoleRow,
  type AutonomousSourcingReviewMetricsSignalRow,
  type AutonomousSourcingReviewMetricsView,
  type LoadAutonomousSourcingReviewMetricsPortResult,
} from "@provena/application";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableInteger,
  readNullableMember,
  readNullableTimestampText,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingReviewMetricsQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this
 * adapter was not written for is refused instead of half-read. The arithmetic the page relies
 * on is checked too: every figure has approved no more than decided and decided no more than
 * shown, the verdicts, the company groups and (when the list is not cut) the cycles each add
 * up to the queue, no signal row is larger than the queue, a median is no more than the
 * slowest tenth and no more than the dwell maximum, and across Roles the groups of a split add
 * up to the Roles. A result that breaks one of them is a failed read, which the page draws as
 * unavailable and never as a smaller number. Identifiers are normalized before any query. A
 * row is never logged or echoed.
 */

const cycleStatuses = [
  "queued",
  "planning",
  "searching",
  "judging",
  "reviewing",
  "completed",
  "failed",
] as const satisfies readonly AutonomousSourcingCycleStatus[];

const maximumCycleRows = 100;
const maximumRoleRows = 500;
const millisecondsPerDay = 86_400_000;

const loadKeys = ["outcome", "metricsJson"] as const;
const metricsKeys = ["scope", "groups", "perRole", "perRoleTruncated"] as const;
const scopeKeys = [
  "roleId",
  "asOf",
  "windowStartsAt",
  "split",
  "rolesIncluded",
  "cyclesIncluded",
] as const;
const groupKeys = [
  "key",
  "queue",
  "rejectSample",
  "byCycle",
  "byCycleTruncated",
  "byVerdict",
  "byGroup",
  "bySignal",
  "decisionTime",
] as const;
const keyKeys = [
  "judgePromptVersionId",
  "judgePromptVersionNumber",
  "policyVersionId",
  "policyVersionNumber",
] as const;
const countKeys = ["shown", "decided", "approved"] as const;
const cycleRowKeys = [
  "cycleId",
  "cycleNumber",
  "status",
  "roleCount",
  ...countKeys,
] as const;
const groupRowKeys = ["group", ...countKeys] as const;
const signalRowKeys = ["bucket", ...countKeys] as const;
const verdictKeys = ["strong", "maybe"] as const;
const timeKeys = [
  "count",
  "missingCount",
  "clampedCount",
  "medianMs",
  "p90Ms",
] as const;
const roleRowKeys = ["roleId", "queue", "rejectSample"] as const;

function fail(): never {
  throw new Error(
    "Invalid autonomous sourcing review metrics database result.",
  );
}

function readCounts(value: unknown): AutonomousSourcingApprovalCounts {
  const record = readRecord(value, countKeys);
  return readCountFields(record);
}

/** The shown, decided and approved fields of an object that has others too. */
function readCountFields(
  record: Readonly<Record<string, unknown>>,
): AutonomousSourcingApprovalCounts {
  const counts = {
    approved: readInteger(record.approved, 0),
    decided: readInteger(record.decided, 0),
    shown: readInteger(record.shown, 0),
  };
  if (!isAutonomousSourcingApprovalCountsValid(counts)) fail();
  return Object.freeze(counts);
}

function sumCounts(
  parts: readonly AutonomousSourcingApprovalCounts[],
): AutonomousSourcingApprovalCounts {
  return {
    approved: parts.reduce((total, part) => total + part.approved, 0),
    decided: parts.reduce((total, part) => total + part.decided, 0),
    shown: parts.reduce((total, part) => total + part.shown, 0),
  };
}

function sameCounts(
  left: AutonomousSourcingApprovalCounts,
  right: AutonomousSourcingApprovalCounts,
): boolean {
  return (
    left.shown === right.shown &&
    left.decided === right.decided &&
    left.approved === right.approved
  );
}

function within(
  part: AutonomousSourcingApprovalCounts,
  whole: AutonomousSourcingApprovalCounts,
): boolean {
  return (
    part.shown <= whole.shown &&
    part.decided <= whole.decided &&
    part.approved <= whole.approved
  );
}

function readDate(value: unknown): Date {
  return new Date(readTimestampText(value));
}

function readKey(
  value: unknown,
  split: AutonomousSourcingReviewMetricsSplit,
): AutonomousSourcingReviewMetricsGroupKey {
  const record = readRecord(value, keyKeys);
  const key = {
    judgePromptVersionId: readNullableUuid(record.judgePromptVersionId),
    judgePromptVersionNumber: readNullableInteger(
      record.judgePromptVersionNumber,
      1,
    ),
    policyVersionId: readNullableUuid(record.policyVersionId),
    policyVersionNumber: readNullableInteger(record.policyVersionNumber, 1),
  };
  const promptGiven =
    key.judgePromptVersionId !== null || key.judgePromptVersionNumber !== null;
  const policyGiven =
    key.policyVersionId !== null || key.policyVersionNumber !== null;
  // The key names a version, id and number together, in the dimension of the split and in no other.
  if (
    (key.judgePromptVersionId === null) !==
      (key.judgePromptVersionNumber === null) ||
    (key.policyVersionId === null) !== (key.policyVersionNumber === null) ||
    promptGiven !== (split === "judge_prompt") ||
    policyGiven !== (split === "policy")
  ) {
    fail();
  }
  return Object.freeze(key);
}

function readCycleRow(
  value: unknown,
  scopedToRole: boolean,
): AutonomousSourcingReviewMetricsCycleRow {
  const record = readRecord(value, cycleRowKeys);
  const counts = readCountFields(record);
  const cycleId = readNullableUuid(record.cycleId);
  const status = readNullableMember(record.status, cycleStatuses);
  const roleCount = readInteger(record.roleCount, 1);
  // One Role lists each of its cycles, with its status and one Role; every Role lists each
  // cycle number, which is no one cycle and has no status.
  if (scopedToRole) {
    if (cycleId === null || status === null || roleCount !== 1) fail();
  } else if (cycleId !== null || status !== null) {
    fail();
  }
  return Object.freeze({
    ...counts,
    cycleId,
    cycleNumber: readInteger(record.cycleNumber, 1),
    roleCount,
    status,
  });
}

function readDecisionTime(value: unknown): AutonomousSourcingDecisionTime {
  const record = readRecord(value, timeKeys);
  const time = {
    clampedCount: readInteger(record.clampedCount, 0),
    count: readInteger(record.count, 0),
    medianMs: readNullableInteger(
      record.medianMs,
      0,
      autonomousSourcingReviewDwellMaxMs,
    ),
    missingCount: readInteger(record.missingCount, 0),
    p90Ms: readNullableInteger(
      record.p90Ms,
      0,
      autonomousSourcingReviewDwellMaxMs,
    ),
  };
  if (!isAutonomousSourcingDecisionTimeValid(time)) fail();
  return Object.freeze(time);
}

function readGroup(
  value: unknown,
  split: AutonomousSourcingReviewMetricsSplit,
  scopedToRole: boolean,
): AutonomousSourcingReviewMetricsGroup {
  const record = readRecord(value, groupKeys);
  const key = readKey(record.key, split);
  const queue = readCounts(record.queue);
  const rejectSample = readCounts(record.rejectSample);

  const verdicts = readRecord(record.byVerdict, verdictKeys);
  const strong = readCounts(verdicts.strong);
  const maybe = readCounts(verdicts.maybe);
  // The two verdicts are the whole queue.
  if (!sameCounts(sumCounts([strong, maybe]), queue)) fail();

  if (!Array.isArray(record.byGroup)) fail();
  if (record.byGroup.length !== autonomousSourcingTargetSourceGroups.length) {
    fail();
  }
  const byGroup = record.byGroup.map(
    (item, index): AutonomousSourcingReviewMetricsGroupRow => {
      const row = readRecord(item, groupRowKeys);
      const group = readMember(row.group, autonomousSourcingTargetSourceGroups);
      if (group !== autonomousSourcingTargetSourceGroups[index]) fail();
      return Object.freeze({ ...readCountFields(row), group });
    },
  );
  // Every queued result has one company group.
  if (!sameCounts(sumCounts(byGroup), queue)) fail();

  if (!Array.isArray(record.bySignal)) fail();
  if (record.bySignal.length !== autonomousSourcingSignalBuckets.length) fail();
  const bySignal = record.bySignal.map(
    (item, index): AutonomousSourcingReviewMetricsSignalRow => {
      const row = readRecord(item, signalRowKeys);
      const bucket = readMember(row.bucket, autonomousSourcingSignalBuckets);
      if (bucket !== autonomousSourcingSignalBuckets[index]) fail();
      const counts = readCountFields(row);
      // Rows overlap, so none adds up to the queue, but none is larger than it.
      if (!within(counts, queue)) fail();
      return Object.freeze({ ...counts, bucket });
    },
  );

  const byCycleTruncated = readBoolean(record.byCycleTruncated);
  if (
    !Array.isArray(record.byCycle) ||
    record.byCycle.length > maximumCycleRows
  ) {
    fail();
  }
  // The read lists at most 100 and says more exist only when it stopped at 100.
  if (byCycleTruncated && record.byCycle.length !== maximumCycleRows) fail();
  const byCycle = record.byCycle.map((item) =>
    readCycleRow(item, scopedToRole),
  );
  const cycleNumbers = byCycle.map((row) => row.cycleNumber);
  // Newest first for one Role, oldest first across Roles, each once.
  if (
    cycleNumbers.some((number, index) =>
      index === 0
        ? false
        : scopedToRole
          ? number >= cycleNumbers[index - 1]!
          : number <= cycleNumbers[index - 1]!,
    )
  ) {
    fail();
  }
  const cycleTotal = sumCounts(byCycle);
  if (
    byCycleTruncated
      ? !within(cycleTotal, queue)
      : !sameCounts(cycleTotal, queue)
  ) {
    fail();
  }

  const decisionTime = readDecisionTime(record.decisionTime);
  // A dwell time belongs to an original decision, and every original decision is a decided result.
  if (decisionTime.count + decisionTime.missingCount > queue.decided) fail();

  return Object.freeze({
    byCycle: Object.freeze(byCycle),
    byCycleTruncated,
    byGroup: Object.freeze(byGroup),
    bySignal: Object.freeze(bySignal),
    byVerdict: Object.freeze({ maybe, strong }),
    decisionTime,
    key,
    queue,
    rejectSample,
  });
}

function readRoleRow(value: unknown): AutonomousSourcingReviewMetricsRoleRow {
  const record = readRecord(value, roleRowKeys);
  return Object.freeze({
    queue: readCounts(record.queue),
    rejectSample: readCounts(record.rejectSample),
    roleId: readUuid(record.roleId),
  });
}

function readView(
  value: unknown,
  query: AutonomousSourcingReviewMetricsQuery,
): AutonomousSourcingReviewMetricsView {
  const record = readRecord(value, metricsKeys);
  const scope = readRecord(record.scope, scopeKeys);

  const roleId = readNullableUuid(scope.roleId);
  const split = readMember(scope.split, autonomousSourcingReviewMetricsSplits);
  const asOf = readDate(scope.asOf);
  const windowStartsAtText = readNullableTimestampText(scope.windowStartsAt);
  const windowStartsAt =
    windowStartsAtText === null ? null : new Date(windowStartsAtText);
  const rolesIncluded = readInteger(scope.rolesIncluded, 0);
  const cyclesIncluded = readInteger(scope.cyclesIncluded, 0);
  // The read answers the question that was asked, the window starts that many whole days
  // before the as-of time, and a Role scope holds at most that Role.
  if (
    roleId !== query.roleId ||
    split !== query.split ||
    asOf.getTime() !== query.asOf.getTime() ||
    (windowStartsAt === null) !== (query.windowDays === null) ||
    (windowStartsAt !== null &&
      query.windowDays !== null &&
      windowStartsAt.getTime() !==
        asOf.getTime() - query.windowDays * millisecondsPerDay) ||
    (roleId !== null && rolesIncluded > 1) ||
    rolesIncluded > cyclesIncluded
  ) {
    fail();
  }

  if (!Array.isArray(record.groups)) fail();
  const scopedToRole = roleId !== null;
  const groups = record.groups.map((item) =>
    readGroup(item, split, scopedToRole),
  );
  // No split is one group, always. A split has a group for each version of its cycles, newest first.
  if (split === "none" ? groups.length !== 1 : false) fail();
  if (split !== "none") {
    const versions = groups.map((group) =>
      split === "judge_prompt"
        ? group.key.judgePromptVersionNumber!
        : group.key.policyVersionNumber!,
    );
    const ids = groups.map((group) =>
      split === "judge_prompt"
        ? group.key.judgePromptVersionId!
        : group.key.policyVersionId!,
    );
    if (
      versions.some(
        (version, index) => index > 0 && version >= versions[index - 1]!,
      ) ||
      new Set(ids).size !== ids.length
    ) {
      fail();
    }
  }
  if (cyclesIncluded === 0 && groups.some((group) => group.queue.shown !== 0)) {
    fail();
  }

  let perRole: readonly AutonomousSourcingReviewMetricsRoleRow[] | null = null;
  let perRoleTruncated: boolean | null = null;
  if (roleId !== null) {
    if (record.perRole !== null || record.perRoleTruncated !== null) fail();
  } else {
    if (
      !Array.isArray(record.perRole) ||
      record.perRole.length > maximumRoleRows
    ) {
      fail();
    }
    perRoleTruncated = readBoolean(record.perRoleTruncated);
    if (perRoleTruncated && record.perRole.length !== maximumRoleRows) fail();
    const rows = record.perRole.map(readRoleRow);
    // Most decided first, then by identifier, each Role once.
    if (new Set(rows.map((row) => row.roleId)).size !== rows.length) fail();
    if (
      rows.some(
        (row, index) =>
          index > 0 &&
          (row.queue.decided > rows[index - 1]!.queue.decided ||
            (row.queue.decided === rows[index - 1]!.queue.decided &&
              row.roleId <= rows[index - 1]!.roleId)),
      )
    ) {
      fail();
    }
    if (!perRoleTruncated) {
      // Every Role with a cycle in scope is listed. The groups of a split partition the queues and
      // the samples of the Roles, except that a cycle that pinned no judge prompt belongs to no
      // judge prompt group, so those groups can hold less than the Roles do and never more.
      if (rows.length !== rolesIncluded) fail();
      const groupQueue = sumCounts(groups.map((group) => group.queue));
      const groupSample = sumCounts(groups.map((group) => group.rejectSample));
      const roleQueue = sumCounts(rows.map((row) => row.queue));
      const roleSample = sumCounts(rows.map((row) => row.rejectSample));
      const partitions =
        split === "judge_prompt"
          ? within(groupQueue, roleQueue) && within(groupSample, roleSample)
          : sameCounts(groupQueue, roleQueue) &&
            sameCounts(groupSample, roleSample);
      if (!partitions) fail();
    } else if (rows.length > rolesIncluded) {
      fail();
    }
    perRole = Object.freeze(rows);
  }

  return Object.freeze({
    groups: Object.freeze(groups),
    perRole,
    perRoleTruncated,
    scope: Object.freeze({
      asOf,
      cyclesIncluded,
      roleId,
      rolesIncluded,
      split,
      windowStartsAt,
    }),
  });
}

/** The web door: how well one Role's, or every Role's, review queue works. */
export function createAutonomousSourcingReviewMetricsRepository(
  execute: AutonomousSourcingReviewMetricsQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingReviewMetricsPort {
  return Object.freeze({
    async loadAutonomousSourcingReviewMetrics(
      actor: AutonomousSourcingActor,
      query: AutonomousSourcingReviewMetricsQuery,
    ): Promise<LoadAutonomousSourcingReviewMetricsPortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const roleId =
          query.roleId === null ? null : normalizeUuidInput(query.roleId);
        if (
          memberId === null ||
          authUserId === null ||
          (query.roleId !== null && roleId === null) ||
          !isValidAutonomousSourcingReviewMetricsQuery(query)
        ) {
          throw new Error();
        }
        const asked: AutonomousSourcingReviewMetricsQuery = Object.freeze({
          ...query,
          roleId,
        });
        const rows = await execute`
          select loaded.outcome,
            loaded.metrics_json as "metricsJson"
          from private.load_autonomous_sourcing_review_metrics(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${asked.asOf.toISOString()}::pg_catalog.timestamptz,
            ${asked.windowDays}::pg_catalog.int4, ${asked.split}::pg_catalog.text) as loaded
        `;
        const row = readSingleRow(rows, loadKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "invalid_request" ||
          row.outcome === "role_not_found"
        ) {
          if (row.metricsJson !== null) throw new Error();
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          view: readView(row.metricsJson, asked),
        });
      } catch {
        throw createError();
      }
    },
  });
}
