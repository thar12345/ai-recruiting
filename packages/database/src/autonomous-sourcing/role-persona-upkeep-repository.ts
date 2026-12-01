import type {
  ApplyAutonomousSourcingRolePersonaUpkeepPortCommand,
  ApplyAutonomousSourcingRolePersonaUpkeepPortResult,
  AutonomousSourcingActor,
  AutonomousSourcingPersonaRunFeedback,
  AutonomousSourcingPersonaRunFeedbackPersona,
  AutonomousSourcingRolePersonaCluster,
  AutonomousSourcingRolePersonaRejectReasonCount,
  AutonomousSourcingRolePersonaStats,
  AutonomousSourcingRolePersonaStatsReadPort,
  AutonomousSourcingRolePersonaUpkeepPort,
  AutonomousSourcingRolePersonaVersionStats,
  LoadAutonomousSourcingPersonaRunFeedbackResult,
  LoadAutonomousSourcingRolePersonaStatsResult,
} from "@provena/application";
import {
  autonomousSourcingPersonaRewriteReasonCodes,
  autonomousSourcingPersonaRunFeedbackOutcomes,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingRolePersonaRetireReasons,
  autonomousSourcingRolePersonaStatKeys,
  autonomousSourcingRolePersonaStatsOutcomes,
  autonomousSourcingRolePersonaStatuses,
  autonomousSourcingRolePersonaUpkeepActions,
  autonomousSourcingRolePersonaUpkeepDecisions,
  autonomousSourcingRolePersonaUpkeepOutcomes,
  autonomousSourcingRolePersonaUpkeepReasons,
  autonomousSourcingRolePersonaUpkeepRunOutcomes,
  autonomousSourcingRolePersonaVersionOrigins,
  type AutonomousSourcingRolePersonaStatNumbers,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableMember,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type AutonomousSourcingRolePersonaUpkeepQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const applyKeys = [
  "outcome",
  "upkeepId",
  "decision",
  "reasons",
  "personaRunId",
  "runOutcome",
  "retiredCount",
  "flaggedCount",
  "exhaustedCount",
] as const;
const feedbackRowKeys = ["outcome", "feedbackJson"] as const;
const feedbackKeys = ["upkeepId", "reasons", "personas"] as const;
const feedbackPersonaKeys = [
  "personaId",
  "versionId",
  "action",
  "held",
  "numbers",
  "rejectReasons",
  "clusters",
] as const;
const rejectReasonKeys = ["code", "count"] as const;
const clusterKeys = ["code", "rejects", "ofRejects"] as const;
const statsRowKeys = ["outcome", "statsJson"] as const;
const statsPersonaKeys = [
  "personaId",
  "status",
  "retiredReason",
  "held",
  "exhausted",
  "lowApproval",
  "flagged",
  "totals",
  "versions",
] as const;
const statsVersionKeys = [
  "versionId",
  "versionNumber",
  "origin",
  "createdAt",
  "numbers",
  "rejectReasons",
  "clusters",
] as const;

const countMaximum = 2_147_483_647;
/** The policy's most personas of a Role, which the store's check also holds. */
const personasMaximum = 30;
const versionsMaximum = 1_000;
const upkeepCountMaximum = 32_767;

function readArray(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value as readonly unknown[];
}

function readUniqueMembers<T extends string>(
  value: unknown,
  allowed: readonly T[],
): readonly T[] {
  const members = readArray(value, allowed.length).map((entry) =>
    readMember(entry, allowed),
  );
  if (new Set(members).size !== members.length) fail();
  return Object.freeze(members);
}

function readNumbers(value: unknown): AutonomousSourcingRolePersonaStatNumbers {
  const record = readRecord(value, autonomousSourcingRolePersonaStatKeys);
  return Object.freeze({
    approved: readInteger(record.approved, 0, countMaximum),
    codePassed: readInteger(record.codePassed, 0, countMaximum),
    found: readInteger(record.found, 0, countMaximum),
    maybe: readInteger(record.maybe, 0, countMaximum),
    no: readInteger(record.no, 0, countMaximum),
    rejected: readInteger(record.rejected, 0, countMaximum),
    sampleApproved: readInteger(record.sampleApproved, 0, countMaximum),
    sampleRejected: readInteger(record.sampleRejected, 0, countMaximum),
    strong: readInteger(record.strong, 0, countMaximum),
  });
}

function readRejectReasons(
  value: unknown,
): readonly AutonomousSourcingRolePersonaRejectReasonCount[] {
  const reasons = readArray(
    value,
    autonomousSourcingReviewReasonCodes.length,
  ).map((entry) => {
    const record = readRecord(entry, rejectReasonKeys);
    return Object.freeze({
      code: readMember(record.code, autonomousSourcingReviewReasonCodes),
      count: readInteger(record.count, 0, countMaximum),
    });
  });
  if (new Set(reasons.map(({ code }) => code)).size !== reasons.length) fail();
  return Object.freeze(reasons);
}

function readClusters(
  value: unknown,
): readonly AutonomousSourcingRolePersonaCluster[] {
  const clusters = readArray(
    value,
    autonomousSourcingPersonaRewriteReasonCodes.length,
  ).map((entry) => {
    const record = readRecord(entry, clusterKeys);
    const rejects = readInteger(record.rejects, 0, countMaximum);
    const ofRejects = readInteger(record.ofRejects, 0, countMaximum);
    if (rejects > ofRejects) fail();
    return Object.freeze({
      code: readMember(
        record.code,
        autonomousSourcingPersonaRewriteReasonCodes,
      ),
      ofRejects,
      rejects,
    });
  });
  if (new Set(clusters.map(({ code }) => code)).size !== clusters.length) {
    fail();
  }
  return Object.freeze(clusters);
}

function readFeedbackPersona(
  value: unknown,
): AutonomousSourcingPersonaRunFeedbackPersona {
  const record = readRecord(value, feedbackPersonaKeys);
  return Object.freeze({
    action: readMember(
      record.action,
      autonomousSourcingRolePersonaUpkeepActions,
    ),
    clusters: readClusters(record.clusters),
    held: readBoolean(record.held),
    numbers: readNumbers(record.numbers),
    personaId: readUuid(record.personaId),
    rejectReasons: readRejectReasons(record.rejectReasons),
    versionId: readUuid(record.versionId),
  });
}

/** The frozen feedback of a persona run, read key by key; anything but the documented keys is refused. */
export function readAutonomousSourcingPersonaRunFeedback(
  value: unknown,
): AutonomousSourcingPersonaRunFeedback {
  const record = readRecord(value, feedbackKeys);
  const personas = readArray(record.personas, personasMaximum).map(
    readFeedbackPersona,
  );
  if (
    new Set(personas.map(({ personaId }) => personaId)).size !== personas.length
  ) {
    fail();
  }
  return Object.freeze({
    personas: Object.freeze(personas),
    reasons: readUniqueMembers(
      record.reasons,
      autonomousSourcingRolePersonaUpkeepReasons,
    ),
    upkeepId: readUuid(record.upkeepId),
  });
}

function readStatsVersion(
  value: unknown,
): AutonomousSourcingRolePersonaVersionStats {
  const record = readRecord(value, statsVersionKeys);
  return Object.freeze({
    clusters: readClusters(record.clusters),
    createdAt: readTimestampText(record.createdAt),
    numbers: readNumbers(record.numbers),
    origin: readMember(
      record.origin,
      autonomousSourcingRolePersonaVersionOrigins,
    ),
    rejectReasons: readRejectReasons(record.rejectReasons),
    versionId: readUuid(record.versionId),
    versionNumber: readInteger(record.versionNumber, 1, countMaximum),
  });
}

function readStatsPersona(value: unknown): AutonomousSourcingRolePersonaStats {
  const record = readRecord(value, statsPersonaKeys);
  const status = readMember(
    record.status,
    autonomousSourcingRolePersonaStatuses,
  );
  const retiredReason = readNullableMember(
    record.retiredReason,
    autonomousSourcingRolePersonaRetireReasons,
  );
  const held = readBoolean(record.held);
  const lowApproval = readBoolean(record.lowApproval);
  const flagged = readBoolean(record.flagged);
  if (
    (status === "retired") !== (retiredReason !== null) ||
    (held && status !== "active") ||
    flagged !== (held && lowApproval)
  ) {
    fail();
  }
  const versions = readArray(record.versions, versionsMaximum).map(
    readStatsVersion,
  );
  if (
    new Set(versions.map(({ versionId }) => versionId)).size !== versions.length
  ) {
    fail();
  }
  return Object.freeze({
    exhausted: readBoolean(record.exhausted),
    flagged,
    held,
    lowApproval,
    personaId: readUuid(record.personaId),
    retiredReason,
    status,
    totals: readNumbers(record.totals),
    versions: Object.freeze(versions),
  });
}

/** The stats of a Role, read key by key; anything but the documented keys is refused. */
export function readAutonomousSourcingRolePersonaStats(
  value: unknown,
): readonly AutonomousSourcingRolePersonaStats[] {
  const personas = readArray(value, personasMaximum * 2).map(readStatsPersona);
  if (
    new Set(personas.map(({ personaId }) => personaId)).size !== personas.length
  ) {
    fail();
  }
  return Object.freeze(personas);
}

/**
 * The worker doors of the persona upkeep: decide a cycle's upkeep and read the feedback frozen for a
 * persona run. Nothing here sends or keeps a note, a profile or a persona text; the doors speak in
 * ids, codes and counts.
 */
export function createAutonomousSourcingRolePersonaUpkeepRepository(
  execute: AutonomousSourcingRolePersonaUpkeepQueryExecutor,
  createError: () => Error,
): AutonomousSourcingRolePersonaUpkeepPort {
  return Object.freeze({
    async applyAutonomousSourcingRolePersonaUpkeep(
      command: ApplyAutonomousSourcingRolePersonaUpkeepPortCommand,
    ): Promise<ApplyAutonomousSourcingRolePersonaUpkeepPortResult> {
      try {
        const cycleId = normalizeUuidInput(command.cycleId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (cycleId === null || correlationId === null) throw new Error();
        const rows = await execute`
          select answer.outcome, answer.upkeep_id as "upkeepId", answer.decision,
            answer.reasons, answer.persona_run_id as "personaRunId",
            answer.run_outcome as "runOutcome", answer.retired_count as "retiredCount",
            answer.flagged_count as "flaggedCount", answer.exhausted_count as "exhaustedCount"
          from private.apply_autonomous_sourcing_role_persona_upkeep(
            ${cycleId}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as answer
        `;
        const row = readSingleRow(rows, applyKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingRolePersonaUpkeepOutcomes,
        );
        if (outcome !== "applied" && outcome !== "replayed") {
          for (const key of applyKeys) {
            if (key !== "outcome" && row[key] !== null) throw new Error();
          }
          return Object.freeze({ outcome });
        }
        const decision = readMember(
          row.decision,
          autonomousSourcingRolePersonaUpkeepDecisions,
        );
        const reasons = readUniqueMembers(
          row.reasons,
          autonomousSourcingRolePersonaUpkeepReasons,
        );
        const personaRunId = readNullableUuid(row.personaRunId);
        const runOutcome = readNullableMember(
          row.runOutcome,
          autonomousSourcingRolePersonaUpkeepRunOutcomes,
        );
        if (
          (decision === "write") !== reasons.length > 0 ||
          (decision === "reuse") !== (runOutcome === null) ||
          (personaRunId !== null) !==
            (runOutcome === "queued" || runOutcome === "replayed")
        ) {
          throw new Error();
        }
        return Object.freeze({
          counts: Object.freeze({
            exhausted: readInteger(row.exhaustedCount, 0, upkeepCountMaximum),
            flagged: readInteger(row.flaggedCount, 0, upkeepCountMaximum),
            retired: readInteger(row.retiredCount, 0, upkeepCountMaximum),
          }),
          decision,
          outcome,
          personaRunId,
          reasons,
          runOutcome,
          upkeepId: readUuid(row.upkeepId),
        });
      } catch {
        throw createError();
      }
    },
    async loadAutonomousSourcingPersonaRunFeedback(
      runId: string,
    ): Promise<LoadAutonomousSourcingPersonaRunFeedbackResult> {
      try {
        const normalizedRunId = normalizeUuidInput(runId);
        if (normalizedRunId === null) throw new Error();
        const rows = await execute`
          select answer.outcome, answer.feedback_json as "feedbackJson"
          from private.load_autonomous_sourcing_persona_run_feedback(
            ${normalizedRunId}::pg_catalog.uuid) as answer
        `;
        const row = readSingleRow(rows, feedbackRowKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingPersonaRunFeedbackOutcomes,
        );
        if (outcome === "loaded") {
          return Object.freeze({
            feedback: readAutonomousSourcingPersonaRunFeedback(
              row.feedbackJson,
            ),
            outcome,
          });
        }
        if (row.feedbackJson !== null) throw new Error();
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },
  });
}

/** The web's door of the numbers of a Role's personas. */
export function createAutonomousSourcingRolePersonaStatsRepository(
  execute: AutonomousSourcingRolePersonaUpkeepQueryExecutor,
  createError: () => Error,
): AutonomousSourcingRolePersonaStatsReadPort {
  return Object.freeze({
    async loadAutonomousSourcingRolePersonaStats(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<LoadAutonomousSourcingRolePersonaStatsResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const normalizedRoleId = normalizeUuidInput(roleId);
        if (
          memberId === null ||
          authUserId === null ||
          normalizedRoleId === null
        ) {
          throw new Error();
        }
        const rows = await execute`
          select answer.outcome, answer.stats_json as "statsJson"
          from private.load_autonomous_sourcing_role_persona_stats(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${normalizedRoleId}::pg_catalog.uuid) as answer
        `;
        const row = readSingleRow(rows, statsRowKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingRolePersonaStatsOutcomes,
        );
        if (outcome === "loaded") {
          return Object.freeze({
            outcome,
            personas: readAutonomousSourcingRolePersonaStats(row.statsJson),
          });
        }
        if (row.statsJson !== null) throw new Error();
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },
  });
}
