import { z } from "zod";

import { roleBrainSectionNames } from "./role-brain-generation.ts";

export const roleBrainDiffOperationSchema = z.enum(["add", "change", "remove"]);

const roleBrainDiffProposalSchema = z
  .object({
    evidenceLineNumbers: z
      .array(z.number().int().min(1).max(10_000))
      .min(1)
      .max(100)
      .refine((lines) => new Set(lines).size === lines.length, {
        message: "Evidence line numbers must be unique.",
      }),
    operation: roleBrainDiffOperationSchema,
    proposedDisplayText: z.string().trim().min(1).max(5_000).nullable(),
    section: z.enum(roleBrainSectionNames),
    targetOrdinal: z.number().int().min(1).max(50).nullable(),
  })
  .strict()
  .superRefine((proposal, context) => {
    const expectsTarget = proposal.operation !== "add";
    if ((proposal.targetOrdinal !== null) !== expectsTarget) {
      context.addIssue({
        code: "custom",
        message: "Only change and remove proposals identify a target.",
        path: ["targetOrdinal"],
      });
    }
    const expectsText = proposal.operation !== "remove";
    if ((proposal.proposedDisplayText !== null) !== expectsText) {
      context.addIssue({
        code: "custom",
        message: "Add and change proposals require proposed text.",
        path: ["proposedDisplayText"],
      });
    }
  });

export const roleBrainDiffOutputSchema = z
  .object({
    proposals: z.array(roleBrainDiffProposalSchema).max(100),
  })
  .strict()
  .superRefine((output, context) => {
    const targets = new Set<string>();
    const additions = new Set<string>();
    output.proposals.forEach((proposal, index) => {
      if (proposal.targetOrdinal !== null) {
        const target = `${proposal.section}:${proposal.targetOrdinal}`;
        if (targets.has(target)) {
          context.addIssue({
            code: "custom",
            message: "A current Brain item can be proposed only once.",
            path: ["proposals", index, "targetOrdinal"],
          });
        }
        targets.add(target);
      }
      if (
        proposal.operation === "add" &&
        proposal.proposedDisplayText !== null
      ) {
        const addition = `${proposal.section}:${proposal.proposedDisplayText
          .normalize("NFKC")
          .toLocaleLowerCase()}`;
        if (additions.has(addition)) {
          context.addIssue({
            code: "custom",
            message: "Equivalent additions must be proposed only once.",
            path: ["proposals", index, "proposedDisplayText"],
          });
        }
        additions.add(addition);
      }
    });
  });

export type RoleBrainDiffOperation = z.infer<
  typeof roleBrainDiffOperationSchema
>;
export type RoleBrainDiffOutput = z.infer<typeof roleBrainDiffOutputSchema>;

/** JSON Schema sent unchanged to the OpenAI Structured Outputs boundary. */
export const roleBrainDiffJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    proposals: {
      items: {
        additionalProperties: false,
        properties: {
          evidenceLineNumbers: {
            items: { maximum: 10_000, minimum: 1, type: "integer" },
            maxItems: 100,
            minItems: 1,
            type: "array",
            uniqueItems: true,
          },
          operation: {
            enum: ["add", "change", "remove"],
            type: "string",
          },
          proposedDisplayText: {
            anyOf: [
              { maxLength: 5_000, minLength: 1, type: "string" },
              { type: "null" },
            ],
          },
          section: { enum: roleBrainSectionNames, type: "string" },
          targetOrdinal: {
            anyOf: [
              { maximum: 50, minimum: 1, type: "integer" },
              { type: "null" },
            ],
          },
        },
        required: [
          "evidenceLineNumbers",
          "operation",
          "proposedDisplayText",
          "section",
          "targetOrdinal",
        ],
        type: "object",
      },
      maxItems: 100,
      type: "array",
    },
  },
  required: ["proposals"],
  type: "object",
} as const);
