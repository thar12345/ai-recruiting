import {
  checksumCampaignPublicationSelection,
  checksumHeyReachExportRequestV1,
  parseCampaignPublicationRequest,
  parseHeyReachExportRequest,
  type CandidacyOrigin,
  type CampaignPublicationExclusionsV1,
  type CampaignPublicationRequest,
  type HeyReachExportRequest,
} from "@provena/domain";

import type { CampaignSequenceActor } from "./campaign-sequence.ts";

export type CampaignPublicationActor = CampaignSequenceActor;
export type PublishCampaignMembersCommand = CampaignPublicationActor &
  CampaignPublicationRequest &
  Readonly<{ correlationId: string }>;

export const campaignPublicationRefusalCodes = Object.freeze([
  "actor_forbidden",
  "invalid_request",
  "idempotency_conflict",
  "role_not_found",
  "campaign_not_found",
  "campaign_archived",
  "role_brain_not_approved",
  "client_review_required",
  "check_unavailable",
] as const);
export type CampaignPublicationRefusalCode =
  (typeof campaignPublicationRefusalCodes)[number];
export type PublishCampaignMembersResult =
  | Readonly<{
      outcome: "published" | "replayed";
      batchId: string;
      campaignVersionId: string;
      publishedCount: number;
      exclusions: CampaignPublicationExclusionsV1;
    }>
  | Readonly<{
      outcome: "nothing_published";
      exclusions: CampaignPublicationExclusionsV1;
    }>
  | Readonly<{ outcome: CampaignPublicationRefusalCode }>;

export interface PublishCampaignMembersPort {
  /** Atomically authorize, lock, replay and publish. The request hash is derived again inside the protected command. */
  readonly publishCampaignMembers: (
    command: PublishCampaignMembersCommand,
  ) => Promise<PublishCampaignMembersResult>;
}

export type ReadyPoolQuery = CampaignPublicationActor &
  Readonly<{ roleId: string }>;
export type ReadyPoolMember = Readonly<{
  candidacyId: string;
  personId: string;
  fullName: string;
  currentTitle: string | null;
  currentCompanyName: string | null;
  currentTier: number | null;
  currentRankingReason: string | null;
  /** How the candidacy entered the pipeline; the Publish dialog tags a non-default one. */
  origin: CandidacyOrigin;
  scoringComplete: boolean;
  updatedAt: Date;
  suppression: Readonly<{
    id: string;
    reason: string;
    addedByName: string | null;
    addedAt: Date;
  }> | null;
  otherRoleTitle: string | null;
}>;
export type ReadyPoolResult =
  | Readonly<{ outcome: "loaded"; rows: readonly ReadyPoolMember[] }>
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" | "unavailable" }>;
export interface ReadyPoolPort {
  readonly loadReadyPool: (query: ReadyPoolQuery) => Promise<ReadyPoolResult>;
}

export type PreparedCampaignPublicationRequest = Readonly<{
  request: CampaignPublicationRequest;
  selectionHash: string;
}>;
export type PreparedHeyReachExportRequest = Readonly<{
  request: HeyReachExportRequest;
  requestHash: string;
}>;
export type PublicationPreparation<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; reason: "invalid_request" }>;

/** Preparation performs no authorization, persistence or provider work; mutable gates belong to the locked command. */
export async function prepareCampaignPublicationRequest(
  input: unknown,
): Promise<PublicationPreparation<PreparedCampaignPublicationRequest>> {
  const request = parseCampaignPublicationRequest(input);
  return request === null
    ? Object.freeze({ ok: false, reason: "invalid_request" })
    : Object.freeze({
        ok: true,
        value: Object.freeze({
          request,
          selectionHash: await checksumCampaignPublicationSelection(request),
        }),
      });
}

export async function prepareHeyReachExportRequest(
  input: unknown,
): Promise<PublicationPreparation<PreparedHeyReachExportRequest>> {
  const request = parseHeyReachExportRequest(input);
  return request === null
    ? Object.freeze({ ok: false, reason: "invalid_request" })
    : Object.freeze({
        ok: true,
        value: Object.freeze({
          request,
          requestHash: await checksumHeyReachExportRequestV1(request),
        }),
      });
}

export interface PublicationBatchDismissalPort {
  readonly dismissPublicationBatchSummary: (
    command: CampaignPublicationActor & Readonly<{ batchId: string }>,
  ) => Promise<
    Readonly<{
      outcome:
        "dismissed" | "already_dismissed" | "not_found" | "actor_forbidden";
    }>
  >;
}
