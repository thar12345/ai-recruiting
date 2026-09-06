/**
 * The client-review attestation, and pausing a live campaign to edit it.
 *
 * The attestation is a pointer at an exact version rather than a flag, so
 * nothing in this layer clears it: a save appends a version, the pointer stops
 * equalling the current one, and the launch gate shuts by arithmetic.
 * `campaigns_launch_requires_client_review_check` is what makes the three
 * commands three rather than one -- ticking is refused while the campaign is
 * live, saving while paused is an ordinary save, and only the resume may move
 * the review pointer on a campaign that is not a draft.
 */

import type { CampaignSequenceActor } from "./campaign-sequence.ts";

export type SetCampaignClientReviewPortCommand = CampaignSequenceActor &
  Readonly<{
    correlationId: string;
    expectedLockVersion: bigint | null;
    /** The version the CPL read. A save since then is a conflict, not a tick. */
    expectedVersionId: string | null;
    reviewed: boolean;
    roleId: string;
  }>;

export type SetCampaignClientReviewPortResult = Readonly<{
  campaignId: string | null;
  clientReviewedAt: Date | null;
  clientReviewedByName: string | null;
  clientReviewedVersionId: string | null;
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "campaign_archived"
    | "campaign_live"
    | "campaign_not_found"
    | "conflict"
    | "invalid_request"
    | "reviewed"
    | "role_not_found"
    | "sequence_not_sendable"
    | "withdrawn";
}>;

export type PauseCampaignPortCommand = CampaignSequenceActor &
  Readonly<{
    campaignId: string;
    correlationId: string;
    expectedLockVersion: bigint | null;
  }>;

export type PauseCampaignPortResult = Readonly<{
  campaignId: string | null;
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "campaign_not_found"
    | "conflict"
    | "invalid_request"
    | "not_launched"
    | "paused";
}>;

export type ResumeCampaignPortCommand = CampaignSequenceActor &
  Readonly<{
    campaignId: string;
    /** True when the CPL is attesting the version they are resuming onto. */
    clientReviewed: boolean;
    correlationId: string;
    expectedLockVersion: bigint | null;
    expectedVersionId: string | null;
  }>;

export type ResumeCampaignPortResult = Readonly<{
  campaignId: string | null;
  clientReviewedVersionId: string | null;
  launchedVersionId: string | null;
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "campaign_not_found"
    | "client_review_required"
    | "conflict"
    | "invalid_request"
    | "not_paused"
    | "resumed"
    | "sequence_not_sendable";
}>;

export interface CampaignReviewPort {
  readonly pauseCampaign: (
    command: PauseCampaignPortCommand,
  ) => Promise<PauseCampaignPortResult>;
  readonly resumeCampaign: (
    command: ResumeCampaignPortCommand,
  ) => Promise<ResumeCampaignPortResult>;
  readonly setCampaignClientReview: (
    command: SetCampaignClientReviewPortCommand,
  ) => Promise<SetCampaignClientReviewPortResult>;
}

export type CampaignReviewErrorCode =
  | "campaign_archived"
  | "campaign_live"
  | "campaign_not_found"
  | "campaign_not_launched"
  | "campaign_not_paused"
  | "campaign_review_conflict"
  | "campaign_review_forbidden"
  | "campaign_review_invalid"
  | "client_review_required"
  | "role_not_found"
  | "sequence_not_sendable";

export type CampaignReviewError = Readonly<{
  code: CampaignReviewErrorCode;
  kind: "conflict" | "forbidden" | "not_found" | "validation";
}>;

function reviewError(
  code: CampaignReviewErrorCode,
  kind: CampaignReviewError["kind"],
): CampaignReviewError {
  return Object.freeze({ code, kind });
}

const reviewForbidden = reviewError("campaign_review_forbidden", "forbidden");
const reviewConflict = reviewError("campaign_review_conflict", "conflict");
const reviewInvalid = reviewError("campaign_review_invalid", "validation");

export type SetCampaignClientReviewResult =
  | Readonly<{
      campaignId: string;
      lockVersion: bigint;
      /** Null on a withdrawal: all three columns move together or not at all. */
      reviewedAt: Date | null;
      reviewedByName: string | null;
      reviewedVersionId: string | null;
      ok: true;
      outcome: "reviewed" | "withdrawn";
    }>
  | Readonly<{ error: CampaignReviewError; ok: false }>;

/**
 * PRD V1-OUT-28. Record or withdraw the attestation against an exact version.
 *
 * Any active Member may tick, which is D6 and not an oversight: V1 has no
 * reviewer tier, and inventing one here would be a permission model the rest
 * of the product does not have.
 */
export async function setCampaignClientReview(
  port: CampaignReviewPort,
  command: SetCampaignClientReviewPortCommand,
): Promise<SetCampaignClientReviewResult> {
  const result = await port.setCampaignClientReview(command);
  switch (result.outcome) {
    case "reviewed":
    case "withdrawn":
      if (result.campaignId === null || result.lockVersion === null) {
        // The command returns both together, so a partial row is a contract
        // violation rather than a state the screen can show.
        return Object.freeze({ error: reviewInvalid, ok: false });
      }
      return Object.freeze({
        campaignId: result.campaignId,
        lockVersion: result.lockVersion,
        ok: true,
        outcome: result.outcome,
        reviewedAt: result.clientReviewedAt,
        reviewedByName: result.clientReviewedByName,
        reviewedVersionId: result.clientReviewedVersionId,
      });
    case "actor_forbidden":
      return Object.freeze({ error: reviewForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({
        error: reviewError("role_not_found", "not_found"),
        ok: false,
      });
    case "campaign_not_found":
      return Object.freeze({
        error: reviewError("campaign_not_found", "not_found"),
        ok: false,
      });
    case "campaign_archived":
      return Object.freeze({
        error: reviewError("campaign_archived", "conflict"),
        ok: false,
      });
    case "campaign_live":
      return Object.freeze({
        error: reviewError("campaign_live", "conflict"),
        ok: false,
      });
    case "sequence_not_sendable":
      return Object.freeze({
        error: reviewError("sequence_not_sendable", "validation"),
        ok: false,
      });
    case "conflict":
      return Object.freeze({ error: reviewConflict, ok: false });
    case "invalid_request":
      return Object.freeze({ error: reviewInvalid, ok: false });
  }
}

export type PauseCampaignResult =
  | Readonly<{ campaignId: string; lockVersion: bigint; ok: true }>
  | Readonly<{ error: CampaignReviewError; ok: false }>;

/** PRD V1-OUT-12. Stop a live campaign so its copy can be edited. */
export async function pauseCampaign(
  port: CampaignReviewPort,
  command: PauseCampaignPortCommand,
): Promise<PauseCampaignResult> {
  const result = await port.pauseCampaign(command);
  switch (result.outcome) {
    case "paused":
      if (result.campaignId === null || result.lockVersion === null) {
        return Object.freeze({ error: reviewInvalid, ok: false });
      }
      return Object.freeze({
        campaignId: result.campaignId,
        lockVersion: result.lockVersion,
        ok: true,
      });
    case "actor_forbidden":
      return Object.freeze({ error: reviewForbidden, ok: false });
    case "campaign_not_found":
      return Object.freeze({
        error: reviewError("campaign_not_found", "not_found"),
        ok: false,
      });
    case "not_launched":
      return Object.freeze({
        error: reviewError("campaign_not_launched", "conflict"),
        ok: false,
      });
    case "conflict":
      return Object.freeze({ error: reviewConflict, ok: false });
    case "invalid_request":
      return Object.freeze({ error: reviewInvalid, ok: false });
  }
}

export type ResumeCampaignResult =
  | Readonly<{
      campaignId: string;
      launchedVersionId: string;
      lockVersion: bigint;
      ok: true;
    }>
  | Readonly<{ error: CampaignReviewError; ok: false }>;

/**
 * PRD V1-OUT-12 and V1-OUT-28. Send again from the version now current.
 *
 * `clientReviewed` says whether the CPL is attesting the version being
 * resumed onto. Resuming onto copy nobody has attested is refused rather than
 * carried, because a pointer that names a version nobody read is the one thing
 * the attestation exists to prevent.
 */
export async function resumeCampaign(
  port: CampaignReviewPort,
  command: ResumeCampaignPortCommand,
): Promise<ResumeCampaignResult> {
  const result = await port.resumeCampaign(command);
  switch (result.outcome) {
    case "resumed":
      if (
        result.campaignId === null ||
        result.launchedVersionId === null ||
        result.lockVersion === null
      ) {
        return Object.freeze({ error: reviewInvalid, ok: false });
      }
      return Object.freeze({
        campaignId: result.campaignId,
        launchedVersionId: result.launchedVersionId,
        lockVersion: result.lockVersion,
        ok: true,
      });
    case "actor_forbidden":
      return Object.freeze({ error: reviewForbidden, ok: false });
    case "campaign_not_found":
      return Object.freeze({
        error: reviewError("campaign_not_found", "not_found"),
        ok: false,
      });
    case "not_paused":
      return Object.freeze({
        error: reviewError("campaign_not_paused", "conflict"),
        ok: false,
      });
    case "client_review_required":
      return Object.freeze({
        error: reviewError("client_review_required", "validation"),
        ok: false,
      });
    case "sequence_not_sendable":
      return Object.freeze({
        error: reviewError("sequence_not_sendable", "validation"),
        ok: false,
      });
    case "conflict":
      return Object.freeze({ error: reviewConflict, ok: false });
    case "invalid_request":
      return Object.freeze({ error: reviewInvalid, ok: false });
  }
}
