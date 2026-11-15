import {
  sourcingBriefItemKeys,
  sourcingBriefItemStatuses,
  sourcingBriefSources,
  type SourcingBriefItemKey,
  type SourcingBriefItemStatus,
  type SourcingBriefSource,
} from "@provena/domain";
import { z } from "zod";

import { sourcingProviderCompanyIdSchema } from "./sourcing-checklist.ts";
import {
  maximumSourcingSearchCompanyIds,
  wireLiteralSchema,
} from "./sourcing-search-spec.ts";

/**
 * PRO-585. The stored search brief of a Role in an agent chat, as one strict
 * JSON document. Which items are required, and when the brief is ready, are the
 * domain's rules, not part of this shape.
 */

export const sourcingBriefSchemaVersion = 1 as const;
export const sourcingBriefMaximumBytes = 32_768;
export const sourcingBriefMaximumCountryCodes = 10;
export const sourcingBriefMaximumPlaces = 10;
export const sourcingBriefMaximumMustHaves = 10;
export const sourcingBriefMaximumTextLength = 300;
const maximumListEntries = 10;
const maximumLabelLength = 100;
const maximumCompensation = 100_000_000;

const controlCharacterPattern = /[\p{Cc}]/u;
const text = (maximum: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maximum)
    .refine((value) => !controlCharacterPattern.test(value), {
      message: "Text must not contain control characters.",
    });

/** Whether a named company must be the current employer or any past or present one. */
export const sourcingBriefQuantifiers = Object.freeze([
  "current",
  "any",
] as const);

/** Companies as the brief names them: the search provider's id and its name. */
export const sourcingBriefCompanySchema = z.strictObject({
  name: wireLiteralSchema,
  providerCompanyId: sourcingProviderCompanyIdSchema,
});
export type SourcingBriefCompany = z.infer<typeof sourcingBriefCompanySchema>;

export const sourcingBriefCompaniesAnswerSchema = z
  .strictObject({
    any: z.boolean(),
    companies: z
      .array(sourcingBriefCompanySchema)
      .max(maximumSourcingSearchCompanyIds),
    /** A kind of company ("seed-stage fintechs") the Member means rather than a list. */
    description: text(sourcingBriefMaximumTextLength).nullable(),
    quantifier: z.enum(sourcingBriefQuantifiers),
  })
  .superRefine((answer, context) => {
    if (answer.any) {
      if (answer.companies.length > 0 || answer.description !== null) {
        context.addIssue({
          code: "custom",
          message: '"any" takes no companies and no description.',
          path: ["any"],
        });
      }
      return;
    }
    if (answer.companies.length === 0 && answer.description === null) {
      context.addIssue({
        code: "custom",
        message: "Name a company or a kind of company, or answer any.",
        path: ["companies"],
      });
    }
    const ids = answer.companies.map((company) => company.providerCompanyId);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: "custom",
        message: "Company ids must be unique.",
        path: ["companies"],
      });
    }
  });
export type SourcingBriefCompaniesAnswer = z.infer<
  typeof sourcingBriefCompaniesAnswerSchema
>;

export const sourcingBriefWorkModes = Object.freeze([
  "onsite",
  "hybrid",
  "remote",
  "any",
] as const);

export const sourcingBriefLocationAnswerSchema = z
  .strictObject({
    any: z.boolean(),
    countryCodes: z
      .array(z.string().regex(/^[A-Z]{2}$/u))
      .max(sourcingBriefMaximumCountryCodes),
    places: z.array(text(maximumLabelLength)).max(sourcingBriefMaximumPlaces),
    relocationOk: z.boolean().nullable(),
    workMode: z.enum(sourcingBriefWorkModes),
  })
  .superRefine((answer, context) => {
    const named = answer.countryCodes.length + answer.places.length > 0;
    if (answer.any && named) {
      context.addIssue({
        code: "custom",
        message: '"any" takes no country and no place.',
        path: ["any"],
      });
    }
    if (!answer.any && !named) {
      context.addIssue({
        code: "custom",
        message: "Name a country or a place, or answer any.",
        path: ["countryCodes"],
      });
    }
  });
export type SourcingBriefLocationAnswer = z.infer<
  typeof sourcingBriefLocationAnswerSchema
>;

export const sourcingBriefSeniorityLevels = Object.freeze([
  "junior",
  "mid",
  "senior",
  "lead",
  "manager",
  "director",
  "executive",
] as const);

export const sourcingBriefSeniorityAnswerSchema = z
  .strictObject({
    any: z.boolean(),
    leadsTeam: z.boolean().nullable(),
    levels: z.array(z.enum(sourcingBriefSeniorityLevels)).max(7),
    maxYears: z.int().min(0).max(60).nullable(),
    minYears: z.int().min(0).max(60).nullable(),
  })
  .superRefine((answer, context) => {
    const stated =
      answer.levels.length > 0 ||
      answer.minYears !== null ||
      answer.maxYears !== null ||
      answer.leadsTeam !== null;
    if (answer.any === stated) {
      context.addIssue({
        code: "custom",
        message: answer.any
          ? '"any" takes no level, years or team lead.'
          : "State a level, years or team lead, or answer any.",
        path: ["any"],
      });
    }
    if (
      answer.minYears !== null &&
      answer.maxYears !== null &&
      answer.minYears > answer.maxYears
    ) {
      context.addIssue({
        code: "custom",
        message: '"minYears" must not exceed "maxYears".',
        path: ["minYears"],
      });
    }
  });
export type SourcingBriefSeniorityAnswer = z.infer<
  typeof sourcingBriefSeniorityAnswerSchema
>;

export const sourcingBriefDegreeLevels = Object.freeze([
  "bachelor",
  "master",
  "doctorate",
  "other",
] as const);

export const sourcingBriefEducationAnswerSchema = z.strictObject({
  degreeLevels: z.array(z.enum(sourcingBriefDegreeLevels)).max(4),
  fields: z.array(text(maximumLabelLength)).max(maximumListEntries),
  schools: z.array(text(maximumLabelLength)).max(maximumListEntries),
});
export type SourcingBriefEducationAnswer = z.infer<
  typeof sourcingBriefEducationAnswerSchema
>;

/** Why education is required: a Role Brain must-have, or the Member's own say-so. */
export const sourcingBriefEducationRequiredBecauseSchema = z.union([
  z.strictObject({
    kind: z.literal("role_brain"),
    ordinal: z.int().min(0),
    roleBrainVersionId: z.uuid(),
  }),
  z.strictObject({ kind: z.literal("member") }),
]);
export type SourcingBriefEducationRequiredBecause = z.infer<
  typeof sourcingBriefEducationRequiredBecauseSchema
>;

export const sourcingBriefCompensationAnswerSchema = z
  .strictObject({
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/u)
      .nullable(),
    max: z.int().min(0).max(maximumCompensation).nullable(),
    min: z.int().min(0).max(maximumCompensation).nullable(),
    note: text(sourcingBriefMaximumTextLength).nullable(),
  })
  .superRefine((answer, context) => {
    if (answer.min === null && answer.max === null && answer.note === null) {
      context.addIssue({
        code: "custom",
        message: "State a bound or a note.",
        path: ["min"],
      });
    }
    if (answer.min !== null && answer.max !== null && answer.min > answer.max) {
      context.addIssue({
        code: "custom",
        message: '"min" must not exceed "max".',
        path: ["min"],
      });
    }
    if (
      (answer.min !== null || answer.max !== null) &&
      answer.currency === null
    ) {
      context.addIssue({
        code: "custom",
        message: "A bound needs a currency.",
        path: ["currency"],
      });
    }
  });
export type SourcingBriefCompensationAnswer = z.infer<
  typeof sourcingBriefCompensationAnswerSchema
>;

export const sourcingBriefMustHavesAnswerSchema = z.strictObject({
  mustHaves: z
    .array(
      z.strictObject({
        origin: z.enum(sourcingBriefSources),
        text: text(sourcingBriefMaximumTextLength),
      }),
    )
    .min(1)
    .max(sourcingBriefMaximumMustHaves),
});
export type SourcingBriefMustHavesAnswer = z.infer<
  typeof sourcingBriefMustHavesAnswerSchema
>;

function itemShape<Answer extends z.ZodType>(
  answer: Answer,
): {
  answer: z.ZodNullable<Answer>;
  source: z.ZodNullable<z.ZodEnum<{ [K in SourcingBriefSource]: K }>>;
  status: z.ZodEnum<{ [K in SourcingBriefItemStatus]: K }>;
} {
  return {
    answer: answer.nullable(),
    source: z.enum(sourcingBriefSources).nullable(),
    status: z.enum(sourcingBriefItemStatuses),
  };
}

type ItemShape = Readonly<{
  answer?: unknown;
  source: unknown;
  status: "answered" | "open" | "skipped";
}>;

function refineItem(
  item: ItemShape,
  context: z.RefinementCtx,
  path: readonly string[],
): void {
  const open = item.status === "open";
  if (open !== (item.source === null)) {
    context.addIssue({
      code: "custom",
      message: "An item has a source exactly when it is not open.",
      path: [...path, "source"],
    });
  }
  if ((item.status === "answered") !== ((item.answer ?? null) !== null)) {
    context.addIssue({
      code: "custom",
      message: "An item has an answer exactly when it is answered.",
      path: [...path, "answer"],
    });
  }
}

function checkedItem<Answer extends z.ZodType>(answer: Answer) {
  return z.strictObject(itemShape(answer)).superRefine((item, context) => {
    refineItem(item, context, []);
  });
}

const educationItemSchema = z
  .strictObject({
    ...itemShape(sourcingBriefEducationAnswerSchema),
    requiredBecause: sourcingBriefEducationRequiredBecauseSchema.nullable(),
  })
  .superRefine((item, context) => {
    refineItem(item, context, []);
    const { answer } = item;
    if (
      item.requiredBecause !== null &&
      answer !== null &&
      answer.degreeLevels.length +
        answer.fields.length +
        answer.schools.length ===
        0
    ) {
      context.addIssue({
        code: "custom",
        message:
          "A required education answer states a degree, field or school.",
        path: ["answer"],
      });
    }
  });

export const sourcingBriefPendingQuestionSchema = z.strictObject({
  itemKey: z.enum(sourcingBriefItemKeys),
  toolCallId: z.uuid(),
  turnId: z.uuid(),
});
export type SourcingBriefPendingQuestion = z.infer<
  typeof sourcingBriefPendingQuestionSchema
>;

const encoder = new TextEncoder();

export const sourcingBriefV1Schema = z
  .strictObject({
    items: z.strictObject({
      compensation: checkedItem(sourcingBriefCompensationAnswerSchema),
      education: educationItemSchema,
      excluded_companies: checkedItem(sourcingBriefCompaniesAnswerSchema),
      location: checkedItem(sourcingBriefLocationAnswerSchema),
      must_haves: checkedItem(sourcingBriefMustHavesAnswerSchema),
      seniority: checkedItem(sourcingBriefSeniorityAnswerSchema),
      target_companies: checkedItem(sourcingBriefCompaniesAnswerSchema),
    }),
    pendingQuestion: sourcingBriefPendingQuestionSchema.nullable(),
    roleBrainVersionId: z.uuid().nullable(),
    schemaVersion: z.literal(sourcingBriefSchemaVersion),
  })
  .superRefine((brief, context) => {
    const target = brief.items.target_companies.answer?.companies ?? [];
    const excluded = new Set(
      (brief.items.excluded_companies.answer?.companies ?? []).map(
        (company) => company.providerCompanyId,
      ),
    );
    if (target.some((company) => excluded.has(company.providerCompanyId))) {
      context.addIssue({
        code: "custom",
        message: "A company cannot be both targeted and excluded.",
        path: ["items", "excluded_companies"],
      });
    }
    if (
      encoder.encode(JSON.stringify(brief)).length > sourcingBriefMaximumBytes
    ) {
      context.addIssue({
        code: "custom",
        message: "The brief is too large.",
        path: [],
      });
    }
  });
export type SourcingBriefV1 = z.infer<typeof sourcingBriefV1Schema>;

/** A brief with every item open, for a Role that has none yet. */
export function emptySourcingBrief(
  roleBrainVersionId: string | null,
): SourcingBriefV1 {
  const open = { answer: null, source: null, status: "open" } as const;
  return {
    items: {
      compensation: open,
      education: { ...open, requiredBecause: null },
      excluded_companies: open,
      location: open,
      must_haves: open,
      seniority: open,
      target_companies: open,
    },
    pendingQuestion: null,
    roleBrainVersionId,
    schemaVersion: sourcingBriefSchemaVersion,
  };
}

const briefItemSchemas = sourcingBriefV1Schema.shape.items.shape;

function changedItem<Key extends SourcingBriefItemKey>(key: Key) {
  return z.strictObject({
    after: briefItemSchemas[key],
    before: briefItemSchemas[key],
    /** Only a seniority change that moved one way has a direction. */
    direction: z.enum(["higher", "lower"]).nullable(),
    item: z.literal(key),
  });
}

/**
 * PRO-588. What a save of the brief changed in an answer the Member had already
 * given: the item as it stood and as it stands now. Absent while the brief is
 * still being answered, so a first answer never draws a change.
 */
export const sourcingBriefChangeSchema = z
  .strictObject({
    fromVersion: z.int().min(1),
    items: z
      .array(
        z.discriminatedUnion("item", [
          changedItem("target_companies"),
          changedItem("excluded_companies"),
          changedItem("location"),
          changedItem("seniority"),
          changedItem("education"),
          changedItem("compensation"),
          changedItem("must_haves"),
        ]),
      )
      .min(1)
      .max(sourcingBriefItemKeys.length),
    toVersion: z.int().min(2),
  })
  .refine((change) => change.toVersion > change.fromVersion, {
    message: "A change moves the brief to a newer version.",
    path: ["toVersion"],
  });
export type SourcingBriefChange = z.infer<typeof sourcingBriefChangeSchema>;
