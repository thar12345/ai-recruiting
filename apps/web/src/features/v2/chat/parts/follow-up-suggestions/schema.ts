import { z } from "zod";

import { v2ChatMaxFollowUps } from "../message";
import { normaliseV2ChatPrompt } from "../script";
import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

/**
 * `prompts` is fixed by the contract: the message's follow-ups render here.
 * Two prompts that read the same would be two chips for one question.
 */
export const followUpSuggestionsSchema = z
  .object({
    prompts: z.array(textSchema).min(1).max(v2ChatMaxFollowUps),
  })
  .refine(
    ({ prompts }) =>
      new Set(prompts.map(normaliseV2ChatPrompt)).size === prompts.length,
    { message: "Follow-up prompts must be distinct", path: ["prompts"] },
  );

export type FollowUpSuggestionsData = z.infer<typeof followUpSuggestionsSchema>;

export const followUpSuggestionsSkeleton: V2ChatSkeletonShape = "line";
