import { triageReplyBodyMaxLength } from "@provena/domain";
import { z } from "zod";

/**
 * What the Triage drafting agent is allowed to return, for a candidate reply and
 * a submission note alike: one plain-text field.
 *
 * The wire shape bounds length and nothing else. A candidate reply then goes
 * through the same reply-body sanitiser a hand-typed reply does, and both kinds
 * through their grounding checks, so there is one definition of a legal draft
 * and the agent is not a privileged writer.
 */
export const messageDraftOutputSchema = z
  .object({
    text: z.string().min(1).max(triageReplyBodyMaxLength),
  })
  .strict();

export type MessageDraftOutput = z.infer<typeof messageDraftOutputSchema>;

/**
 * JSON Schema persisted with both drafting prompts' version 1 and sent
 * unchanged to OpenAI. The runtime Zod boundary above remains authoritative.
 */
export const messageDraftJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    text: {
      maxLength: triageReplyBodyMaxLength,
      minLength: 1,
      type: "string",
    },
  },
  required: ["text"],
  type: "object",
} as const);
