import { autonomousSourcingPersonaTextMentionsProtectedAttribute } from "@provena/contracts";
import {
  autonomousSourcingBriefFingerprint,
  buildAutonomousSourcingBrief,
  type AutonomousSourcingBrief,
  type AutonomousSourcingBriefInputs,
  type AutonomousSourcingBriefMissingPart,
  type AutonomousSourcingBriefScreening,
  type AutonomousSourcingBriefSourcePointer,
} from "@provena/domain";

/**
 * PRO-781. The seam in front of the Brains. A round reads the Role's brief and nothing else, so a
 * second place the Brains come from (SL-30) is one more implementation of
 * `AutonomousSourcingBriefSource`, not a rewrite of every reader. The source only reads; the
 * domain builder screens and shapes what it returns, and the store keeps the result as an
 * immutable snapshot. Nothing here carries a candidate, a message or a credential: a brief holds
 * Role Brain text, and that text may name people the way the Role Brain does.
 */

export type AutonomousSourcingBriefInputsResult =
  | Readonly<{ inputs: AutonomousSourcingBriefInputs; outcome: "loaded" }>
  | Readonly<{ outcome: "role_not_found" }>;

export interface AutonomousSourcingBriefSource {
  /** Reads the raw inputs of a Role's brief. Locks nothing and writes nothing. */
  loadAutonomousSourcingBriefInputs: (
    roleId: string,
  ) => Promise<AutonomousSourcingBriefInputsResult>;
}

export type SaveAutonomousSourcingBriefSnapshotCommand = Readonly<{
  brief: AutonomousSourcingBrief;
  fingerprint: string;
  roleId: string;
  screening: AutonomousSourcingBriefScreening;
  source: AutonomousSourcingBriefSourcePointer;
}>;

export type SaveAutonomousSourcingBriefSnapshotResult =
  | Readonly<{
      briefId: string;
      fingerprint: string;
      outcome: "saved" | "existing";
    }>
  | Readonly<{
      outcome:
        | "sources_changed"
        | "role_not_found"
        | "fingerprint_conflict"
        | "invalid_request";
    }>;

export type ReadAutonomousSourcingBriefSnapshotResult =
  | Readonly<{
      brief: AutonomousSourcingBrief;
      briefId: string;
      createdAt: Date;
      fingerprint: string;
      outcome: "loaded";
      roleId: string;
      source: AutonomousSourcingBriefSourcePointer;
    }>
  | Readonly<{ outcome: "not_found" }>;

export interface AutonomousSourcingBriefSnapshotStore {
  /**
   * Saves a brief, or returns the row that already holds equal content. Refuses with
   * `sources_changed` when the Brains or the stage moved since the inputs were read.
   */
  saveAutonomousSourcingBriefSnapshot: (
    command: SaveAutonomousSourcingBriefSnapshotCommand,
  ) => Promise<SaveAutonomousSourcingBriefSnapshotResult>;
  /** Reads a snapshot of the Role. Another Role's snapshot is `not_found`. */
  readAutonomousSourcingBriefSnapshot: (
    query: Readonly<{ briefId: string; roleId: string }>,
  ) => Promise<ReadAutonomousSourcingBriefSnapshotResult>;
}

export type LoadAutonomousSourcingBriefResult =
  | Readonly<{
      brief: AutonomousSourcingBrief;
      fingerprint: string;
      outcome: "ready";
      screening: AutonomousSourcingBriefScreening;
      source: AutonomousSourcingBriefSourcePointer;
    }>
  | Readonly<{
      missing: readonly AutonomousSourcingBriefMissingPart[];
      outcome: "not_ready";
    }>
  | Readonly<{ outcome: "role_not_found" }>;

/**
 * Builds the Role's brief from its source, with the age and gender screen the persona and judge
 * screens use, and fingerprints it. `not_ready` names every missing part and is an answer, not an
 * error.
 */
export async function loadAutonomousSourcingBrief(
  source: Pick<
    AutonomousSourcingBriefSource,
    "loadAutonomousSourcingBriefInputs"
  >,
  roleId: string,
): Promise<LoadAutonomousSourcingBriefResult> {
  const loaded = await source.loadAutonomousSourcingBriefInputs(roleId);
  if (loaded.outcome === "role_not_found") {
    return Object.freeze({ outcome: "role_not_found" });
  }
  const built = buildAutonomousSourcingBrief(loaded.inputs, {
    mentionsProtectedAttribute:
      autonomousSourcingPersonaTextMentionsProtectedAttribute,
  });
  if (built.outcome === "not_ready") return built;
  return Object.freeze({
    brief: built.brief,
    fingerprint: await autonomousSourcingBriefFingerprint(built.brief),
    outcome: "ready" as const,
    screening: built.screening,
    source: built.source,
  });
}

export type SnapshotAutonomousSourcingBriefResult =
  | Readonly<{
      brief: AutonomousSourcingBrief;
      briefId: string;
      fingerprint: string;
      outcome: "saved" | "existing";
    }>
  | Readonly<{
      missing: readonly AutonomousSourcingBriefMissingPart[];
      outcome: "not_ready";
    }>
  | Readonly<{
      outcome:
        | "sources_changed"
        | "role_not_found"
        | "fingerprint_conflict"
        | "invalid_request";
    }>;

/**
 * Loads the Role's brief and saves it. A brief that is not ready is never saved. There is no retry
 * here: the step that calls this owns retries, and a `sources_changed` answer means load again.
 */
export async function snapshotAutonomousSourcingBrief(
  ports: Readonly<{
    source: Pick<
      AutonomousSourcingBriefSource,
      "loadAutonomousSourcingBriefInputs"
    >;
    store: Pick<
      AutonomousSourcingBriefSnapshotStore,
      "saveAutonomousSourcingBriefSnapshot"
    >;
  }>,
  roleId: string,
): Promise<SnapshotAutonomousSourcingBriefResult> {
  const loaded = await loadAutonomousSourcingBrief(ports.source, roleId);
  if (loaded.outcome !== "ready") return loaded;
  const saved = await ports.store.saveAutonomousSourcingBriefSnapshot({
    brief: loaded.brief,
    fingerprint: loaded.fingerprint,
    roleId,
    screening: loaded.screening,
    source: loaded.source,
  });
  if ("briefId" in saved) {
    return Object.freeze({
      brief: loaded.brief,
      briefId: saved.briefId,
      fingerprint: saved.fingerprint,
      outcome: saved.outcome,
    });
  }
  return saved;
}

export type CheckAutonomousSourcingBriefChangeResult =
  | Readonly<{
      currentFingerprint: string;
      outcome: "unchanged" | "changed";
      snapshotFingerprint: string;
    }>
  | Readonly<{
      missing: readonly AutonomousSourcingBriefMissingPart[];
      outcome: "not_ready";
    }>
  | Readonly<{ outcome: "snapshot_not_found" | "role_not_found" }>;

/**
 * Whether the Role's brief now differs from a snapshot, by fingerprint alone: a re-approval of equal
 * content is not a change. Reads nothing but the snapshot and the source.
 */
export async function checkAutonomousSourcingBriefChange(
  ports: Readonly<{
    source: Pick<
      AutonomousSourcingBriefSource,
      "loadAutonomousSourcingBriefInputs"
    >;
    store: Pick<
      AutonomousSourcingBriefSnapshotStore,
      "readAutonomousSourcingBriefSnapshot"
    >;
  }>,
  query: Readonly<{ briefId: string; roleId: string }>,
): Promise<CheckAutonomousSourcingBriefChangeResult> {
  const snapshot = await ports.store.readAutonomousSourcingBriefSnapshot(query);
  if (snapshot.outcome === "not_found") {
    return Object.freeze({ outcome: "snapshot_not_found" });
  }
  const current = await loadAutonomousSourcingBrief(ports.source, query.roleId);
  if (current.outcome !== "ready") return current;
  return Object.freeze({
    currentFingerprint: current.fingerprint,
    outcome:
      current.fingerprint === snapshot.fingerprint
        ? ("unchanged" as const)
        : ("changed" as const),
    snapshotFingerprint: snapshot.fingerprint,
  });
}
