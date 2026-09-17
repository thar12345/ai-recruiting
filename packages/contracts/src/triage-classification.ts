import {
  normalizeReplyClassificationRationale,
  replyClassificationRationaleMaxLength,
  replyLabels,
} from "@provena/domain";
import { z } from "zod";

/**
 * What the reply classifier is allowed to return: exactly one label and a short
 * rationale a CPL reads on the thread.
 *
 * The rationale is normalised before it is measured, so a model that pads with
 * line breaks is judged on the text a person will see. A rationale that is
 * still too long, or empty, is invalid output rather than something to
 * truncate: a cut-off explanation reads as a different explanation.
 */
export const replyClassificationOutputSchema = z
  .object({
    label: z.enum(replyLabels),
    rationale: z
      .string()
      .transform(normalizeReplyClassificationRationale)
      .pipe(z.string().min(1).max(replyClassificationRationaleMaxLength)),
  })
  .strict();

export type ReplyClassificationProviderOutput = z.infer<
  typeof replyClassificationOutputSchema
>;

/**
 * JSON Schema persisted with prompt version 1 and sent unchanged to OpenAI.
 * The runtime Zod boundary above remains authoritative for provider responses.
 */
export const replyClassificationJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    label: { enum: replyLabels, type: "string" },
    rationale: {
      maxLength: replyClassificationRationaleMaxLength,
      minLength: 1,
      type: "string",
    },
  },
  required: ["label", "rationale"],
  type: "object",
} as const);
