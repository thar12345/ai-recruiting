import {
  canonicalHeyReachExportRequestV1,
  normalizeSuppressionLinkedInUrl,
  parseHeyReachExportScope,
  renderHeyReachCsvV1,
  type HeyReachCsvV1Row,
  type HeyReachExportRequest,
  type HeyReachExportScope,
} from "@provena/domain";

import type {
  CampaignMembersOptionalRead,
  HeyReachExportHistoryQuery,
  HeyReachExportHistoryRow,
} from "./campaign-members.ts";

import {
  prepareHeyReachExportRequest,
  type CampaignPublicationActor,
} from "./campaign-publication.ts";

/** Must match the future private Storage bucket and protected commit limit. */
export const heyReachExportMaximumBytes = 5 * 1024 * 1024;

export type HeyReachExportQuery = Readonly<{
  actor: CampaignPublicationActor;
  request: HeyReachExportRequest;
  /** Preparation only: each protected read/command derives this independently. */
  requestHash: string;
}>;
export type HeyReachExportSkippedMember = Readonly<{
  membershipId: string;
  fullName: string;
  reason: "no_linkedin_url";
}>;
export type HeyReachExportCandidate =
  | Readonly<{
      kind: "exportable";
      membershipId: string;
      fullName: string;
      row: HeyReachCsvV1Row;
    }>
  | (HeyReachExportSkippedMember & Readonly<{ kind: "skipped" }>);
export type HeyReachExportSnapshot = Readonly<{
  companyId: string;
  roleId: string;
  scope: HeyReachExportScope;
  candidates: readonly HeyReachExportCandidate[];
}>;
export type HeyReachExportArtifact = Readonly<{
  artifactId: string;
  objectPath: string;
  sha256: string;
  sizeBytes: number;
}>;
export type HeyReachExportReceipt = Readonly<{
  exportId: string;
  /** Read from the committed export row, never filled by echoing the caller. */
  idempotencyKey: string;
  companyId: string;
  roleId: string;
  scope: HeyReachExportScope;
  formatVersion: 1;
  requestHash: string;
  rowCount: number;
  artifact: HeyReachExportArtifact;
}>;
/** Download identity does not depend on reconstructing an original request scope. */
export type HeyReachExportDownloadQuery = Readonly<{
  actor: CampaignPublicationActor;
  roleId: string;
  exportId: string;
}>;
export type HeyReachExportDownloadDescriptor = Readonly<{
  exportId: string;
  companyId: string;
  roleId: string;
  formatVersion: 1;
  artifact: HeyReachExportArtifact;
}>;
export type HeyReachExportDownloadRead =
  | Readonly<{
      outcome: "loaded";
      descriptor: HeyReachExportDownloadDescriptor;
    }>
  | Readonly<{ outcome: "not_found" | "actor_forbidden" | "invalid_request" }>;
export interface HeyReachExportReadPort {
  /** Active-pair protected committed same-Role read; no current mutation-eligibility gate. */
  readonly loadCommittedExport: (
    query: HeyReachExportDownloadQuery,
  ) => Promise<HeyReachExportDownloadRead>;
  /** Bound to the Members coordinator's current read-only transaction handle. */
  readonly loadExportHistory: (
    query: HeyReachExportHistoryQuery,
  ) => Promise<
    CampaignMembersOptionalRead<readonly HeyReachExportHistoryRow[]>
  >;
}
export type HeyReachExportRefusal =
  | "idempotency_conflict"
  | "role_not_found"
  | "invalid_request"
  | "actor_forbidden";
export type HeyReachExportReplayRead =
  | Readonly<{ outcome: "replayed"; receipt: HeyReachExportReceipt }>
  | Readonly<{ outcome: "not_created" | HeyReachExportRefusal }>;
export type HeyReachExportCandidateRead =
  | Readonly<{ outcome: "loaded"; snapshot: HeyReachExportSnapshot }>
  | Readonly<{
      outcome: "role_not_found" | "invalid_request" | "actor_forbidden";
    }>;
export type HeyReachExportCommit = HeyReachExportQuery &
  Readonly<{
    companyId: string;
    correlationId: string;
    artifact: HeyReachExportArtifact;
    /** Exact matching keys only: names/CSV bytes never enter the transaction. */
    members: readonly Readonly<{
      membershipId: string;
      linkedinUrlSnapshot: string;
    }>[];
  }>;
export type HeyReachExportCommitResult =
  | Readonly<{
      outcome: "created" | "replayed";
      receipt: HeyReachExportReceipt;
    }>
  | Readonly<{
      outcome: HeyReachExportRefusal | "stale_selection" | "nothing_to_export";
    }>;
export type HeyReachExportUpload = Readonly<{
  actor: CampaignPublicationActor;
  companyId: string;
  roleId: string;
  bucket: "heyreach-exports";
  contentType: "text/csv";
  upsert: false;
  artifact: HeyReachExportArtifact;
  /** Immutable string; the adapter must upload its exact UTF-8 bytes, without BOM. */
  utf8Csv: string;
}>;
export interface HeyReachExportPorts {
  /** Protected active-pair read, before mutable eligibility; returns HeyReachExportReplayRead. */
  readonly loadExportReplay: (query: HeyReachExportQuery) => Promise<unknown>;
  /** Protected scope/eligibility read; returns HeyReachExportCandidateRead. */
  readonly loadExportCandidates: (
    query: HeyReachExportQuery,
  ) => Promise<unknown>;
  /** Repeats replay before eligibility under the campaign lock. Returns HeyReachExportCommitResult. */
  readonly commitExport: (command: HeyReachExportCommit) => Promise<unknown>;
  /** A fresh UUID per required upload, independent of the idempotency key. */
  readonly allocateArtifactId: () => string;
  /** INSERT only. Resolves {outcome:"uploaded"} only after those exact bytes are stored. No cleanup. */
  readonly uploadExportObject: (
    upload: HeyReachExportUpload,
  ) => Promise<unknown>;
}
export type HeyReachExportResult =
  | Readonly<{ outcome: "invalid_request"; request: null }>
  | Readonly<{
      outcome: "created";
      request: HeyReachExportRequest;
      receipt: HeyReachExportReceipt;
      skipped: readonly HeyReachExportSkippedMember[];
    }>
  | Readonly<{
      outcome: "replayed";
      request: HeyReachExportRequest;
      receipt: HeyReachExportReceipt;
    }>
  | Readonly<{
      outcome: "nothing_to_export";
      request: HeyReachExportRequest;
      skipped: readonly HeyReachExportSkippedMember[];
    }>
  | Readonly<{
      outcome:
        | HeyReachExportRefusal
        | "stale_selection"
        | "export_too_large"
        | "precommit_unavailable"
        | "upload_unavailable"
        | "export_outcome_unknown";
      /** Retry this identity. A pre-replay refusal never proves an earlier invocation did not commit. */
      request: HeyReachExportRequest;
    }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function keys(
  value: Record<string, unknown>,
  names: readonly string[],
): boolean {
  return (
    Object.keys(value).length === names.length &&
    names.every((key) => Object.hasOwn(value, key))
  );
}
function uuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}
function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function sameScope(
  scope: unknown,
  request: HeyReachExportRequest,
): HeyReachExportScope | null {
  const parsed = parseHeyReachExportScope(scope);
  return parsed !== null &&
    canonicalHeyReachExportRequestV1({ ...request, scope: parsed }) ===
      canonicalHeyReachExportRequestV1(request)
    ? parsed
    : null;
}
function objectPath(
  companyId: string,
  roleId: string,
  artifactId: string,
): string {
  return `${companyId}/${roleId}/${artifactId}/heyreach-v1.csv`;
}
/** Structural association only; authorization and committed ownership belong to protected ports. */
export function parseHeyReachExportArtifact(
  value: unknown,
  companyId: string,
  roleId: string,
): HeyReachExportArtifact | null {
  if (
    !uuid(companyId) ||
    !uuid(roleId) ||
    !record(value) ||
    !keys(value, ["artifactId", "objectPath", "sha256", "sizeBytes"]) ||
    !uuid(value.artifactId) ||
    value.objectPath !== objectPath(companyId, roleId, value.artifactId) ||
    typeof value.sha256 !== "string" ||
    !sha256Pattern.test(value.sha256) ||
    !count(value.sizeBytes) ||
    value.sizeBytes === 0 ||
    value.sizeBytes > heyReachExportMaximumBytes
  )
    return null;
  return Object.freeze({
    artifactId: value.artifactId,
    objectPath: value.objectPath,
    sha256: value.sha256,
    sizeBytes: value.sizeBytes,
  });
}
/** Validate a receipt against a separately prepared canonical request/hash. */
export function parseHeyReachExportReceipt(
  value: unknown,
  query: HeyReachExportQuery,
): HeyReachExportReceipt | null {
  if (
    !record(value) ||
    !keys(value, [
      "exportId",
      "idempotencyKey",
      "companyId",
      "roleId",
      "scope",
      "formatVersion",
      "requestHash",
      "rowCount",
      "artifact",
    ]) ||
    !uuid(value.exportId) ||
    value.idempotencyKey !== query.request.idempotencyKey ||
    !uuid(value.companyId) ||
    value.roleId !== query.request.roleId ||
    value.formatVersion !== 1 ||
    value.requestHash !== query.requestHash ||
    !count(value.rowCount) ||
    value.rowCount === 0
  )
    return null;
  const scope = sameScope(value.scope, query.request);
  const artifact = parseHeyReachExportArtifact(
    value.artifact,
    value.companyId,
    query.request.roleId,
  );
  if (
    scope === null ||
    artifact === null ||
    (scope.kind === "member" && value.rowCount !== 1)
  )
    return null;
  return Object.freeze({
    exportId: value.exportId,
    idempotencyKey: query.request.idempotencyKey,
    companyId: value.companyId,
    roleId: query.request.roleId,
    scope,
    formatVersion: 1,
    requestHash: query.requestHash,
    rowCount: value.rowCount,
    artifact,
  });
}
/** Exact committed-download association; the protected read owns authorization and provenance. */
export function parseHeyReachExportDownloadDescriptor(
  value: unknown,
  query: Pick<HeyReachExportDownloadQuery, "roleId" | "exportId">,
): HeyReachExportDownloadDescriptor | null {
  if (
    !uuid(query.roleId) ||
    !uuid(query.exportId) ||
    !record(value) ||
    !keys(value, [
      "exportId",
      "companyId",
      "roleId",
      "formatVersion",
      "artifact",
    ]) ||
    value.exportId !== query.exportId ||
    value.roleId !== query.roleId ||
    !uuid(value.companyId) ||
    value.formatVersion !== 1
  )
    return null;
  const artifact = parseHeyReachExportArtifact(
    value.artifact,
    value.companyId,
    query.roleId,
  );
  return artifact === null
    ? null
    : Object.freeze({
        exportId: query.exportId,
        companyId: value.companyId,
        roleId: query.roleId,
        formatVersion: 1,
        artifact,
      });
}

function parseCandidate(value: unknown): HeyReachExportCandidate | null {
  if (
    !record(value) ||
    !uuid(value.membershipId) ||
    typeof value.fullName !== "string" ||
    value.fullName.trim().length === 0
  )
    return null;
  if (
    value.kind === "skipped" &&
    keys(value, ["kind", "membershipId", "fullName", "reason"]) &&
    value.reason === "no_linkedin_url"
  )
    return Object.freeze({
      kind: "skipped",
      membershipId: value.membershipId,
      fullName: value.fullName,
      reason: "no_linkedin_url",
    });
  if (
    value.kind !== "exportable" ||
    !keys(value, ["kind", "membershipId", "fullName", "row"]) ||
    !record(value.row) ||
    !keys(value.row, [
      "firstName",
      "lastName",
      "linkedinUrl",
      "company",
      "position",
      "location",
    ])
  )
    return null;
  const row = value.row;
  if (
    typeof row.firstName !== "string" ||
    typeof row.lastName !== "string" ||
    typeof row.linkedinUrl !== "string" ||
    (row.company !== null && typeof row.company !== "string") ||
    (row.position !== null && typeof row.position !== "string") ||
    (row.location !== null && typeof row.location !== "string")
  )
    return null;
  const linkedin = normalizeSuppressionLinkedInUrl(row.linkedinUrl);
  if (
    !linkedin.ok ||
    row.linkedinUrl !== `https://www.${linkedin.value.normalizedValue}`
  )
    return null;
  return Object.freeze({
    kind: "exportable",
    membershipId: value.membershipId,
    fullName: value.fullName,
    row: Object.freeze({
      firstName: row.firstName,
      lastName: row.lastName,
      linkedinUrl: row.linkedinUrl,
      company: row.company,
      position: row.position,
      location: row.location,
    }),
  });
}
/** Validate and copy the complete original render snapshot; SQL remains authoritative for eligibility. */
export function parseHeyReachExportSnapshot(
  value: unknown,
  query: HeyReachExportQuery,
): HeyReachExportSnapshot | null {
  if (
    !record(value) ||
    !keys(value, ["companyId", "roleId", "scope", "candidates"]) ||
    !uuid(value.companyId) ||
    value.roleId !== query.request.roleId ||
    !Array.isArray(value.candidates)
  )
    return null;
  const scope = sameScope(value.scope, query.request);
  if (scope === null) return null;
  const candidates: HeyReachExportCandidate[] = [];
  const seen = new Set<string>();
  for (const raw of value.candidates) {
    const candidate = parseCandidate(raw);
    if (
      candidate === null ||
      seen.has(candidate.membershipId) ||
      (scope.kind === "member" && candidate.membershipId !== scope.membershipId)
    )
      return null;
    seen.add(candidate.membershipId);
    candidates.push(candidate);
  }
  return Object.freeze({
    companyId: value.companyId,
    roleId: query.request.roleId,
    scope,
    candidates: Object.freeze(candidates),
  });
}
function refusal(value: unknown): HeyReachExportRefusal | null {
  if (!record(value) || !keys(value, ["outcome"])) return null;
  switch (value.outcome) {
    case "idempotency_conflict":
    case "role_not_found":
    case "invalid_request":
    case "actor_forbidden":
      return value.outcome;
    default:
      return null;
  }
}
function onlyOutcome(value: unknown, outcome: string): boolean {
  return record(value) && keys(value, ["outcome"]) && value.outcome === outcome;
}
function receiptOutcome(
  value: unknown,
  query: HeyReachExportQuery,
  outcome: string,
): HeyReachExportReceipt | null {
  return record(value) &&
    keys(value, ["outcome", "receipt"]) &&
    value.outcome === outcome
    ? parseHeyReachExportReceipt(value.receipt, query)
    : null;
}

/**
 * Disconnected orchestration, not a Storage or database adapter. The protected
 * ports own authorization and set/status/URL concurrency checks; runtime output
 * validation cannot establish those facts from echoed IDs alone.
 */
export async function createHeyReachExport(
  input: unknown,
  ports: HeyReachExportPorts,
): Promise<HeyReachExportResult> {
  if (
    !record(input) ||
    !keys(input, ["actor", "request", "correlationId"]) ||
    !record(input.actor) ||
    !keys(input.actor, ["actorAuthUserId", "actorMemberId"]) ||
    !uuid(input.actor.actorAuthUserId) ||
    !uuid(input.actor.actorMemberId) ||
    !uuid(input.correlationId)
  )
    return Object.freeze({ outcome: "invalid_request", request: null });
  // Copy before preparation yields: caller mutation must not change actor or correlation.
  const actor = Object.freeze({
    actorAuthUserId: input.actor.actorAuthUserId,
    actorMemberId: input.actor.actorMemberId,
  });
  const correlationId = input.correlationId;
  const prepared = await prepareHeyReachExportRequest(input.request);
  if (!prepared.ok)
    return Object.freeze({ outcome: "invalid_request", request: null });
  const { request, requestHash } = prepared.value;
  const query = Object.freeze({ actor, request, requestHash });
  const result = (
    outcome:
      | HeyReachExportRefusal
      | "stale_selection"
      | "export_too_large"
      | "precommit_unavailable"
      | "upload_unavailable"
      | "export_outcome_unknown",
  ): HeyReachExportResult => Object.freeze({ outcome, request });
  let replay: unknown;
  try {
    replay = await ports.loadExportReplay(query);
  } catch {
    return result("export_outcome_unknown");
  }
  const previous = receiptOutcome(replay, query, "replayed");
  if (previous !== null)
    return Object.freeze({ outcome: "replayed", request, receipt: previous });
  const replayRefusal = refusal(replay);
  if (replayRefusal !== null) return result(replayRefusal);
  if (!onlyOutcome(replay, "not_created"))
    return result("export_outcome_unknown");

  let loaded: unknown;
  try {
    loaded = await ports.loadExportCandidates(query);
  } catch {
    return result("precommit_unavailable");
  }
  const readRefusal = refusal(loaded);
  if (readRefusal !== null && readRefusal !== "idempotency_conflict")
    return result(readRefusal);
  const snapshot =
    record(loaded) &&
    keys(loaded, ["outcome", "snapshot"]) &&
    loaded.outcome === "loaded"
      ? parseHeyReachExportSnapshot(loaded.snapshot, query)
      : null;
  if (snapshot === null) return result("precommit_unavailable");
  const rows: HeyReachCsvV1Row[] = [];
  const members: {
    readonly membershipId: string;
    readonly linkedinUrlSnapshot: string;
  }[] = [];
  const skips: HeyReachExportSkippedMember[] = [];
  for (const candidate of snapshot.candidates) {
    if (candidate.kind === "exportable") {
      rows.push(candidate.row);
      members.push(
        Object.freeze({
          membershipId: candidate.membershipId,
          linkedinUrlSnapshot: candidate.row.linkedinUrl,
        }),
      );
    } else {
      skips.push(
        Object.freeze({
          membershipId: candidate.membershipId,
          fullName: candidate.fullName,
          reason: candidate.reason,
        }),
      );
    }
  }
  const skipped = Object.freeze(skips);
  if (rows.length === 0)
    return Object.freeze({ outcome: "nothing_to_export", request, skipped });
  // Render once before yielding. Neither mutable source objects nor a second
  // read can change these bytes or the matching keys sent to commit.
  const utf8Csv = renderHeyReachCsvV1(rows);
  const bytes = new TextEncoder().encode(utf8Csv);
  if (bytes.byteLength > heyReachExportMaximumBytes)
    return result("export_too_large");
  let artifact: HeyReachExportArtifact;
  try {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const sha256 = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const artifactId = ports.allocateArtifactId();
    if (!uuid(artifactId) || artifactId === request.idempotencyKey)
      return result("precommit_unavailable");
    artifact = Object.freeze({
      artifactId,
      objectPath: objectPath(snapshot.companyId, request.roleId, artifactId),
      sha256,
      sizeBytes: bytes.byteLength,
    });
  } catch {
    return result("precommit_unavailable");
  }
  try {
    const uploaded = await ports.uploadExportObject(
      Object.freeze({
        actor,
        companyId: snapshot.companyId,
        roleId: request.roleId,
        bucket: "heyreach-exports",
        contentType: "text/csv",
        upsert: false,
        artifact,
        utf8Csv,
      }),
    );
    if (!onlyOutcome(uploaded, "uploaded")) return result("upload_unavailable");
  } catch {
    return result("upload_unavailable");
  }

  const command = Object.freeze({
    ...query,
    companyId: snapshot.companyId,
    correlationId,
    artifact,
    members: Object.freeze(members),
  });
  try {
    const committed = await ports.commitExport(command);
    const original = receiptOutcome(committed, query, "replayed");
    if (original !== null && original.companyId === snapshot.companyId)
      return Object.freeze({ outcome: "replayed", request, receipt: original });
    const created = receiptOutcome(committed, query, "created");
    if (
      created !== null &&
      created.companyId === snapshot.companyId &&
      created.rowCount === members.length &&
      created.artifact.artifactId === artifact.artifactId &&
      created.artifact.objectPath === artifact.objectPath &&
      created.artifact.sha256 === artifact.sha256 &&
      created.artifact.sizeBytes === artifact.sizeBytes
    )
      return Object.freeze({
        outcome: "created",
        request,
        receipt: created,
        skipped,
      });
    const commitRefusal = refusal(committed);
    if (commitRefusal !== null) return result(commitRefusal);
    if (onlyOutcome(committed, "stale_selection"))
      return result("stale_selection");
    if (onlyOutcome(committed, "nothing_to_export"))
      return Object.freeze({ outcome: "nothing_to_export", request, skipped });
  } catch {
    /* A lost response is not a rollback. Resolve below, never delete. */
  }
  // Bounded resolution only. Even not_created may race an in-flight commit;
  // actor/input refusals occur before replay and cannot disprove it either.
  try {
    const resolved = receiptOutcome(
      await ports.loadExportReplay(query),
      query,
      "replayed",
    );
    if (resolved !== null && resolved.companyId === snapshot.companyId)
      return Object.freeze({ outcome: "replayed", request, receipt: resolved });
  } catch {
    /* Preserve the identity for a later explicit retry. */
  }
  return result("export_outcome_unknown");
}
