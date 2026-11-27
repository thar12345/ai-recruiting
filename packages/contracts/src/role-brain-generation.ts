import {
  roleBrainSeniorityLevelRank,
  roleBrainSeniorityLevels,
  roleBrainSeniorityYearsMaximum,
} from "@provena/domain";
import { z } from "zod";

export const roleBrainSectionNames = [
  "must_have",
  "nice_to_have",
  "anti_pattern",
  "target_company",
  "target_background",
  "salary_band",
  "location_rule",
  "seniority",
  "selling_point",
] as const;

export const roleBrainCoverageSchema = z.enum(["covered", "not_covered"]);

const roleBrainSeniorityYearsSchema = z
  .number()
  .int()
  .min(0)
  .max(roleBrainSeniorityYearsMaximum);

/**
 * The seniority band a Member sets on a Role Brain version. All four fields
 * are required; a Role Brain version either has the whole band or none.
 */
export const roleBrainSeniorityBandSchema = z
  .object({
    levelMax: z.enum(roleBrainSeniorityLevels),
    levelMin: z.enum(roleBrainSeniorityLevels),
    yearsMax: roleBrainSeniorityYearsSchema,
    yearsMin: roleBrainSeniorityYearsSchema,
  })
  .strict()
  .superRefine((band, context) => {
    if (
      roleBrainSeniorityLevelRank(band.levelMin) >
      roleBrainSeniorityLevelRank(band.levelMax)
    ) {
      context.addIssue({
        code: "custom",
        message: "The minimum level cannot be above the maximum level.",
        path: ["levelMin"],
      });
    }
    if (band.yearsMin > band.yearsMax) {
      context.addIssue({
        code: "custom",
        message: "The minimum years cannot be above the maximum years.",
        path: ["yearsMin"],
      });
    }
  });

const roleBrainGenerationItemSchema = z
  .object({
    displayText: z.string().trim().min(1).max(5_000),
    evidenceLineNumbers: z
      .array(z.number().int().min(1).max(10_000))
      .min(1)
      .max(100)
      .refine((lines) => new Set(lines).size === lines.length, {
        message: "Evidence line numbers must be unique.",
      }),
  })
  .strict();

const roleBrainGenerationSectionSchema = z
  .object({
    coverage: roleBrainCoverageSchema,
    items: z.array(roleBrainGenerationItemSchema).max(50),
  })
  .strict()
  .superRefine((section, context) => {
    if (section.coverage === "not_covered" && section.items.length !== 0) {
      context.addIssue({
        code: "custom",
        message: "An uncovered section cannot contain items.",
        path: ["items"],
      });
    }
    if (section.coverage === "covered" && section.items.length === 0) {
      context.addIssue({
        code: "custom",
        message: "A covered section must contain an item.",
        path: ["items"],
      });
    }

    const normalized = new Set<string>();
    section.items.forEach((item, index) => {
      const key = item.displayText.normalize("NFKC").trim().toLocaleLowerCase();
      if (normalized.has(key)) {
        context.addIssue({
          code: "custom",
          message: "Section items must be distinct.",
          path: ["items", index, "displayText"],
        });
      }
      normalized.add(key);
    });
  });

export const roleBrainGenerationOutputSchema = z
  .object(
    Object.fromEntries(
      roleBrainSectionNames.map((section) => [
        section,
        roleBrainGenerationSectionSchema,
      ]),
    ) as Record<
      (typeof roleBrainSectionNames)[number],
      typeof roleBrainGenerationSectionSchema
    >,
  )
  .strict();

export type RoleBrainSectionName = (typeof roleBrainSectionNames)[number];
export type RoleBrainCoverage = z.infer<typeof roleBrainCoverageSchema>;
export type RoleBrainSeniorityBandInput = z.infer<
  typeof roleBrainSeniorityBandSchema
>;
export type RoleBrainGenerationOutput = z.infer<
  typeof roleBrainGenerationOutputSchema
>;

/**
 * JSON Schema persisted with prompt version 1. Provider adapters may project
 * unsupported keywords without changing this immutable prompt-version input.
 * The runtime Zod boundary above remains authoritative for provider responses.
 */
export const roleBrainGenerationJsonSchema = Object.freeze({
  additionalProperties: false,
  $defs: {
    section: {
      additionalProperties: false,
      properties: {
        coverage: { enum: ["covered", "not_covered"], type: "string" },
        items: {
          items: {
            additionalProperties: false,
            properties: {
              displayText: { maxLength: 5_000, minLength: 1, type: "string" },
              evidenceLineNumbers: {
                items: { maximum: 10_000, minimum: 1, type: "integer" },
                maxItems: 100,
                minItems: 1,
                type: "array",
                uniqueItems: true,
              },
            },
            required: ["displayText", "evidenceLineNumbers"],
            type: "object",
          },
          maxItems: 50,
          type: "array",
        },
      },
      required: ["coverage", "items"],
      type: "object",
    },
  },
  properties: Object.fromEntries(
    roleBrainSectionNames.map((section) => [
      section,
      { $ref: "#/$defs/section" },
    ]),
  ),
  required: roleBrainSectionNames,
  type: "object",
} as const);
