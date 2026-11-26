import {
  autonomousSourcingLearningExamplesDefault,
  autonomousSourcingLearningLineMaxLength,
  autonomousSourcingLearningLinesDefault,
} from "@provena/domain";
import { z } from "zod";

/**
 * PRO-647. What the learning agent is allowed to return: the lines it would add
 * or rewrite, each with the decisions it cites, and the decisions it would keep
 * as examples for the judge. The agent sees short refs (`d12` for a decision,
 * `l3` for a current line) and never an id; code maps them back.
 *
 * The shape is strict, but a line that is weak is not an invalid answer: no
 * `minItems` sits on the citations, because code drops a line that cites fewer
 * than three decisions, or decisions that disagree, and keeps the rest of a paid
 * answer. Text that is not this shape is invalid and is never repaired.
 */
export const autonomousSourcingLearningAgentLimits = Object.freeze({
  decisionRefsPerLineMaximum: 20,
  examplesMaximum: autonomousSourcingLearningExamplesDefault,
  lineTextLength: autonomousSourcingLearningLineMaxLength,
  linesMaximum: autonomousSourcingLearningLinesDefault,
});

const limits = autonomousSourcingLearningAgentLimits;

/** `d1` to `d999`: the ref of a decision the agent was shown. */
export const autonomousSourcingLearningDecisionRefPattern = /^d[0-9]{1,3}$/u;
/** `l1` to `l99`: the ref of a current line the agent was shown. */
export const autonomousSourcingLearningLineRefPattern = /^l[0-9]{1,2}$/u;

const decisionRefSchema = z
  .string()
  .regex(autonomousSourcingLearningDecisionRefPattern);

export const autonomousSourcingLearningAgentOutputSchema = z
  .object({
    examples: z
      .array(z.object({ decisionRef: decisionRefSchema }).strict())
      .max(limits.examplesMaximum),
    lines: z
      .array(
        z
          .object({
            basedOnLineRef: z
              .string()
              .regex(autonomousSourcingLearningLineRefPattern)
              .nullable(),
            decisionRefs: z
              .array(decisionRefSchema)
              .max(limits.decisionRefsPerLineMaximum),
            text: z.string().min(1).max(limits.lineTextLength),
          })
          .strict(),
      )
      .max(limits.linesMaximum),
  })
  .strict();

export type AutonomousSourcingLearningAgentOutput = z.infer<
  typeof autonomousSourcingLearningAgentOutputSchema
>;

/**
 * JSON Schema persisted with prompt version 1 and sent unchanged to OpenAI in
 * strict mode: every key is required, nothing else is allowed, and a nullable
 * ref is `anyOf` a pattern string and null. The Zod boundary above stays
 * authoritative for what the provider returns.
 */
export const autonomousSourcingLearningAgentJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    examples: {
      items: {
        additionalProperties: false,
        properties: {
          decisionRef: {
            pattern: autonomousSourcingLearningDecisionRefPattern.source,
            type: "string",
          },
        },
        required: ["decisionRef"],
        type: "object",
      },
      maxItems: limits.examplesMaximum,
      type: "array",
    },
    lines: {
      items: {
        additionalProperties: false,
        properties: {
          basedOnLineRef: {
            anyOf: [
              {
                pattern: autonomousSourcingLearningLineRefPattern.source,
                type: "string",
              },
              { type: "null" },
            ],
          },
          decisionRefs: {
            items: {
              pattern: autonomousSourcingLearningDecisionRefPattern.source,
              type: "string",
            },
            maxItems: limits.decisionRefsPerLineMaximum,
            type: "array",
          },
          text: {
            maxLength: limits.lineTextLength,
            minLength: 1,
            type: "string",
          },
        },
        required: ["basedOnLineRef", "text", "decisionRefs"],
        type: "object",
      },
      maxItems: limits.linesMaximum,
      type: "array",
    },
  },
  required: ["lines", "examples"],
  type: "object",
} as const);
