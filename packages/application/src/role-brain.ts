import {
  type RoleBrainCoverage,
  type RoleBrainSection,
  transcriptMaximumBytes,
  transcriptMaximumLines,
  type TranscriptLine,
  type TranscriptSourceKind,
} from "@provena/domain";

export type RoleBrainActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type TranscriptArtifact = Readonly<{
  bucket: "intake-transcripts";
  id: string;
  mediaType: "text/markdown" | "text/plain" | "text/vtt";
  objectPath: string;
  originalFilename: string;
  sha256: string;
  sizeBytes: number;
}>;

export type RecordRoleTranscriptCommand = RoleBrainActor &
  Readonly<{
    artifact: TranscriptArtifact | null;
    callOccurredAt: Date | null;
    capturedAt: Date;
    contentChecksum: string;
    correlationId: string;
    idempotencyKey: string;
    lines: readonly TranscriptLine[];
    rawText: string | null;
    roleId: string;
    sourceKind: TranscriptSourceKind;
  }>;

export type RecordedRoleTranscript = Readonly<{
  companyId: string;
  roleBrainId: string;
  roleId: string;
  transcriptId: string;
  versionNumber: number;
  wasReplayed: boolean;
}>;

export type RecordRoleTranscriptPortResult =
  | (RecordedRoleTranscript & Readonly<{ outcome: "created" | "replayed" }>)
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "idempotency_conflict"
        | "invalid_request"
        | "role_not_found";
    }>;

export type RoleTranscriptSnapshot = Readonly<{
  callOccurredAt: Date | null;
  capturedAt: Date;
  createdAt: Date;
  lineCount: number;
  lines: readonly Readonly<{
    id: string;
    lineNumber: number;
    speakerLabel: string | null;
    startedOffsetMs: number | null;
    text: string;
  }>[];
  mediaType: string | null;
  sourceKind: TranscriptSourceKind;
  transcriptId: string;
  versionNumber: number;
}>;

export type RoleBrainWorkspaceSnapshot = Readonly<{
  companyId: string;
  currentVersion: Readonly<{
    coverage: Readonly<Record<RoleBrainSection, RoleBrainCoverage>>;
    createdAt: Date;
    id: string;
    items: readonly Readonly<{
      createdByMemberId: string | null;
      displayText: string;
      evidenceExemptionReason: string | null;
      evidence: readonly Readonly<{
        lineId: string;
        lineNumber: number;
        speakerLabel: string | null;
        text: string;
      }>[];
      id: string;
      ordinal: number;
      originKind: "ai_extracted" | "human_authored";
      parentItemId: string | null;
      section: RoleBrainSection;
      stableKey: string;
    }>[];
    source: "ai" | "human_edit" | "import";
    versionNumber: number;
  }> | null;
  currentVersionId: string | null;
  generation: Readonly<{
    createdAt: Date;
    errorCode: string | null;
    jobId: string;
    status:
      | "cancelled"
      | "dead_lettered"
      | "failed"
      | "pending"
      | "processing"
      | "succeeded";
    transcriptId: string;
  }> | null;
  latestApprovedVersionId: string | null;
  lockVersion: number;
  roleBrainId: string;
  roleId: string;
  transcripts: readonly RoleTranscriptSnapshot[];
}>;

export type LoadRoleBrainWorkspacePortResult =
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>
  | Readonly<{
      outcome: "loaded";
      workspace: RoleBrainWorkspaceSnapshot;
    }>;

export interface RoleBrainPort {
  readonly loadRoleBrainWorkspace: (
    query: RoleBrainActor & Readonly<{ roleId: string }>,
  ) => Promise<LoadRoleBrainWorkspacePortResult>;
  readonly recordRoleTranscript: (
    command: RecordRoleTranscriptCommand,
  ) => Promise<RecordRoleTranscriptPortResult>;
}

export type RecordRoleTranscriptResult =
  | Readonly<{ ok: true; transcript: RecordedRoleTranscript }>
  | Readonly<{
      error: Readonly<{
        code:
          | "role_brain_forbidden"
          | "role_brain_idempotency_conflict"
          | "role_brain_invalid_request"
          | "role_brain_role_not_found";
        kind: "conflict" | "forbidden" | "not_found" | "validation";
      }>;
      ok: false;
    }>;

export type LoadRoleBrainWorkspaceResult =
  | Readonly<{ ok: true; workspace: RoleBrainWorkspaceSnapshot }>
  | Readonly<{
      error: Readonly<{
        code: "role_brain_forbidden" | "role_brain_role_not_found";
        kind: "forbidden" | "not_found";
      }>;
      ok: false;
    }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;

function validActor(actor: RoleBrainActor): boolean {
  return (
    uuidPattern.test(actor.actorAuthUserId) &&
    uuidPattern.test(actor.actorMemberId)
  );
}

function validDate(value: Date): boolean {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function validTranscriptCommand(command: RecordRoleTranscriptCommand): boolean {
  const lineNumbers = command.lines.map((line) => line.lineNumber);
  const artifactValid =
    command.artifact === null ||
    (canonicalUuidPattern.test(command.artifact.id) &&
      command.artifact.bucket === "intake-transcripts" &&
      command.artifact.objectPath !== "" &&
      command.artifact.objectPath.length <= 1_024 &&
      command.artifact.originalFilename !== "" &&
      command.artifact.originalFilename.length <= 255 &&
      Number.isSafeInteger(command.artifact.sizeBytes) &&
      command.artifact.sizeBytes >= 0 &&
      command.artifact.sizeBytes <= transcriptMaximumBytes &&
      checksumPattern.test(command.artifact.sha256));
  return (
    validActor(command) &&
    canonicalUuidPattern.test(command.roleId) &&
    canonicalUuidPattern.test(command.idempotencyKey) &&
    canonicalUuidPattern.test(command.correlationId) &&
    validDate(command.capturedAt) &&
    (command.callOccurredAt === null || validDate(command.callOccurredAt)) &&
    checksumPattern.test(command.contentChecksum) &&
    command.lines.length > 0 &&
    command.lines.length <= transcriptMaximumLines &&
    lineNumbers.every((lineNumber, index) => lineNumber === index + 1) &&
    command.lines.every(
      (line) =>
        checksumPattern.test(line.contentChecksum) &&
        (line.startedOffsetMs === null ||
          (Number.isSafeInteger(line.startedOffsetMs) &&
            line.startedOffsetMs >= 0)),
    ) &&
    artifactValid &&
    ((command.sourceKind === "granola_paste" &&
      command.rawText !== null &&
      command.artifact === null) ||
      (command.sourceKind === "granola_upload" &&
        command.rawText === null &&
        command.artifact !== null))
  );
}

const forbidden = Object.freeze({
  code: "role_brain_forbidden",
  kind: "forbidden",
} as const);

/** Store validated transcript anchors through one atomic persistence command. */
export async function recordRoleTranscript(
  port: RoleBrainPort,
  command: RecordRoleTranscriptCommand,
): Promise<RecordRoleTranscriptResult> {
  if (!validTranscriptCommand(command)) {
    return Object.freeze({
      error: Object.freeze({
        code: "role_brain_invalid_request",
        kind: "validation",
      }),
      ok: false,
    });
  }
  const result = await port.recordRoleTranscript(command);
  switch (result.outcome) {
    case "created":
    case "replayed":
      return Object.freeze({
        ok: true,
        transcript: Object.freeze({
          companyId: result.companyId,
          roleBrainId: result.roleBrainId,
          roleId: result.roleId,
          transcriptId: result.transcriptId,
          versionNumber: result.versionNumber,
          wasReplayed: result.wasReplayed,
        }),
      });
    case "actor_forbidden":
      return Object.freeze({ error: forbidden, ok: false });
    case "idempotency_conflict":
      return Object.freeze({
        error: Object.freeze({
          code: "role_brain_idempotency_conflict",
          kind: "conflict",
        }),
        ok: false,
      });
    case "role_not_found":
      return Object.freeze({
        error: Object.freeze({
          code: "role_brain_role_not_found",
          kind: "not_found",
        }),
        ok: false,
      });
    case "invalid_request":
      return Object.freeze({
        error: Object.freeze({
          code: "role_brain_invalid_request",
          kind: "validation",
        }),
        ok: false,
      });
  }
}

/** Load only the A2 Role Brain workspace, with no B-owned joins or facts. */
export async function loadRoleBrainWorkspace(
  port: RoleBrainPort,
  query: RoleBrainActor & Readonly<{ roleId: string }>,
): Promise<LoadRoleBrainWorkspaceResult> {
  if (!validActor(query) || !uuidPattern.test(query.roleId)) {
    return Object.freeze({ error: forbidden, ok: false });
  }
  const result = await port.loadRoleBrainWorkspace(query);
  if (result.outcome === "loaded") {
    return Object.freeze({ ok: true, workspace: result.workspace });
  }
  return Object.freeze({
    error:
      result.outcome === "actor_forbidden"
        ? forbidden
        : Object.freeze({
            code: "role_brain_role_not_found",
            kind: "not_found",
          } as const),
    ok: false,
  });
}
