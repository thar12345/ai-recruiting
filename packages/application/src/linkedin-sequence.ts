import {
  validateLinkedInSequenceCopy,
  type LinkedInSequenceRefusal,
} from "@provena/domain";

export type LinkedInSequenceActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type LinkedInSequenceVersion = Readonly<{
  id: string;
  versionNumber: number;
  connectionNote: string;
  recruitingMessage: string;
  createdAt: Date;
  authorName: string | null;
  origin: "cpl_edited" | "restored";
  restoredFromVersionId: string | null;
}>;

export type LinkedInSequenceSnapshot = Readonly<{
  campaignId: string | null;
  currentVersionId: string | null;
  reviewedVersionId: string | null;
  lockVersion: bigint | null;
  currentVersion: LinkedInSequenceVersion | null;
  reviewedVersion: LinkedInSequenceVersion | null;
  versions: readonly LinkedInSequenceVersion[];
  hasMore: boolean;
  sender: Readonly<{
    id: string;
    firstName: string;
    title: string | null;
  }> | null;
}>;

export type LoadLinkedInSequenceResult =
  | Readonly<{ outcome: "loaded"; snapshot: LinkedInSequenceSnapshot }>
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>;

export type SaveLinkedInSequenceCommand = Readonly<{
  roleId: string;
  expectedLockVersion: bigint | null;
  expectedCurrentVersionId: string | null;
  connectionNote: string;
  recruitingMessage: string;
  restoredFromVersionId: string | null;
  idempotencyKey: string;
  correlationId: string;
}>;

export type SaveLinkedInSequenceResult =
  | Readonly<{
      outcome: "saved" | "replayed" | "unchanged";
      campaignId: string;
      versionId: string;
      versionNumber: number;
      lockVersion: bigint;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "role_not_found"
        | "conflict"
        | "campaign_locked"
        | "invalid_request";
    }>;

export interface LinkedInSequencePort {
  loadLinkedInSequence(
    actor: LinkedInSequenceActor,
    command: Readonly<{ roleId: string }>,
  ): Promise<LoadLinkedInSequenceResult>;
  saveLinkedInSequence(
    actor: LinkedInSequenceActor,
    command: SaveLinkedInSequenceCommand,
  ): Promise<SaveLinkedInSequenceResult>;
  reviewLinkedInSequence(
    actor: LinkedInSequenceActor,
    command: Readonly<{
      roleId: string;
      expectedCurrentVersionId: string;
      expectedSenderContextId: string;
      expectedLockVersion: bigint;
    }>,
  ): Promise<
    Readonly<{
      outcome:
        | "reviewed"
        | "sender_unavailable"
        | "actor_forbidden"
        | "role_not_found"
        | "conflict";
    }>
  >;
}

export type SaveLinkedInSequenceApplicationResult =
  | SaveLinkedInSequenceResult
  | Readonly<{
      outcome: "invalid_request";
      refusals: readonly LinkedInSequenceRefusal[];
    }>;

export async function saveLinkedInSequence(
  port: LinkedInSequencePort,
  actor: LinkedInSequenceActor,
  command: SaveLinkedInSequenceCommand,
): Promise<SaveLinkedInSequenceApplicationResult> {
  // Restoration resolves immutable source copy inside the protected SQL door.
  // Browser copy is ignored for that operation and cannot select its content.
  if (command.restoredFromVersionId === null) {
    const refusals = validateLinkedInSequenceCopy(command);
    if (refusals.length > 0) return { outcome: "invalid_request", refusals };
  }
  return port.saveLinkedInSequence(actor, command);
}
