import {
  requestRoleBrainDiff,
  type RoleBrainDiffPort,
} from "./role-brain-diff.ts";
import {
  requestRoleBrainGeneration,
  type RoleBrainGenerationPort,
} from "./role-brain-generation.ts";
import {
  loadRoleBrainWorkspace,
  recordRoleTranscript,
  type RecordRoleTranscriptCommand,
  type RecordRoleTranscriptResult,
  type RoleBrainPort,
} from "./role-brain.ts";

export type RoleTranscriptExtractionPort = RoleBrainPort &
  RoleBrainGenerationPort &
  RoleBrainDiffPort;

/**
 * The transcript command, plus the key that makes the extraction request
 * replay. The transcript's own `idempotencyKey` keeps the record replayable, so
 * a Member can renew only the extraction key to start another attempt.
 */
export type SubmitRoleTranscriptForExtractionCommand =
  RecordRoleTranscriptCommand & Readonly<{ extractionIdempotencyKey: string }>;

/** Why no extraction was queued although the transcript is recorded. */
export type RoleTranscriptExtractionRefusal =
  "conflict" | "forbidden" | "not_found" | "unavailable";

export type RoleTranscriptExtraction =
  | Readonly<{
      jobId: string;
      kind: "generation";
      outboxEventId: string;
    }>
  | Readonly<{
      changeSetId: string;
      jobId: string;
      kind: "refinement";
      outboxEventId: string;
    }>
  | Readonly<{ code: RoleTranscriptExtractionRefusal; kind: "not_requested" }>;

export type SubmitRoleTranscriptForExtractionResult =
  | Readonly<{
      extraction: RoleTranscriptExtraction;
      ok: true;
      transcript: Readonly<{
        id: string;
        versionNumber: number;
        wasReplayed: boolean;
      }>;
    }>
  | Extract<RecordRoleTranscriptResult, Readonly<{ ok: false }>>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function notRequested(
  code: RoleTranscriptExtractionRefusal,
): RoleTranscriptExtraction {
  return Object.freeze({ code, kind: "not_requested" });
}

type ExtractionFailure = Readonly<{
  error: Readonly<{
    kind: "conflict" | "forbidden" | "not_found" | "unavailable";
  }>;
}>;

function refusalOf(failure: ExtractionFailure): RoleTranscriptExtraction {
  return notRequested(failure.error.kind);
}

async function requestExtraction(
  port: RoleTranscriptExtractionPort,
  command: SubmitRoleTranscriptForExtractionCommand,
  transcriptId: string,
): Promise<RoleTranscriptExtraction> {
  if (!uuidPattern.test(command.extractionIdempotencyKey)) {
    return notRequested("conflict");
  }
  // The lock version is read after the transcript is recorded so a refinement
  // request names the Role Brain as it stands now.
  const loaded = await loadRoleBrainWorkspace(port, {
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    roleId: command.roleId,
  });
  if (!loaded.ok) return notRequested(loaded.error.kind);
  const { workspace } = loaded;

  if (workspace.currentVersionId === null) {
    const requested = await requestRoleBrainGeneration(port, {
      actorAuthUserId: command.actorAuthUserId,
      actorMemberId: command.actorMemberId,
      correlationId: command.correlationId,
      idempotencyKey: command.extractionIdempotencyKey,
      roleId: command.roleId,
      transcriptId,
    });
    if (!requested.ok) return refusalOf(requested);
    return Object.freeze({
      jobId: requested.generation.jobId,
      kind: "generation",
      outboxEventId: requested.generation.outboxEventId,
    });
  }

  const requested = await requestRoleBrainDiff(port, {
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    correlationId: command.correlationId,
    expectedCurrentVersionId: workspace.currentVersionId,
    expectedLockVersion: workspace.lockVersion,
    idempotencyKey: command.extractionIdempotencyKey,
    roleId: command.roleId,
    transcriptId,
  });
  if (!requested.ok) return refusalOf(requested);
  return Object.freeze({
    changeSetId: requested.diff.changeSetId,
    jobId: requested.diff.jobId,
    kind: "refinement",
    outboxEventId: requested.diff.outboxEventId,
  });
}

/**
 * Record one validated transcript, then queue the extraction it calls for: a
 * first Role Brain when the Role has none, a proposed refinement when it has
 * one. Both requests only write a job and its outbox event, so no provider call
 * runs here. A transcript that is recorded but not extracted is reported as
 * `not_requested`, never as success, and the recorded version stays.
 */
export async function submitRoleTranscriptForExtraction(
  port: RoleTranscriptExtractionPort,
  command: SubmitRoleTranscriptForExtractionCommand,
): Promise<SubmitRoleTranscriptForExtractionResult> {
  const { extractionIdempotencyKey, ...record } = command;
  const recorded = await recordRoleTranscript(port, record);
  if (!recorded.ok) return recorded;

  let extraction: RoleTranscriptExtraction;
  try {
    extraction = await requestExtraction(
      port,
      { ...record, extractionIdempotencyKey },
      recorded.transcript.transcriptId,
    );
  } catch {
    extraction = notRequested("unavailable");
  }
  return Object.freeze({
    extraction,
    ok: true,
    transcript: Object.freeze({
      id: recorded.transcript.transcriptId,
      versionNumber: recorded.transcript.versionNumber,
      wasReplayed: recorded.transcript.wasReplayed,
    }),
  });
}
