import type {
  LoadRoleBrainWorkspacePortResult,
  RecordRoleTranscriptCommand,
  RecordRoleTranscriptPortResult,
  RoleBrainPort,
  RoleTranscriptSnapshot,
} from "@provena/application";
import type { TranscriptSourceKind } from "@provena/domain";

export type RoleBrainQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type RoleBrainErrorFactory = () => Error;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const uuidInputPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const checksumPattern = /^[0-9a-f]{64}$/u;
const sourceKinds = new Set<TranscriptSourceKind>([
  "granola_paste",
  "granola_upload",
]);
const recordKeys = Object.freeze([
  "companyId",
  "outcome",
  "roleBrainId",
  "roleId",
  "transcriptId",
  "versionNumber",
  "wasReplayed",
] as const);
const workspaceKeys = Object.freeze([
  "companyId",
  "currentVersionId",
  "latestApprovedVersionId",
  "lineId",
  "lineNumber",
  "lineSpeakerLabel",
  "lineStartedOffsetMs",
  "lineText",
  "outcome",
  "roleBrainId",
  "roleId",
  "transcriptCallOccurredAt",
  "transcriptCapturedAt",
  "transcriptCreatedAt",
  "transcriptId",
  "transcriptLineCount",
  "transcriptMediaType",
  "transcriptSourceKind",
  "transcriptVersionNumber",
] as const);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return (
    actual.length === wanted.length &&
    actual.every((key, index) => key === wanted[index])
  );
}

function exactRows(value: unknown, expected: readonly string[]) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const rows: Readonly<Record<string, unknown>>[] = [];
  for (const row of value) {
    if (!isRecord(row) || !hasExactKeys(row, expected)) return null;
    rows.push(row);
  }
  return rows;
}

function normalizeUuid(value: unknown): string | null {
  return typeof value === "string" && uuidInputPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value
    : null;
}

function readNullableUuid(value: unknown): string | null | undefined {
  return value === null ? null : (readUuid(value) ?? undefined);
}

function readInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "bigint" && value <= BigInt(Number.MAX_SAFE_INTEGER))
    return Number(value);
  return null;
}

function readDate(value: unknown): Date | null {
  return value instanceof Date && !Number.isNaN(value.getTime()) ? value : null;
}

function canonicalCommand(command: RecordRoleTranscriptCommand) {
  const actorAuthUserId = normalizeUuid(command.actorAuthUserId);
  const actorMemberId = normalizeUuid(command.actorMemberId);
  const roleId = normalizeUuid(command.roleId);
  const idempotencyKey = normalizeUuid(command.idempotencyKey);
  const correlationId = normalizeUuid(command.correlationId);
  if (
    actorAuthUserId === null ||
    actorMemberId === null ||
    roleId === null ||
    idempotencyKey === null ||
    correlationId === null ||
    !checksumPattern.test(command.contentChecksum)
  ) {
    return null;
  }
  return Object.freeze({
    actorAuthUserId,
    actorMemberId,
    correlationId,
    idempotencyKey,
    roleId,
  });
}

function mapRecordResult(
  value: unknown,
  command: RecordRoleTranscriptCommand,
): RecordRoleTranscriptPortResult {
  const rows = exactRows(value, recordKeys);
  if (rows === null || rows.length !== 1)
    throw new Error("Invalid transcript write result.");
  const row = rows[0]!;
  switch (row.outcome) {
    case "actor_forbidden":
    case "idempotency_conflict":
    case "invalid_request":
    case "role_not_found":
      if (
        row.transcriptId !== null ||
        row.roleId !== null ||
        row.companyId !== null ||
        row.roleBrainId !== null ||
        row.versionNumber !== null ||
        row.wasReplayed !== false
      ) {
        throw new Error("Invalid transcript write result.");
      }
      return Object.freeze({ outcome: row.outcome });
    case "created":
    case "replayed": {
      const transcriptId = readUuid(row.transcriptId);
      const roleId = readUuid(row.roleId);
      const companyId = readUuid(row.companyId);
      const roleBrainId = readUuid(row.roleBrainId);
      const versionNumber = readInteger(row.versionNumber);
      if (
        transcriptId === null ||
        roleId !== command.roleId ||
        companyId === null ||
        roleBrainId === null ||
        versionNumber === null ||
        versionNumber < 1 ||
        row.wasReplayed !== (row.outcome === "replayed")
      ) {
        throw new Error("Invalid transcript write result.");
      }
      return Object.freeze({
        companyId,
        outcome: row.outcome,
        roleBrainId,
        roleId,
        transcriptId,
        versionNumber,
        wasReplayed: row.wasReplayed,
      });
    }
    default:
      throw new Error("Invalid transcript write result.");
  }
}

function emptyOutcome(row: Readonly<Record<string, unknown>>): boolean {
  return Object.entries(row).every(([key, value]) =>
    key === "outcome" ? true : value === null,
  );
}

function mapWorkspaceResult(value: unknown): LoadRoleBrainWorkspacePortResult {
  const rows = exactRows(value, workspaceKeys);
  if (rows === null) throw new Error("Invalid Role Brain workspace result.");
  const first = rows[0]!;
  if (
    first.outcome === "actor_forbidden" ||
    first.outcome === "role_not_found"
  ) {
    if (rows.length !== 1 || !emptyOutcome(first)) {
      throw new Error("Invalid Role Brain workspace result.");
    }
    return Object.freeze({ outcome: first.outcome });
  }
  const roleId = readUuid(first.roleId);
  const companyId = readUuid(first.companyId);
  const roleBrainId = readUuid(first.roleBrainId);
  const currentVersionId = readNullableUuid(first.currentVersionId);
  const latestApprovedVersionId = readNullableUuid(
    first.latestApprovedVersionId,
  );
  if (
    first.outcome !== "loaded" ||
    roleId === null ||
    companyId === null ||
    roleBrainId === null ||
    currentVersionId === undefined ||
    latestApprovedVersionId === undefined
  ) {
    throw new Error("Invalid Role Brain workspace result.");
  }

  const transcriptOrder: string[] = [];
  const transcripts = new Map<
    string,
    Omit<RoleTranscriptSnapshot, "lines"> & {
      lines: Array<RoleTranscriptSnapshot["lines"][number]>;
    }
  >();
  for (const row of rows) {
    if (
      row.outcome !== "loaded" ||
      row.roleId !== roleId ||
      row.companyId !== companyId ||
      row.roleBrainId !== roleBrainId ||
      row.currentVersionId !== currentVersionId ||
      row.latestApprovedVersionId !== latestApprovedVersionId
    ) {
      throw new Error("Invalid Role Brain workspace result.");
    }
    if (row.transcriptId === null) {
      if (
        rows.length !== 1 ||
        row.transcriptLineCount !== 0 ||
        Object.entries(row).some(([key, entry]) =>
          [
            "outcome",
            "roleId",
            "roleBrainId",
            "companyId",
            "currentVersionId",
            "latestApprovedVersionId",
            "transcriptLineCount",
          ].includes(key)
            ? false
            : entry !== null,
        )
      ) {
        throw new Error("Invalid Role Brain workspace result.");
      }
      continue;
    }

    const transcriptId = readUuid(row.transcriptId);
    const versionNumber = readInteger(row.transcriptVersionNumber);
    const capturedAt = readDate(row.transcriptCapturedAt);
    const createdAt = readDate(row.transcriptCreatedAt);
    const callOccurredAt =
      row.transcriptCallOccurredAt === null
        ? null
        : readDate(row.transcriptCallOccurredAt);
    const lineCount = readInteger(row.transcriptLineCount);
    const sourceKind =
      typeof row.transcriptSourceKind === "string" &&
      sourceKinds.has(row.transcriptSourceKind as TranscriptSourceKind)
        ? (row.transcriptSourceKind as TranscriptSourceKind)
        : null;
    const mediaType =
      row.transcriptMediaType === null ||
      typeof row.transcriptMediaType === "string"
        ? row.transcriptMediaType
        : undefined;
    if (
      transcriptId === null ||
      versionNumber === null ||
      versionNumber < 1 ||
      capturedAt === null ||
      createdAt === null ||
      (row.transcriptCallOccurredAt !== null && callOccurredAt === null) ||
      lineCount === null ||
      lineCount < 1 ||
      sourceKind === null ||
      mediaType === undefined
    ) {
      throw new Error("Invalid Role Brain workspace result.");
    }
    let transcript = transcripts.get(transcriptId);
    if (transcript === undefined) {
      transcript = {
        callOccurredAt,
        capturedAt,
        createdAt,
        lineCount,
        lines: [],
        mediaType,
        sourceKind,
        transcriptId,
        versionNumber,
      };
      transcripts.set(transcriptId, transcript);
      transcriptOrder.push(transcriptId);
    } else if (
      transcript.versionNumber !== versionNumber ||
      transcript.lineCount !== lineCount ||
      transcript.sourceKind !== sourceKind
    ) {
      throw new Error("Invalid Role Brain workspace result.");
    }

    const lineId = readUuid(row.lineId);
    const lineNumber = readInteger(row.lineNumber);
    const startedOffsetMs =
      row.lineStartedOffsetMs === null
        ? null
        : readInteger(row.lineStartedOffsetMs);
    if (
      lineId === null ||
      lineNumber === null ||
      lineNumber !== transcript.lines.length + 1 ||
      typeof row.lineText !== "string" ||
      (row.lineSpeakerLabel !== null &&
        typeof row.lineSpeakerLabel !== "string") ||
      (row.lineStartedOffsetMs !== null && startedOffsetMs === null)
    ) {
      throw new Error("Invalid Role Brain workspace result.");
    }
    transcript.lines.push(
      Object.freeze({
        id: lineId,
        lineNumber,
        speakerLabel: row.lineSpeakerLabel,
        startedOffsetMs,
        text: row.lineText,
      }),
    );
  }

  const snapshots = transcriptOrder.map((transcriptId) => {
    const transcript = transcripts.get(transcriptId)!;
    if (transcript.lines.length !== transcript.lineCount) {
      throw new Error("Invalid Role Brain workspace result.");
    }
    return Object.freeze({
      ...transcript,
      lines: Object.freeze(transcript.lines),
    });
  });
  return Object.freeze({
    outcome: "loaded",
    workspace: Object.freeze({
      companyId,
      currentVersionId,
      latestApprovedVersionId,
      roleBrainId,
      roleId,
      transcripts: Object.freeze(snapshots),
    }),
  });
}

export function createRoleBrainRepository(
  execute: RoleBrainQueryExecutor,
  errorFactory: RoleBrainErrorFactory = () =>
    new Error("Role Brain database unavailable."),
): RoleBrainPort {
  return Object.freeze({
    async loadRoleBrainWorkspace(
      query: Parameters<RoleBrainPort["loadRoleBrainWorkspace"]>[0],
    ) {
      const actorAuthUserId = normalizeUuid(query.actorAuthUserId);
      const actorMemberId = normalizeUuid(query.actorMemberId);
      const roleId = normalizeUuid(query.roleId);
      if (
        actorAuthUserId === null ||
        actorMemberId === null ||
        roleId === null
      ) {
        return Object.freeze({ outcome: "actor_forbidden" });
      }
      try {
        const rows = await execute`
          select
            outcome,
            company_id as "companyId",
            role_id as "roleId",
            role_brain_id as "roleBrainId",
            current_version_id as "currentVersionId",
            latest_approved_version_id as "latestApprovedVersionId",
            transcript_id as "transcriptId",
            transcript_version_number as "transcriptVersionNumber",
            transcript_source_kind as "transcriptSourceKind",
            transcript_call_occurred_at as "transcriptCallOccurredAt",
            transcript_captured_at as "transcriptCapturedAt",
            transcript_created_at as "transcriptCreatedAt",
            transcript_media_type as "transcriptMediaType",
            transcript_line_count as "transcriptLineCount",
            line_id as "lineId",
            line_number as "lineNumber",
            line_speaker_label as "lineSpeakerLabel",
            line_text as "lineText",
            line_started_offset_ms as "lineStartedOffsetMs"
          from private.load_role_brain_workspace(
            ${actorMemberId}::uuid,
            ${actorAuthUserId}::uuid,
            ${roleId}::uuid
          )
        `;
        return mapWorkspaceResult(rows);
      } catch {
        throw errorFactory();
      }
    },
    async recordRoleTranscript(command: RecordRoleTranscriptCommand) {
      const canonical = canonicalCommand(command);
      if (canonical === null)
        return Object.freeze({ outcome: "invalid_request" });
      const linesJson = JSON.stringify(command.lines);
      try {
        const rows = await execute`
          select
            outcome,
            transcript_id as "transcriptId",
            role_id as "roleId",
            company_id as "companyId",
            role_brain_id as "roleBrainId",
            version_number as "versionNumber",
            was_replayed as "wasReplayed"
          from private.record_role_transcript(
            ${canonical.actorMemberId}::uuid,
            ${canonical.actorAuthUserId}::uuid,
            ${canonical.roleId}::uuid,
            ${command.sourceKind}::text,
            ${command.rawText}::text,
            ${command.artifact?.id ?? null}::uuid,
            ${command.artifact?.objectPath ?? null}::text,
            ${command.artifact?.originalFilename ?? null}::text,
            ${command.artifact?.mediaType ?? null}::text,
            ${command.artifact?.sizeBytes ?? null}::bigint,
            ${command.contentChecksum}::text,
            ${linesJson}::jsonb,
            ${command.callOccurredAt}::timestamptz,
            ${command.capturedAt}::timestamptz,
            ${canonical.idempotencyKey}::uuid,
            ${canonical.correlationId}::uuid
          )
        `;
        return mapRecordResult(rows, { ...command, roleId: canonical.roleId });
      } catch {
        throw errorFactory();
      }
    },
  });
}
