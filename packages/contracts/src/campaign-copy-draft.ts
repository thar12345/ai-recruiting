import { z } from "zod";

/**
 * What the drafting agent is allowed to return.
 *
 * Deliberately minimal. The sequence's anatomy -- how many steps, which days,
 * which step carries the subject -- is instruction in the prompt and law in
 * `@provena/domain`'s sequence rules and the database's constraints, not a
 * second set of rules stated here. What this boundary owns is the wire shape:
 * a bounded array of bounded fields, with `subject` explicitly nullable because
 * a follow-up replies on the first email's thread and carries none.
 *
 * The body arrives as HTML in the same constrained subset a CPL types and goes
 * through the same sanitiser and the same policy a manual save uses. Nothing
 * here inspects it: there is one definition of legal copy and the agent is not
 * a privileged writer.
 */
export const campaignCopyDraftStepSchema = z
  .object({
    body_html: z.string().min(1).max(10_000),
    day_offset: z.number().int().min(0).max(14),
    subject: z.string().max(200).nullable(),
  })
  .strict();

export const campaignCopyDraftOutputSchema = z
  .object({
    steps: z.array(campaignCopyDraftStepSchema).min(2).max(3),
  })
  .strict();

export type CampaignCopyDraftStep = z.infer<typeof campaignCopyDraftStepSchema>;
export type CampaignCopyDraftOutput = z.infer<
  typeof campaignCopyDraftOutputSchema
>;

/**
 * JSON Schema persisted with prompt version 1 and sent unchanged to OpenAI.
 * The runtime Zod boundary above remains authoritative for provider responses.
 */
export const campaignCopyDraftJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    steps: {
      items: {
        additionalProperties: false,
        properties: {
          body_html: { maxLength: 10_000, minLength: 1, type: "string" },
          day_offset: { maximum: 14, minimum: 0, type: "integer" },
          subject: { maxLength: 200, type: ["string", "null"] },
        },
        required: ["day_offset", "subject", "body_html"],
        type: "object",
      },
      maxItems: 3,
      minItems: 2,
      type: "array",
    },
  },
  required: ["steps"],
  type: "object",
} as const);
