import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

/** `proposalId` is fixed by the contract; the card is itself the proposal. */
export const replyDraftSchema = z.object({
  proposalId: textSchema,
  candidateName: textSchema,
  draft: textSchema,
});

export type ReplyDraftData = z.infer<typeof replyDraftSchema>;

export const replyDraftSkeleton: V2ChatSkeletonShape = "card";
