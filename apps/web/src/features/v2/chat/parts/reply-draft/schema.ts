import { z } from "zod";

import {
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

/**
 * `proposalId` is fixed by the contract; the card is itself the proposal.
 * Every state (reviewing, editing, sending, sent, failed, cancelled) comes
 * from `confirmationState` or local UI state, so the payload has no status.
 */
export const replyDraftSchema = z.object({
  proposalId: textSchema,
  candidateName: textSchema,
  roleId: roleIdSchema,
  draft: textSchema,
});

export type ReplyDraftData = z.infer<typeof replyDraftSchema>;

export const replyDraftSkeleton: V2ChatSkeletonShape = "card";
