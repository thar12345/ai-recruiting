import type {
  AutonomousSourcingActor,
  AutonomousSourcingCyclePanel,
  AutonomousSourcingCyclePanelPort,
  AutonomousSourcingPersonaCycleCounts,
  AutonomousSourcingPersonaCycleWorkerPort,
  AutonomousSourcingStageScope,
  ClaimAutonomousSourcingCyclePortResult,
  ClaimAutonomousSourcingStageLookupsPortResult,
  ClaimAutonomousSourcingPersonaCycleOptions,
  DeadLetterAutonomousSourcingCyclePortResult,
  FinalizeAutonomousSourcingPersonaCyclePortResult,
  LoadAutonomousSourcingCyclePanelResult,
  LoadAutonomousSourcingPersonaCycleWriterPortResult,
  MoveAutonomousSourcingPersonaCycleStagePortCommand,
  MoveAutonomousSourcingPersonaCycleStagePortResult,
  OpenAutonomousSourcingPersonaCyclePortCommand,
  OpenAutonomousSourcingPersonaCyclePortResult,
} from "@provena/application";
import {
  autonomousSourcingCyclePanelOutcomes,
  autonomousSourcingCycleTriggers,
  autonomousSourcingPersonaCycleClaimOutcomes,
  autonomousSourcingPersonaCycleCountKeys,
  autonomousSourcingPersonaCycleFinalizeOutcomes,
  autonomousSourcingPersonaCycleMoveOutcomes,
  autonomousSourcingPersonaCycleOpenOutcomes,
  autonomousSourcingPersonaCycleStages,
  autonomousSourcingPersonaCycleWriterOutcomes,
  autonomousSourcingPersonaCycleWriterStates,
  autonomousSourcingPersonaRunFailureReasons,
  autonomousSourcingPersonaRunStatuses,
  autonomousSourcingPersonaSearchDropCountKeys,
  type AutonomousSourcingPersonaSearchDropCountKey,
} from "@provena/domain";

import {
  claimKeys,
  cycleStatuses,
  readClaim,
  readDeadLetter,
  stopReasons,
} from "../autonomous-sourcing-cycle-repository.ts";
import { readClaim as readStageClaim } from "../autonomous-sourcing-company-stage-repository.ts";
import {
  fail,
  normalizeUuidInput,
  readInteger,
  readMember,
  readNullableMember,
  readNullableTimestampText,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type AutonomousSourcingPersonaCycleQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every answer is read with exact keys and closed vocabularies, so a database revision this adapter
 * was not written for is refused instead of half-read. Identifiers are normalized before any query.
 * A round's rows hold ids, codes and counts and nothing else; the claim token a door returns is
 * handed to the step once and never stored here.
 */

const openKeys = ["outcome", "cycleId"] as const;
const moveKeys = ["outcome", "status", "notReachedCount"] as const;
const finalizeKeys = ["outcome", "countsJson"] as const;
const writerKeys = [
  "outcome",
  "state",
  "runId",
  "failureReason",
  "activePersonaCount",
] as const;
const panelRowKeys = ["outcome", "panelJson"] as const;
const panelKeys = [
  "cycleId",
  "cycleNumber",
  "personaMode",
  "status",
  "trigger",
  "stopReason",
  "failureReason",
  "costMicroUsd",
  "createdAt",
  "startedAt",
  "completedAt",
  "pins",
  "counts",
] as const;
const pinKeys = [
  "policyVersionId",
  "roleBrainVersionId",
  "learningsVersionId",
  "briefId",
] as const;
const perCompanyCountKeys = [
  "mode",
  "companiesPlanned",
  "searchesCount",
  "profilesFound",
  "judgedCount",
  "queuedCount",
] as const;
const personaRunKeys = ["status", "failureReason"] as const;
const personaModes = ["per_company", "role_personas"] as const;

const countMaximum = 2_147_483_647;
/** A round plans at most this many searches, which the plan's own limit holds. */
const searchesMaximum = 5_000;
/** The policy's most personas of a Role. */
const personasMaximum = 30;
const costMaximum = 1_000_000_000_000;
const failureReasonMaximumLength = 200;

function requireUuid(value: string): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function readCount(value: unknown, maximum = countMaximum): number {
  return readInteger(value, 0, maximum);
}

function readNoneOf(
  row: Readonly<Record<string, unknown>>,
  keys: readonly string[],
) {
  for (const key of keys) if (row[key] !== null) fail();
}

/** The counts of a persona round, read key by key; anything but the documented keys is refused. */
export function readAutonomousSourcingPersonaCycleCounts(
  value: unknown,
): AutonomousSourcingPersonaCycleCounts {
  const record = readRecord(value, autonomousSourcingPersonaCycleCountKeys);
  const droppedRecord = readRecord(
    record.dropped,
    autonomousSourcingPersonaSearchDropCountKeys,
  );
  const dropped = Object.fromEntries(
    autonomousSourcingPersonaSearchDropCountKeys.map((key) => [
      key,
      readCount(droppedRecord[key], searchesMaximum * 100),
    ]),
  ) as Record<AutonomousSourcingPersonaSearchDropCountKey, number>;
  let personaRun: AutonomousSourcingPersonaCycleCounts["personaRun"] = null;
  if (record.personaRun !== null) {
    const run = readRecord(record.personaRun, personaRunKeys);
    const status = readMember(run.status, autonomousSourcingPersonaRunStatuses);
    const failureReason = readNullableMember(
      run.failureReason,
      autonomousSourcingPersonaRunFailureReasons,
    );
    if ((status === "failed") !== (failureReason !== null)) fail();
    personaRun = Object.freeze({ failureReason, status });
  }
  const searchesPlanned = readCount(record.searchesPlanned, searchesMaximum);
  const searchesSent = readCount(record.searchesSent, searchesMaximum);
  const searchesNotSent = readCount(record.searchesNotSent, searchesMaximum);
  const profilesFound = readCount(record.profilesFound, searchesMaximum * 100);
  const stored = readCount(record.stored, searchesMaximum * 100);
  if (
    searchesSent + searchesNotSent > searchesPlanned ||
    stored > profilesFound
  ) {
    fail();
  }
  return Object.freeze({
    dropped: Object.freeze(dropped),
    personaRun,
    personasUsed: readCount(record.personasUsed, personasMaximum),
    profilesFound,
    searchesNotSent,
    searchesPlanned,
    searchesSent,
    searchesSkipped: readCount(record.searchesSkipped, searchesMaximum * 10),
    stored,
  });
}

function readOpen(
  row: Readonly<Record<string, unknown>>,
): OpenAutonomousSourcingPersonaCyclePortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingPersonaCycleOpenOutcomes,
  );
  if (outcome === "opened" || outcome === "replayed") {
    return Object.freeze({ cycleId: readUuid(row.cycleId), outcome });
  }
  if (row.cycleId !== null) fail();
  return Object.freeze({ outcome });
}

function readMove(
  row: Readonly<Record<string, unknown>>,
): MoveAutonomousSourcingPersonaCycleStagePortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingPersonaCycleMoveOutcomes,
  );
  if (outcome === "moved" || outcome === "unchanged") {
    return Object.freeze({
      notReachedCount: readCount(row.notReachedCount, searchesMaximum),
      outcome,
      status: readMember(row.status, cycleStatuses),
    });
  }
  if (row.notReachedCount !== null) fail();
  if (outcome === "not_planned" || outcome === "invalid_state") {
    readMember(row.status, cycleStatuses);
  } else if (row.status !== null) {
    fail();
  }
  return Object.freeze({ outcome });
}

function readFinalize(
  row: Readonly<Record<string, unknown>>,
): FinalizeAutonomousSourcingPersonaCyclePortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingPersonaCycleFinalizeOutcomes,
  );
  if (outcome === "completed" || outcome === "replayed") {
    return Object.freeze({
      counts: readAutonomousSourcingPersonaCycleCounts(row.countsJson),
      outcome,
    });
  }
  if (row.countsJson !== null) fail();
  return Object.freeze({ outcome });
}

function readWriter(
  row: Readonly<Record<string, unknown>>,
): LoadAutonomousSourcingPersonaCycleWriterPortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingPersonaCycleWriterOutcomes,
  );
  if (outcome !== "loaded") {
    readNoneOf(row, ["state", "runId", "failureReason", "activePersonaCount"]);
    return Object.freeze({ outcome });
  }
  const state = readMember(
    row.state,
    autonomousSourcingPersonaCycleWriterStates,
  );
  const runId = readNullableUuid(row.runId);
  const failureReason = readNullableMember(
    row.failureReason,
    autonomousSourcingPersonaRunFailureReasons,
  );
  if ((state === "none") !== (runId === null)) fail();
  if ((state === "failed") !== (failureReason !== null)) fail();
  return Object.freeze({
    activePersonaCount: readCount(row.activePersonaCount, personasMaximum),
    failureReason,
    outcome,
    runId,
    state,
  });
}

/** The panel of a Role's newest cycle, read key by key. */
export function readAutonomousSourcingCyclePanel(
  value: unknown,
): AutonomousSourcingCyclePanel {
  const record = readRecord(value, panelKeys);
  const personaMode = readMember(record.personaMode, personaModes);
  const pins = readRecord(record.pins, pinKeys);
  const countsRecord = readRecord(
    record.counts,
    (record.counts as { mode?: unknown } | null)?.mode === "role_personas"
      ? ["mode", ...autonomousSourcingPersonaCycleCountKeys]
      : perCompanyCountKeys,
  );
  const mode = readMember(countsRecord.mode, personaModes);
  if (mode !== personaMode) fail();
  const briefId = readNullableUuid(pins.briefId);
  if ((personaMode === "role_personas") !== (briefId !== null)) fail();
  const status = readMember(record.status, cycleStatuses);
  const completedAt = readNullableTimestampText(record.completedAt);
  if (
    (status === "completed" || status === "failed") !==
    (completedAt !== null)
  ) {
    fail();
  }
  const failureReason =
    record.failureReason === null
      ? null
      : typeof record.failureReason === "string" &&
          record.failureReason.length > 0 &&
          record.failureReason.length <= failureReasonMaximumLength
        ? record.failureReason
        : fail();
  const stopReason = readNullableMember(record.stopReason, stopReasons);
  if (
    (failureReason !== null && status !== "failed") ||
    (stopReason !== null && status !== "completed")
  ) {
    fail();
  }
  const counts: AutonomousSourcingCyclePanel["counts"] =
    mode === "role_personas"
      ? Object.freeze({
          mode,
          ...readAutonomousSourcingPersonaCycleCounts(
            Object.fromEntries(
              autonomousSourcingPersonaCycleCountKeys.map((key) => [
                key,
                countsRecord[key],
              ]),
            ),
          ),
        })
      : Object.freeze({
          companiesPlanned: readCount(countsRecord.companiesPlanned),
          judgedCount: readCount(countsRecord.judgedCount),
          mode,
          profilesFound: readCount(countsRecord.profilesFound),
          queuedCount: readCount(countsRecord.queuedCount),
          searchesCount: readCount(countsRecord.searchesCount),
        });
  return Object.freeze({
    completedAt,
    costMicroUsd: readInteger(record.costMicroUsd, 0, costMaximum),
    counts,
    createdAt: readTimestampText(record.createdAt),
    cycleId: readUuid(record.cycleId),
    cycleNumber: readInteger(record.cycleNumber, 1, countMaximum),
    failureReason,
    personaMode,
    pins: Object.freeze({
      briefId,
      learningsVersionId: readNullableUuid(pins.learningsVersionId),
      policyVersionId: readUuid(pins.policyVersionId),
      roleBrainVersionId: readUuid(pins.roleBrainVersionId),
    }),
    startedAt: readNullableTimestampText(record.startedAt),
    status,
    stopReason,
    trigger: readMember(record.trigger, autonomousSourcingCycleTriggers),
  });
}

/**
 * The worker doors of the persona round: open it, claim it for a step, move it between stages, close
 * it, dead-letter it and read the writer's state. The claim token is read once by the step that
 * holds it and is not kept here.
 */
export function createAutonomousSourcingPersonaCycleRepository(
  execute: AutonomousSourcingPersonaCycleQueryExecutor,
  createError: () => Error,
): AutonomousSourcingPersonaCycleWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    openAutonomousSourcingPersonaCycle: (
      command: OpenAutonomousSourcingPersonaCyclePortCommand,
    ) =>
      run(async () => {
        const roleId = requireUuid(command.roleId);
        const briefId = requireUuid(command.briefId);
        const trigger = readMember(
          command.trigger,
          autonomousSourcingCycleTriggers,
        );
        const memberId =
          command.requestedByMemberId === null
            ? null
            : requireUuid(command.requestedByMemberId);
        const requestKey = requireUuid(command.requestKey);
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select opened.outcome, opened.cycle_id as "cycleId"
          from private.open_autonomous_sourcing_persona_cycle(
            ${roleId}::pg_catalog.uuid, ${briefId}::pg_catalog.uuid,
            ${trigger}::pg_catalog.text, ${memberId}::pg_catalog.uuid,
            ${requestKey}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as opened
        `;
        return readOpen(readSingleRow(rows, openKeys));
      }),
    claimAutonomousSourcingPersonaCycle: (
      cycleId: string,
      options?: ClaimAutonomousSourcingPersonaCycleOptions,
    ): Promise<ClaimAutonomousSourcingCyclePortResult> =>
      run(async () => {
        const id = requireUuid(cycleId);
        const refreshTargets = options?.refreshTargets ?? true;
        if (typeof refreshTargets !== "boolean") throw new Error();
        const rows = await execute`
          select claimed.outcome, claimed.cycle_id as "cycleId",
            claimed.role_id as "roleId", claimed.company_id as "companyId",
            claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.pending_lookups_json as "pendingLookupsJson"
          from private.claim_autonomous_sourcing_persona_cycle(
            ${id}::pg_catalog.uuid, ${refreshTargets}::pg_catalog.bool) as claimed
        `;
        const row = readSingleRow(rows, claimKeys);
        readMember(row.outcome, autonomousSourcingPersonaCycleClaimOutcomes);
        return readClaim(row);
      }),
    claimAutonomousSourcingPersonaCycleStageLookups: (
      cycleId: string,
      scope: AutonomousSourcingStageScope,
    ): Promise<ClaimAutonomousSourcingStageLookupsPortResult> =>
      run(async () => {
        const id = requireUuid(cycleId);
        const checkedScope = readMember(scope, [
          "targets",
          "employers",
        ] as const);
        const rows = await execute`
          select claimed.outcome, claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.pending_json as "pendingJson"
          from private.claim_autonomous_sourcing_persona_cycle_stage_lookups(
            ${id}::pg_catalog.uuid, ${checkedScope}::pg_catalog.text) as claimed
        `;
        return readStageClaim(rows);
      }),
    moveAutonomousSourcingPersonaCycleStage: (
      command: MoveAutonomousSourcingPersonaCycleStagePortCommand,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const toStatus = readMember(
          command.toStatus,
          autonomousSourcingPersonaCycleStages,
        );
        const rows = await execute`
          select moved.outcome, moved.status,
            moved.not_reached_count as "notReachedCount"
          from private.move_autonomous_sourcing_persona_cycle_stage(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${toStatus}::pg_catalog.text) as moved
        `;
        return readMove(readSingleRow(rows, moveKeys));
      }),
    finalizeAutonomousSourcingPersonaCycle: (
      command: Parameters<
        AutonomousSourcingPersonaCycleWorkerPort["finalizeAutonomousSourcingPersonaCycle"]
      >[0],
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const stopReason =
          command.stopReason === null
            ? null
            : readMember(command.stopReason, stopReasons);
        const rows = await execute`
          select finalized.outcome, finalized.counts_json as "countsJson"
          from private.finalize_autonomous_sourcing_persona_cycle(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${stopReason}::pg_catalog.text) as finalized
        `;
        return readFinalize(readSingleRow(rows, finalizeKeys));
      }),
    deadLetterAutonomousSourcingPersonaCycle: (
      cycleId: string,
    ): Promise<DeadLetterAutonomousSourcingCyclePortResult> =>
      run(async () => {
        const id = requireUuid(cycleId);
        const rows = await execute`
          select dead.outcome, dead.retry_at as "retryAt"
          from private.dead_letter_autonomous_sourcing_persona_cycle(
            ${id}::pg_catalog.uuid) as dead
        `;
        return readDeadLetter(
          readSingleRow(rows, ["outcome", "retryAt"] as const),
        );
      }),
    loadAutonomousSourcingPersonaCycleWriter: (cycleId: string) =>
      run(async () => {
        const id = requireUuid(cycleId);
        const rows = await execute`
          select loaded.outcome, loaded.state, loaded.run_id as "runId",
            loaded.failure_reason as "failureReason",
            loaded.active_persona_count as "activePersonaCount"
          from private.load_autonomous_sourcing_persona_cycle_writer(
            ${id}::pg_catalog.uuid) as loaded
        `;
        return readWriter(readSingleRow(rows, writerKeys));
      }),
  });
}

/** The web's read of the newest cycle of a Role, for either persona mode. */
export function createAutonomousSourcingCyclePanelRepository(
  execute: AutonomousSourcingPersonaCycleQueryExecutor,
  createError: () => Error,
): AutonomousSourcingCyclePanelPort {
  return Object.freeze({
    async loadAutonomousSourcingCyclePanel(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<LoadAutonomousSourcingCyclePanelResult> {
      try {
        const memberId = requireUuid(actor.actorMemberId);
        const authUserId = requireUuid(actor.actorAuthUserId);
        const id = requireUuid(roleId);
        const rows = await execute`
          select panel.outcome, panel.panel_json as "panelJson"
          from private.load_autonomous_sourcing_cycle_panel(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${id}::pg_catalog.uuid) as panel
        `;
        const row = readSingleRow(rows, panelRowKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingCyclePanelOutcomes,
        );
        if (outcome === "loaded") {
          return Object.freeze({
            outcome,
            panel:
              row.panelJson === null
                ? null
                : readAutonomousSourcingCyclePanel(row.panelJson),
          });
        }
        if (row.panelJson !== null) fail();
        // A null Role id is refused before the door, so the door's own refusal is a defect.
        if (outcome === "invalid_request") throw new Error();
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },
  });
}
