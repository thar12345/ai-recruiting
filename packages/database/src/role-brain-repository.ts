import type {
  LoadRoleBrainWorkspacePortResult,
  RecordRoleTranscriptCommand,
  RecordRoleTranscriptPortResult,
  RoleBrainPort,
  RoleBrainWorkspaceSnapshot,
  RoleTranscriptSnapshot,
} from "@provena/application";
import type { TranscriptSourceKind } from "@provena/domain";
import {
  roleBrainSections,
  type RoleBrainCoverage,
  type RoleBrainSection,
} from "@provena/domain";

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
const generationStateKeys = Object.freeze([
  "companyId",
  "currentVersionCreatedAt",
  "currentVersionId",
  "currentVersionNumber",
  "currentVersionSource",
  "evidenceLineId",
  "evidenceLineNumber",
  "evidenceSpeakerLabel",
  "evidenceText",
  "generationCreatedAt",
  "generationErrorCode",
  "generationJobId",
  "generationStatus",
  "generationTranscriptId",
  "itemCreatedByMemberId",
  "itemDisplayText",
  "itemExemptionReason",
  "itemId",
  "itemOrdinal",
  "itemOriginKind",
  "itemParentId",
  "itemSection",
  "itemStableKey",
  "latestApprovedVersionId",
  "lockVersion",
  "outcome",
  "roleBrainId",
  "roleId",
  "sectionCoverage",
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
      currentVersion: null,
      currentVersionId,
      generation: null,
      latestApprovedVersionId,
      lockVersion: 0,
      roleBrainId,
      roleId,
      transcripts: Object.freeze(snapshots),
    }),
  });
}

const generationStatuses = new Set([
  "cancelled",
  "dead_lettered",
  "failed",
  "pending",
  "processing",
  "succeeded",
] as const);
const versionSources = new Set(["ai", "human_edit", "import"] as const);
const itemOrigins = new Set(["ai_extracted", "human_authored"] as const);

function readCoverage(value: unknown) {
  if (!isRecord(value) || !hasExactKeys(value, roleBrainSections)) return null;
  const coverage = {} as Record<RoleBrainSection, RoleBrainCoverage>;
  for (const section of roleBrainSections) {
    const entry = value[section];
    if (entry !== "covered" && entry !== "not_covered") return null;
    coverage[section] = entry;
  }
  return Object.freeze(coverage);
}

function mergeGenerationState(
  base: Extract<LoadRoleBrainWorkspacePortResult, { outcome: "loaded" }>,
  value: unknown,
): LoadRoleBrainWorkspacePortResult {
  const rows = exactRows(value, generationStateKeys);
  if (rows === null) throw new Error("Invalid Role Brain generation state.");
  const first = rows[0]!;
  if (first.outcome !== "loaded") {
    throw new Error("Invalid Role Brain generation state.");
  }
  const roleId = readUuid(first.roleId);
  const companyId = readUuid(first.companyId);
  const roleBrainId = readUuid(first.roleBrainId);
  const currentVersionId = readNullableUuid(first.currentVersionId);
  const latestApprovedVersionId = readNullableUuid(
    first.latestApprovedVersionId,
  );
  const lockVersion = readInteger(first.lockVersion);
  if (
    roleId !== base.workspace.roleId ||
    companyId !== base.workspace.companyId ||
    roleBrainId !== base.workspace.roleBrainId ||
    currentVersionId === undefined ||
    latestApprovedVersionId === undefined ||
    currentVersionId !== base.workspace.currentVersionId ||
    latestApprovedVersionId !== base.workspace.latestApprovedVersionId ||
    lockVersion === null ||
    lockVersion < 0
  ) {
    throw new Error("Invalid Role Brain generation state.");
  }

  let generation: typeof base.workspace.generation = null;
  if (first.generationJobId !== null) {
    const jobId = readUuid(first.generationJobId);
    const transcriptId = readUuid(first.generationTranscriptId);
    const createdAt = readDate(first.generationCreatedAt);
    if (
      jobId === null ||
      transcriptId === null ||
      createdAt === null ||
      typeof first.generationStatus !== "string" ||
      !generationStatuses.has(first.generationStatus as never) ||
      (first.generationErrorCode !== null &&
        typeof first.generationErrorCode !== "string")
    ) {
      throw new Error("Invalid Role Brain generation state.");
    }
    generation = Object.freeze({
      createdAt,
      errorCode: first.generationErrorCode,
      jobId,
      status: first.generationStatus as NonNullable<
        typeof base.workspace.generation
      >["status"],
      transcriptId,
    });
  }

  let currentVersion: typeof base.workspace.currentVersion = null;
  if (currentVersionId !== null) {
    const versionNumber = readInteger(first.currentVersionNumber);
    const createdAt = readDate(first.currentVersionCreatedAt);
    const coverage = readCoverage(first.sectionCoverage);
    if (
      versionNumber === null ||
      versionNumber < 1 ||
      createdAt === null ||
      typeof first.currentVersionSource !== "string" ||
      !versionSources.has(first.currentVersionSource as never) ||
      coverage === null
    ) {
      throw new Error("Invalid Role Brain generation state.");
    }
    const itemOrder: string[] = [];
    type BrainItem = NonNullable<
      RoleBrainWorkspaceSnapshot["currentVersion"]
    >["items"][number];
    const items = new Map<
      string,
      Omit<BrainItem, "evidence"> & {
        evidence: Array<BrainItem["evidence"][number]>;
      }
    >();
    for (const row of rows) {
      if (
        row.roleId !== roleId ||
        row.companyId !== companyId ||
        row.roleBrainId !== roleBrainId ||
        row.currentVersionId !== currentVersionId ||
        row.latestApprovedVersionId !== latestApprovedVersionId
      ) {
        throw new Error("Invalid Role Brain generation state.");
      }
      if (row.itemId === null) continue;
      const itemId = readUuid(row.itemId);
      const ordinal = readInteger(row.itemOrdinal);
      const parentItemId = readNullableUuid(row.itemParentId);
      const createdByMemberId = readNullableUuid(row.itemCreatedByMemberId);
      const evidenceExemptionReason =
        row.itemExemptionReason === null ||
        typeof row.itemExemptionReason === "string"
          ? row.itemExemptionReason
          : undefined;
      if (
        itemId === null ||
        ordinal === null ||
        ordinal < 0 ||
        parentItemId === undefined ||
        createdByMemberId === undefined ||
        evidenceExemptionReason === undefined ||
        typeof row.itemStableKey !== "string" ||
        typeof row.itemSection !== "string" ||
        !roleBrainSections.includes(row.itemSection as RoleBrainSection) ||
        typeof row.itemDisplayText !== "string" ||
        typeof row.itemOriginKind !== "string" ||
        !itemOrigins.has(row.itemOriginKind as never)
      ) {
        throw new Error("Invalid Role Brain generation state.");
      }
      let item = items.get(itemId);
      if (item === undefined) {
        item = {
          createdByMemberId,
          displayText: row.itemDisplayText,
          evidence: [],
          evidenceExemptionReason,
          id: itemId,
          ordinal,
          originKind: row.itemOriginKind as "ai_extracted" | "human_authored",
          parentItemId,
          section: row.itemSection as RoleBrainSection,
          stableKey: row.itemStableKey,
        };
        items.set(itemId, item);
        itemOrder.push(itemId);
      } else if (
        item.parentItemId !== parentItemId ||
        item.createdByMemberId !== createdByMemberId ||
        item.evidenceExemptionReason !== evidenceExemptionReason
      ) {
        throw new Error("Invalid Role Brain generation state.");
      }
      if (row.evidenceLineId !== null) {
        const lineId = readUuid(row.evidenceLineId);
        const lineNumber = readInteger(row.evidenceLineNumber);
        if (
          lineId === null ||
          lineNumber === null ||
          lineNumber < 1 ||
          typeof row.evidenceText !== "string" ||
          (row.evidenceSpeakerLabel !== null &&
            typeof row.evidenceSpeakerLabel !== "string")
        ) {
          throw new Error("Invalid Role Brain generation state.");
        }
        item.evidence.push(
          Object.freeze({
            lineId,
            lineNumber,
            speakerLabel: row.evidenceSpeakerLabel,
            text: row.evidenceText,
          }),
        );
      }
    }
    currentVersion = Object.freeze({
      coverage,
      createdAt,
      id: currentVersionId,
      items: Object.freeze(
        itemOrder.map((itemId) => {
          const item = items.get(itemId)!;
          return Object.freeze({
            ...item,
            evidence: Object.freeze(item.evidence),
          });
        }),
      ),
      source: first.currentVersionSource as "ai" | "human_edit" | "import",
      versionNumber,
    });
  } else if (
    rows.length !== 1 ||
    first.currentVersionNumber !== null ||
    first.itemId !== null
  ) {
    throw new Error("Invalid Role Brain generation state.");
  }

  return Object.freeze({
    outcome: "loaded",
    workspace: Object.freeze({
      ...base.workspace,
      currentVersion,
      generation,
      lockVersion,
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
        const base = mapWorkspaceResult(rows);
        if (base.outcome !== "loaded") return base;
        const generationRows = await execute`
          select outcome, role_id as "roleId", company_id as "companyId",
            role_brain_id as "roleBrainId", lock_version as "lockVersion",
            current_version_id as "currentVersionId",
            latest_approved_version_id as "latestApprovedVersionId",
            current_version_number as "currentVersionNumber",
            current_version_source as "currentVersionSource",
            current_version_created_at as "currentVersionCreatedAt",
            section_coverage_json as "sectionCoverage",
            generation_job_id as "generationJobId",
            generation_status as "generationStatus",
            generation_error_code as "generationErrorCode",
            generation_transcript_id as "generationTranscriptId",
            generation_created_at as "generationCreatedAt",
            item_id as "itemId", item_stable_key as "itemStableKey",
            item_section as "itemSection", item_display_text as "itemDisplayText",
            item_ordinal as "itemOrdinal", item_origin_kind as "itemOriginKind",
            item_parent_id as "itemParentId",
            item_created_by_member_id as "itemCreatedByMemberId",
            item_exemption_reason as "itemExemptionReason",
            evidence_line_id as "evidenceLineId",
            evidence_line_number as "evidenceLineNumber",
            evidence_speaker_label as "evidenceSpeakerLabel",
            evidence_text as "evidenceText"
          from private.load_role_brain_generation_state(
            ${actorMemberId}::uuid, ${actorAuthUserId}::uuid, ${roleId}::uuid
          )
        `;
        return mergeGenerationState(base, generationRows);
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
