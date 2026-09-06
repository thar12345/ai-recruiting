import type {
  CampaignSequenceStepRefusal,
  CampaignVersionOrigin,
} from "@provena/application";
import type { CampaignSequenceRefusal } from "@provena/domain";

import type { CampaignReviewErrorCode } from "@/features/outreach/campaign-review-action-state";
import type { CampaignSequenceHistoryView } from "@/features/outreach/sequence-view-model";

/**
 * What saving a sequence tells the CPL who wrote it.
 *
 * It exists apart from `sequence-actions.ts` so the editor can import the union
 * without dragging that module's `server-only` imports into the browser bundle,
 * which is the same reason `sending-action-state.ts` exists.
 *
 * A refusal carries the domain's own unions rather than a re-coded copy of
 * them. `screens.md` SC10 wants every refusal to name the step and the exact
 * token at fault, and the application layer has already attached the derived
 * step number to each body refusal; re-mapping those into a second vocabulary
 * here would be one more thing to keep in step with the database's outcomes and
 * the drafting agent's rejection codes.
 */

export type SequenceErrorCode =
  | "campaign-locked"
  | "invalid-request"
  | "not-found"
  /**
   * The version a CPL asked to restore holds no steps. CS1's migration used to
   * open a campaign with an empty version, and those rows are immutable, so a
   * Role can carry one; there is nothing in it to write forward.
   */
  | "restore-source-empty"
  /** The version is not in this Role's history, so nothing was restored. */
  | "restore-source-missing"
  | "role-brain-not-approved"
  | "unavailable";

export type SequenceSuccessCode = "saved" | "unchanged";

export type SequenceMutationState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SequenceErrorCode; status: "error" }>
  | Readonly<{
      bodyRefusals: readonly CampaignSequenceStepRefusal[];
      code: "refused";
      shapeRefusals: readonly CampaignSequenceRefusal[];
      status: "error";
    }>
  /**
   * `screens.md` SC12. Someone else saved while this editor was open. The name
   * is the author of the version now stored, read back after the refusal; it is
   * null when that Member carries no display name, which is a version whose
   * author cannot be named rather than an absent conflict.
   */
  | Readonly<{
      authorName: string | null;
      code: "conflict";
      status: "error";
    }>
  | Readonly<{
      campaignId: string;
      code: SequenceSuccessCode;
      /** Decimal string: a bigint cannot cross the server/client boundary. */
      lockVersion: string;
      origin: CampaignVersionOrigin;
      status: "success";
      versionId: string;
      versionNumber: number;
    }>
  /**
   * `screens.md`'s paused card fires two commands from one button: the save,
   * then the resume. They are separate outcomes rather than one, because a
   * save that lands with a resume that does not leaves the campaign paused
   * with the new copy stored -- a state to retry from, not a torn one.
   */
  | Readonly<{ code: CampaignReviewErrorCode; status: "resume-error" }>
  | Readonly<{ status: "resumed"; versionNumber: number }>;

export const idleSequenceMutationState = Object.freeze({
  status: "idle",
} as const satisfies SequenceMutationState);

/**
 * What reading the version history tells the CPL who opened it.
 *
 * The history is read when the sheet opens rather than with the tab, because
 * the Outreach tab pays for its loaders on every visit and only a CPL who came
 * looking for an older version needs the copy of versions nobody is editing.
 */
export type SequenceHistoryState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "loading" }>
  | Readonly<{ code: "not-found" | "unavailable"; status: "error" }>
  | Readonly<{ history: CampaignSequenceHistoryView; status: "loaded" }>;

export const idleSequenceHistoryState = Object.freeze({
  status: "idle",
} as const satisfies SequenceHistoryState);

/**
 * What asking for a draft tells the CPL who asked. `screens.md` SC3 and SC24.
 *
 * It is a union of its own rather than a case of `SequenceMutationState`,
 * because a draft request and a save fail for different reasons and share no
 * refusal: a save can conflict with another Member's version, and a request can
 * find one already running.
 */
export type SequenceDraftErrorCode =
  | "campaign-locked"
  | "company-brain-pending"
  | "conflict"
  | "invalid-request"
  | "not-found"
  | "reason-required"
  | "role-brain-not-approved"
  | "unavailable";

export type SequenceDraftRequestState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SequenceDraftErrorCode; status: "error" }>
  | Readonly<{ status: "requested" }>;

export const idleSequenceDraftRequestState = Object.freeze({
  status: "idle",
} as const satisfies SequenceDraftRequestState);
