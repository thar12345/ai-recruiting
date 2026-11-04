import {
  isCampaignBounceAcknowledgementToken,
  projectCampaignMembersAttention,
} from "@provena/domain";

import type { CampaignMembersSnapshotPort } from "./campaign-members.ts";
import type { CampaignPublicationActor } from "./campaign-publication.ts";

export type AcknowledgeCampaignBouncesCommand = CampaignPublicationActor &
  Readonly<{ roleId: string; token: string; correlationId: string }>;

export type CampaignBounceAcknowledgementWrite =
  | Readonly<{ outcome: "acknowledged"; acknowledgedCount: number }>
  | Readonly<{
      outcome:
        | "already_acknowledged"
        | "stale"
        | "archived"
        | "not_found"
        | "actor_forbidden"
        | "invalid_request";
    }>;

export type AcknowledgeCampaignBouncesResult =
  CampaignBounceAcknowledgementWrite | Readonly<{ outcome: "unavailable" }>;

/** The protected door re-derives the token under its lock and writes only on an exact match. */
export interface CampaignBounceAcknowledgementPort {
  readonly acknowledgeCampaignBounces: (
    command: AcknowledgeCampaignBouncesCommand,
  ) => Promise<CampaignBounceAcknowledgementWrite>;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * Acknowledges the bounces one rendered Members card named. It refuses before
 * writing whenever the current snapshot would not offer the control for that
 * exact token, so a failed or blocked member, an archived Role or a newer
 * bounce turns the press into a refresh rather than a hidden tag.
 */
export async function acknowledgeCampaignBounces(
  ports: CampaignMembersSnapshotPort & CampaignBounceAcknowledgementPort,
  command: AcknowledgeCampaignBouncesCommand,
): Promise<AcknowledgeCampaignBouncesResult> {
  if (
    ![
      command.actorMemberId,
      command.actorAuthUserId,
      command.roleId,
      command.correlationId,
    ].every((value) => uuidPattern.test(value)) ||
    !isCampaignBounceAcknowledgementToken(command.token)
  )
    return { outcome: "invalid_request" };
  const read = await ports.loadCampaignMembersSnapshot({
    actorMemberId: command.actorMemberId,
    actorAuthUserId: command.actorAuthUserId,
    roleId: command.roleId,
    offset: 0,
    limit: 1,
  });
  if (read.outcome === "actor_forbidden") return { outcome: "actor_forbidden" };
  if (read.outcome === "role_not_found") return { outcome: "not_found" };
  if (read.outcome !== "loaded") return { outcome: "unavailable" };
  const { snapshot } = read;
  if (snapshot.base.roleArchived) return { outcome: "archived" };
  const bounces = snapshot.bounceAcknowledgement;
  const attention = projectCampaignMembersAttention({
    counts: snapshot.buckets,
    bounces:
      bounces.kind === "available"
        ? { kind: "available", ...bounces.value }
        : { kind: "unavailable" },
    roleArchived: snapshot.base.roleArchived,
  });
  if (attention.acknowledgeToken !== command.token)
    return bounces.kind === "available" &&
      bounces.value.unacknowledgedCount === 0 &&
      bounces.value.acknowledgedCount === snapshot.buckets.bounced
      ? { outcome: "already_acknowledged" }
      : { outcome: "stale" };
  return ports.acknowledgeCampaignBounces(command);
}
