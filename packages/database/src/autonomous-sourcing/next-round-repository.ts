import type {
  AutonomousSourcingActor,
  AutonomousSourcingCycleStatus,
  AutonomousSourcingNextRoundPort,
  AutonomousSourcingPersonaAdvancePort,
  AutonomousSourcingPersonaVisit,
  AutonomousSourcingRoleNextRoundSummary,
  AutonomousSourcingStopReason,
  LoadAutonomousSourcingRoleSummaryPortResult,
  LoadAutonomousSourcingWeekRulePortResult,
  OpenAutonomousSourcingPersonaCyclePortCommand,
  OpenNextAutonomousSourcingPersonaCyclePortResult,
  PauseAutonomousSourcingByMemberCommand,
  PauseAutonomousSourcingByMemberResult,
  RequestAutonomousSourcingExtraRoundCommand,
  RequestAutonomousSourcingExtraRoundResult,
  ResumeAutonomousSourcingV2Command,
  ResumeAutonomousSourcingV2Result,
  UpdateRoleWeeklyApprovalTargetCommand,
  UpdateRoleWeeklyApprovalTargetResult,
} from "@provena/application";
import {
  autonomousSourcingAdvanceWaitStates,
  autonomousSourcingCycleTriggers,
  autonomousSourcingExtraRoundOutcomes,
  autonomousSourcingMemberPauseOutcomes,
  autonomousSourcingNextPersonaCycleExtraOutcomes,
  autonomousSourcingNextRoundHolds,
  autonomousSourcingPauseReasons,
  autonomousSourcingPersonaCycleOpenOutcomes,
  autonomousSourcingPersonaModes,
  autonomousSourcingPersonaVisitOutcomes,
  autonomousSourcingResumeLifted,
  autonomousSourcingResumeV2Outcomes,
  autonomousSourcingRoleSummaryOutcomes,
  autonomousSourcingWeekRuleOutcomes,
  autonomousSourcingWeeklyTargetOutcomes,
  autonomousSourcingWeeklyTargetRange,
  nextAutonomousSourcingRound,
  type AutonomousSourcingNextRoundState,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableMember,
  readNullableTimestampText,
  readNullableUuid,
  readRecord,
  readRows,
  readSingleRow,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type AutonomousSourcingNextRoundQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every answer is read with exact keys and closed vocabularies, so a database revision this adapter
 * was not written for is refused instead of half-read. Identifiers are normalized before any query.
 * What comes back is ids, codes, numbers and times; no title, name or message.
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
const summaryStates = [
  "not_enabled",
  "paused",
  "starting",
  ...autonomousSourcingAdvanceWaitStates,
] as const satisfies readonly AutonomousSourcingNextRoundState[];
const resumablePauseReasons: readonly string[] = [
  ...autonomousSourcingResumeLifted,
];
/** Decided before any Role state is read, so they carry no lock version. */
const stateFreeOutcomes: readonly string[] = [
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
];
const memberDoorKeys = ["outcome", "lockVersion", "wasReplayed"] as const;
const resumeKeys = ["outcome", "lifted", "lockVersion", "wasReplayed"] as const;
const targetKeys = ["outcome"] as const;
const summaryRowKeys = ["outcome", "summaryJson"] as const;
const weekRuleKeys = ["outcome", "timeZone"] as const;
const summaryKeys = [
  "roleId",
  "personaMode",
  "enabled",
  "lockVersion",
  "cycle",
  "awaitingReview",
  "week",
  "spend",
  "pause",
  "state",
  "next",
] as const;
const cycleKeys = [
  "cycleNumber",
  "status",
  "trigger",
  "stopReason",
  "startedAt",
  "completedAt",
] as const;
const weekKeys = [
  "startsOn",
  "resetsAt",
  "timeZone",
  "approved",
  "target",
  "extraRound",
] as const;
const extraRoundKeys = ["requestedAt", "requestedByMemberId", "open"] as const;
const spendKeys = [
  "monthMicroUsd",
  "capMicroUsd",
  "capIsPolicyDefault",
  "monthResetsAt",
] as const;
const pauseKeys = ["reason", "since", "resumable"] as const;
const visitKeys = ["outcome", "state", "hold", "startTrigger"] as const;
const listedRoleKeys = ["roleId"] as const;
const openKeys = ["outcome", "cycleId"] as const;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;
const timeZoneMaximumLength = 64;
const listLimitMaximum = 500;
const microUsdMaximum = Number.MAX_SAFE_INTEGER;

function requireUuid(value: string): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function requireLockVersion(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error();
  return value;
}

function readTimeZone(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > timeZoneMaximumLength
  ) {
    fail();
  }
  return value;
}

/** The lock version a member door answers with, which a refusal before the Role is read leaves out. */
function readMemberDoorLock(outcome: string, value: unknown): number | null {
  if (stateFreeOutcomes.includes(outcome)) {
    if (value !== null) fail();
    return null;
  }
  // A Role with no settings row answers not_enabled and has no lock version.
  if (value === null) {
    if (outcome !== "not_enabled") fail();
    return null;
  }
  return readInteger(value, 0);
}

function readCycle(
  value: unknown,
): AutonomousSourcingRoleNextRoundSummary["cycle"] {
  if (value === null) return null;
  const record = readRecord(value, cycleKeys);
  const status = readMember(record.status, cycleStatuses);
  const completedAt = readNullableTimestampText(record.completedAt);
  const stopReason = readNullableMember(record.stopReason, stopReasons);
  const ended = status === "completed" || status === "failed";
  if (ended !== (completedAt !== null)) fail();
  if (stopReason !== null && status !== "completed") fail();
  return Object.freeze({
    completedAt: completedAt === null ? null : new Date(completedAt),
    cycleNumber: readInteger(record.cycleNumber, 1),
    startedAt: new Date(readTimestampText(record.startedAt)),
    status,
    stopReason,
    trigger: readMember(record.trigger, autonomousSourcingCycleTriggers),
  });
}

function readWeek(
  value: unknown,
): AutonomousSourcingRoleNextRoundSummary["week"] {
  const record = readRecord(value, weekKeys);
  const startsOn = record.startsOn;
  if (typeof startsOn !== "string" || !dayPattern.test(startsOn)) fail();
  const [minimum, maximum] = autonomousSourcingWeeklyTargetRange;
  const extra =
    record.extraRound === null
      ? null
      : (() => {
          const extraRecord = readRecord(record.extraRound, extraRoundKeys);
          return Object.freeze({
            open: readBoolean(extraRecord.open),
            requestedAt: new Date(readTimestampText(extraRecord.requestedAt)),
            requestedByMemberId: readUuid(extraRecord.requestedByMemberId),
          });
        })();
  return Object.freeze({
    approved: readInteger(record.approved, 0),
    extraRound: extra,
    resetsAt: new Date(readTimestampText(record.resetsAt)),
    startsOn,
    target: readInteger(record.target, minimum, maximum),
    timeZone: readTimeZone(record.timeZone),
  });
}

function readSpend(
  value: unknown,
): AutonomousSourcingRoleNextRoundSummary["spend"] {
  const record = readRecord(value, spendKeys);
  return Object.freeze({
    capIsPolicyDefault: readBoolean(record.capIsPolicyDefault),
    capMicroUsd: readInteger(record.capMicroUsd, 1, microUsdMaximum),
    monthMicroUsd: readInteger(record.monthMicroUsd, 0, microUsdMaximum),
    monthResetsAt: new Date(readTimestampText(record.monthResetsAt)),
  });
}

function readSummary(value: unknown): AutonomousSourcingRoleNextRoundSummary {
  const record = readRecord(value, summaryKeys);
  const enabled = readBoolean(record.enabled);
  const state = readMember(record.state, summaryStates);
  const pause =
    record.pause === null
      ? null
      : (() => {
          const pauseRecord = readRecord(record.pause, pauseKeys);
          const reason = readMember(
            pauseRecord.reason,
            autonomousSourcingPauseReasons,
          );
          const resumable = readBoolean(pauseRecord.resumable);
          if (resumable !== resumablePauseReasons.includes(reason)) fail();
          return Object.freeze({
            reason,
            resumable,
            since: new Date(readTimestampText(pauseRecord.since)),
          });
        })();
  const next = readMember(record.next, [
    "not_scheduled",
    "paused",
    "when_reviewed",
    "starting_shortly",
    "held_until_next_week",
  ] as const);
  // A Role that is off is not paused or waiting; a pause needs the switch on; and what happens next
  // is the domain's rule applied to the same three facts.
  if (!enabled && (state !== "not_enabled" || pause !== null)) fail();
  if (enabled && state === "not_enabled") fail();
  if (
    next !==
    nextAutonomousSourcingRound({
      enabled,
      pauseReason: pause === null ? null : pause.reason,
      state,
    })
  ) {
    fail();
  }
  return Object.freeze({
    awaitingReview: readInteger(record.awaitingReview, 0),
    cycle: readCycle(record.cycle),
    enabled,
    lockVersion: readInteger(record.lockVersion, 0),
    next,
    pause,
    personaMode: readMember(record.personaMode, autonomousSourcingPersonaModes),
    roleId: readUuid(record.roleId),
    spend: readSpend(record.spend),
    state,
    week: readWeek(record.week),
  });
}

/** The web doors of the next round rules: the Member's commands and two reads. */
export function createAutonomousSourcingNextRoundRepository(
  execute: AutonomousSourcingNextRoundQueryExecutor,
  createError: () => Error,
): AutonomousSourcingNextRoundPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    pauseAutonomousSourcingByMember: (
      command: PauseAutonomousSourcingByMemberCommand,
    ) =>
      run(async (): Promise<PauseAutonomousSourcingByMemberResult> => {
        const memberId = requireUuid(command.actorMemberId);
        const authUserId = requireUuid(command.actorAuthUserId);
        const roleId = requireUuid(command.roleId);
        const idempotencyKey = requireUuid(command.idempotencyKey);
        const correlationId = requireUuid(command.correlationId);
        const expected = requireLockVersion(command.expectedLockVersion);
        const rows = await execute`
          select door.outcome, door.lock_version as "lockVersion",
            door.was_replayed as "wasReplayed"
          from private.pause_autonomous_sourcing_by_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${expected}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as door
        `;
        const row = readSingleRow(rows, memberDoorKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingMemberPauseOutcomes,
        );
        const wasReplayed = readBoolean(row.wasReplayed);
        if (wasReplayed !== (outcome === "replayed")) fail();
        return Object.freeze({
          lockVersion: readMemberDoorLock(outcome, row.lockVersion),
          outcome,
          wasReplayed,
        });
      }),
    resumeAutonomousSourcingV2: (command: ResumeAutonomousSourcingV2Command) =>
      run(async (): Promise<ResumeAutonomousSourcingV2Result> => {
        const memberId = requireUuid(command.actorMemberId);
        const authUserId = requireUuid(command.actorAuthUserId);
        const roleId = requireUuid(command.roleId);
        const idempotencyKey = requireUuid(command.idempotencyKey);
        const correlationId = requireUuid(command.correlationId);
        const expected = requireLockVersion(command.expectedLockVersion);
        const rows = await execute`
          select door.outcome, door.lifted, door.lock_version as "lockVersion",
            door.was_replayed as "wasReplayed"
          from private.resume_autonomous_sourcing_v2(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${expected}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as door
        `;
        const row = readSingleRow(rows, resumeKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingResumeV2Outcomes,
        );
        const wasReplayed = readBoolean(row.wasReplayed);
        const lifted = readNullableMember(
          row.lifted,
          autonomousSourcingResumeLifted,
        );
        if (wasReplayed !== (outcome === "replayed")) fail();
        // A resumed Role names the pause it lifted. A repeat may, and no other answer does.
        if (
          (outcome === "resumed") !== (lifted !== null) &&
          !(outcome === "replayed" && lifted !== null)
        ) {
          fail();
        }
        return Object.freeze({
          lifted,
          lockVersion: readMemberDoorLock(outcome, row.lockVersion),
          outcome,
          wasReplayed,
        });
      }),
    requestAutonomousSourcingExtraRound: (
      command: RequestAutonomousSourcingExtraRoundCommand,
    ) =>
      run(async (): Promise<RequestAutonomousSourcingExtraRoundResult> => {
        const memberId = requireUuid(command.actorMemberId);
        const authUserId = requireUuid(command.actorAuthUserId);
        const roleId = requireUuid(command.roleId);
        const idempotencyKey = requireUuid(command.idempotencyKey);
        const correlationId = requireUuid(command.correlationId);
        const expected = requireLockVersion(command.expectedLockVersion);
        const rows = await execute`
          select door.outcome, door.lock_version as "lockVersion",
            door.was_replayed as "wasReplayed"
          from private.request_autonomous_sourcing_extra_round(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${expected}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as door
        `;
        const row = readSingleRow(rows, memberDoorKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingExtraRoundOutcomes,
        );
        const wasReplayed = readBoolean(row.wasReplayed);
        if (wasReplayed !== (outcome === "replayed")) fail();
        return Object.freeze({
          lockVersion: readMemberDoorLock(outcome, row.lockVersion),
          outcome,
          wasReplayed,
        });
      }),
    updateRoleWeeklyApprovalTarget: (
      command: UpdateRoleWeeklyApprovalTargetCommand,
    ) =>
      run(async (): Promise<UpdateRoleWeeklyApprovalTargetResult> => {
        const memberId = requireUuid(command.actorMemberId);
        const authUserId = requireUuid(command.actorAuthUserId);
        const roleId = requireUuid(command.roleId);
        const correlationId = requireUuid(command.correlationId);
        const [minimum, maximum] = autonomousSourcingWeeklyTargetRange;
        const expectedTarget = readInteger(
          command.expectedTarget,
          minimum,
          maximum,
        );
        const target = readInteger(command.target, minimum, maximum);
        const rows = await execute`
          select door.outcome
          from private.update_role_weekly_approval_target(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${expectedTarget}::pg_catalog.int2,
            ${target}::pg_catalog.int2, ${correlationId}::pg_catalog.uuid) as door
        `;
        const row = readSingleRow(rows, targetKeys);
        return Object.freeze({
          outcome: readMember(
            row.outcome,
            autonomousSourcingWeeklyTargetOutcomes,
          ),
        });
      }),
    loadAutonomousSourcingRoleSummary: (
      actor: AutonomousSourcingActor,
      roleId: string,
    ) =>
      run(async (): Promise<LoadAutonomousSourcingRoleSummaryPortResult> => {
        const memberId = requireUuid(actor.actorMemberId);
        const authUserId = requireUuid(actor.actorAuthUserId);
        const role = requireUuid(roleId);
        const rows = await execute`
          select door.outcome, door.summary_json as "summaryJson"
          from private.load_autonomous_sourcing_role_summary(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid) as door
        `;
        const row = readSingleRow(rows, summaryRowKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingRoleSummaryOutcomes,
        );
        if (outcome === "loaded") {
          return Object.freeze({
            outcome,
            summary: readSummary(row.summaryJson),
          });
        }
        if (row.summaryJson !== null) fail();
        return Object.freeze({ outcome });
      }),
    loadAutonomousSourcingWeekRule: (actor: AutonomousSourcingActor) =>
      run(async (): Promise<LoadAutonomousSourcingWeekRulePortResult> => {
        const memberId = requireUuid(actor.actorMemberId);
        const authUserId = requireUuid(actor.actorAuthUserId);
        const rows = await execute`
          select door.outcome, door.time_zone as "timeZone"
          from private.load_autonomous_sourcing_week_rule(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid) as door
        `;
        const row = readSingleRow(rows, weekRuleKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingWeekRuleOutcomes,
        );
        if (outcome === "loaded") {
          return Object.freeze({
            outcome,
            timeZone: readTimeZone(row.timeZone),
          });
        }
        if (row.timeZone !== null) fail();
        return Object.freeze({ outcome });
      }),
  });
}

function readVisit(
  row: Readonly<Record<string, unknown>>,
): AutonomousSourcingPersonaVisit {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingPersonaVisitOutcomes,
  );
  const hold = readNullableMember(row.hold, autonomousSourcingNextRoundHolds);
  const startTrigger = readNullableMember(row.startTrigger, [
    "switch_on",
    "threshold",
  ] as const);
  const state =
    row.state === null ? null : readMember(row.state, summaryStates);
  switch (outcome) {
    case "ready":
      if (state !== "starting" || hold !== null || startTrigger !== "threshold")
        fail();
      break;
    case "held":
      if (state !== "starting" || hold === null || startTrigger !== "threshold")
        fail();
      break;
    case "waiting":
      // A Role waiting for its start, or for a round to be decided, is not held.
      if (state === null || state === "paused" || state === "not_enabled")
        fail();
      if (hold !== null || (state === "starting") !== (startTrigger !== null))
        fail();
      break;
    case "paused":
      if (state !== "paused" || hold !== null || startTrigger !== null) fail();
      break;
    case "not_enabled":
      if (state !== "not_enabled" || hold !== null || startTrigger !== null)
        fail();
      break;
    case "not_role_personas":
    case "busy":
    case "not_found":
      if (state !== null || hold !== null || startTrigger !== null) fail();
      break;
  }
  return Object.freeze({ hold, outcome, startTrigger, state });
}

const openOutcomes = [
  ...autonomousSourcingPersonaCycleOpenOutcomes,
  ...autonomousSourcingNextPersonaCycleExtraOutcomes,
] as const;

/** The worker doors of the persona sweep: list the Roles, visit one and open the next round. */
export function createAutonomousSourcingPersonaAdvanceRepository(
  execute: AutonomousSourcingNextRoundQueryExecutor,
  createError: () => Error,
): AutonomousSourcingPersonaAdvancePort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    listAutonomousSourcingPersonaRolesToAdvance: (limit: number) =>
      run(async (): Promise<readonly string[]> => {
        const bounded = readInteger(limit, 1, listLimitMaximum);
        const rows = await execute`
          select listed.role_id as "roleId"
          from private.list_autonomous_sourcing_persona_roles_to_advance(
            ${bounded}::pg_catalog.int4) as listed
        `;
        const roleIds = readRows(rows, listedRoleKeys).map((row) =>
          readUuid(row.roleId),
        );
        // The door lists each Role once, in id order.
        if (
          roleIds.length > bounded ||
          roleIds.some(
            (roleId, index) => index > 0 && roleId <= roleIds[index - 1]!,
          )
        ) {
          fail();
        }
        return Object.freeze(roleIds);
      }),
    advanceAutonomousSourcingPersonaRole: (command: {
      roleId: string;
      correlationId: string;
    }) =>
      run(async (): Promise<AutonomousSourcingPersonaVisit> => {
        const roleId = requireUuid(command.roleId);
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select visited.outcome, visited.state, visited.hold,
            visited.start_trigger as "startTrigger"
          from private.advance_autonomous_sourcing_persona_role(
            ${roleId}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as visited
        `;
        return readVisit(readSingleRow(rows, visitKeys));
      }),
    openNextAutonomousSourcingPersonaCycle: (
      command: OpenAutonomousSourcingPersonaCyclePortCommand,
    ) =>
      run(
        async (): Promise<OpenNextAutonomousSourcingPersonaCyclePortResult> => {
          const roleId = requireUuid(command.roleId);
          const briefId = requireUuid(command.briefId);
          const requestKey = requireUuid(command.requestKey);
          const correlationId = requireUuid(command.correlationId);
          // The door opens a threshold round for the sweep and for no Member.
          if (command.trigger !== "threshold") throw new Error();
          if (command.requestedByMemberId !== null) throw new Error();
          const rows = await execute`
            select door.outcome, door.cycle_id as "cycleId"
            from private.open_autonomous_sourcing_next_persona_cycle(
              ${roleId}::pg_catalog.uuid, ${briefId}::pg_catalog.uuid,
              ${command.trigger}::pg_catalog.text, ${requestKey}::pg_catalog.uuid,
              ${correlationId}::pg_catalog.uuid) as door
          `;
          const row = readSingleRow(rows, openKeys);
          const outcome = readMember(row.outcome, openOutcomes);
          const cycleId = readNullableUuid(row.cycleId);
          if (
            (outcome === "opened" || outcome === "replayed") !==
            (cycleId !== null)
          ) {
            fail();
          }
          if (outcome === "opened" || outcome === "replayed") {
            return Object.freeze({ cycleId: cycleId!, outcome });
          }
          return Object.freeze({ outcome });
        },
      ),
  });
}
