import { z } from "zod";

import { v2ChatMaxFollowUps } from "../message";
import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

/** `prompts` is fixed by the contract: the message's follow-ups render here. */
export const followUpSuggestionsSchema = z.object({
  prompts: z.array(textSchema).min(1).max(v2ChatMaxFollowUps),
});

export type FollowUpSuggestionsData = z.infer<typeof followUpSuggestionsSchema>;

export const followUpSuggestionsSkeleton: V2ChatSkeletonShape = "line";
