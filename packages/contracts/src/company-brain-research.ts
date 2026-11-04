import { z } from "zod";

const legacySectionNames = [
  "what_they_do",
  "stage_and_funding",
  "competitors",
  "talent_sources",
  "selling_points",
] as const;

export const companyBrainResearchSectionNames = [
  "what_they_do",
  "customers_and_business_model",
  "competitors",
  "technology_and_engineering",
  "stage_and_funding",
  "growth_and_momentum",
  "founders_and_team",
  "selling_points",
  "talent_sources",
] as const;

export const companyBrainResearchCoverageSchema = z.enum([
  "supported",
  "unknown",
]);

const sourceUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2_048)
  .refine((value) => !/[\u0000-\u0020\u007f]/u.test(value), {
    message: "Source URLs cannot contain control characters or whitespace.",
  });

const companyBrainResearchItemSchema = z
  .object({
    source_urls: z
      .array(sourceUrlSchema)
      .min(1)
      .max(5)
      .refine((urls) => new Set(urls).size === urls.length, {
        message: "Source URLs must be unique.",
      }),
    text: z
      .string()
      .trim()
      .min(1)
      .refine((value) => [...value].length <= 1_500, {
        message: "Company Brain item text is too long.",
      }),
  })
  .strict();

function sectionSchema(maxItems: number) {
  return z
    .object({
      coverage: companyBrainResearchCoverageSchema,
      items: z.array(companyBrainResearchItemSchema).max(maxItems),
    })
    .strict()
    .superRefine((section, context) => {
      if (section.coverage === "unknown" && section.items.length !== 0) {
        context.addIssue({
          code: "custom",
          message: "An unknown section cannot contain items.",
          path: ["items"],
        });
      }
      if (section.coverage === "supported" && section.items.length === 0) {
        context.addIssue({
          code: "custom",
          message: "A supported section must contain an item.",
          path: ["items"],
        });
      }

      const normalized = new Set<string>();
      section.items.forEach((item, index) => {
        const key = item.text.normalize("NFKC").trim().toLocaleLowerCase();
        if (normalized.has(key)) {
          context.addIssue({
            code: "custom",
            message: "Section items must be distinct.",
            path: ["items", index, "text"],
          });
        }
        normalized.add(key);
      });
    });
}

const singletonSectionSchema = sectionSchema(1);
const listSectionSchema = sectionSchema(10);

export const legacyCompanyBrainResearchOutputSchema = z
  .object({
    competitors: listSectionSchema,
    selling_points: listSectionSchema,
    stage_and_funding: singletonSectionSchema,
    talent_sources: listSectionSchema,
    what_they_do: singletonSectionSchema,
  })
  .strict();

export const companyBrainResearchOutputSchema = z
  .object({
    what_they_do: listSectionSchema,
    customers_and_business_model: listSectionSchema,
    competitors: listSectionSchema,
    technology_and_engineering: listSectionSchema,
    stage_and_funding: listSectionSchema,
    growth_and_momentum: listSectionSchema,
    founders_and_team: listSectionSchema,
    selling_points: listSectionSchema,
    talent_sources: listSectionSchema,
  })
  .strict();

export type CompanyBrainResearchCoverage = z.infer<
  typeof companyBrainResearchCoverageSchema
>;
export type CompanyBrainResearchOutput = z.infer<
  typeof companyBrainResearchOutputSchema
>;
export type CompanyBrainResearchSectionName =
  (typeof companyBrainResearchSectionNames)[number];

const itemJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    source_urls: {
      items: { maxLength: 2_048, minLength: 1, type: "string" },
      maxItems: 5,
      minItems: 1,
      type: "array",
      uniqueItems: true,
    },
    text: { maxLength: 1_500, minLength: 1, type: "string" },
  },
  required: ["text", "source_urls"],
  type: "object",
} as const);

/** Immutable schema stored with the prompt and used to validate provider output. */
export const legacyCompanyBrainResearchJsonSchema = Object.freeze({
  $defs: {
    item: itemJsonSchema,
    list_section: {
      additionalProperties: false,
      properties: {
        coverage: { enum: ["supported", "unknown"], type: "string" },
        items: {
          items: { $ref: "#/$defs/item" },
          maxItems: 10,
          type: "array",
        },
      },
      required: ["coverage", "items"],
      type: "object",
    },
    singleton_section: {
      additionalProperties: false,
      properties: {
        coverage: { enum: ["supported", "unknown"], type: "string" },
        items: {
          items: { $ref: "#/$defs/item" },
          maxItems: 1,
          type: "array",
        },
      },
      required: ["coverage", "items"],
      type: "object",
    },
  },
  additionalProperties: false,
  properties: {
    competitors: { $ref: "#/$defs/list_section" },
    selling_points: { $ref: "#/$defs/list_section" },
    stage_and_funding: { $ref: "#/$defs/singleton_section" },
    talent_sources: { $ref: "#/$defs/list_section" },
    what_they_do: { $ref: "#/$defs/singleton_section" },
  },
  required: legacySectionNames,
  type: "object",
} as const);

export const companyBrainResearchJsonSchema = Object.freeze({
  $defs: legacyCompanyBrainResearchJsonSchema.$defs,
  additionalProperties: false,
  properties: Object.freeze(
    Object.fromEntries(
      companyBrainResearchSectionNames.map((section) => [
        section,
        { $ref: "#/$defs/list_section" },
      ]),
    ),
  ),
  required: companyBrainResearchSectionNames,
  type: "object",
} as const);
