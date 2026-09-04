import type {
  CampaignSequenceStepRefusal,
  CampaignVersionOrigin,
} from "@provena/application";
import type { CampaignSequenceRefusal } from "@provena/domain";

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
      code: SequenceSuccessCode;
      origin: CampaignVersionOrigin;
      status: "success";
      versionNumber: number;
    }>;

export const idleSequenceMutationState = Object.freeze({
  status: "idle",
} as const satisfies SequenceMutationState);
