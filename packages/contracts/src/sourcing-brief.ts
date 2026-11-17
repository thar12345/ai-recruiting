import {
  companyBrainSections,
  roleBrainSections,
  sourcingBriefItemKeys,
  sourcingBriefMaximumAskedQuestions,
  sourcingBriefItemStatuses,
  sourcingBriefSkipReasons,
  sourcingBriefSources,
  sourcingBriefV1ItemKeys,
  type SourcingBriefItemKey,
  type SourcingBriefItemStatus,
  type SourcingBriefSkipReason,
  type SourcingBriefSource,
} from "@provena/domain";
import { z } from "zod";

import {
  sourcingChecklistFundingStages,
  sourcingProviderCompanyIdSchema,
} from "./sourcing-checklist.ts";
import {
  maximumSourcingSearchCompanyIds,
  wireLiteralSchema,
} from "./sourcing-search-spec.ts";

/**
 * PRO-585. The stored search brief of a Role in an agent chat, as one strict
 * JSON document. Which items are required, and when the brief is ready, are the
 * domain's rules, not part of this shape.
 *
 * PRO-603. Version 2 adds skip reasons, Role Brain citations, a `company_type`
 * item and a pending question that is a card of up to three questions with
 * recommended answers. Every write stores version 2; a stored version 1 brief
 * is upgraded when it is read, with the same answers.
 */

export const sourcingBriefSchemaVersion = 2 as const;
export const sourcingBriefV1SchemaVersion = 1 as const;
export const sourcingBriefMaximumQuestions = 3;
export const sourcingBriefMaximumOptions = 6;
/** The model writes a card question of about 140 to 230 characters, its reason included. */
export const sourcingBriefMaximumQuestionTextLength = 300;
export const sourcingBriefMaximumOptionLabelLength = 100;
export const sourcingBriefMaximumCitations = 10;
export { sourcingBriefMaximumAskedQuestions };
export const sourcingBriefMaximumBytes = 32_768;
export const sourcingBriefMaximumCountryCodes = 10;
export const sourcingBriefMaximumPlaces = 10;
export const sourcingBriefMaximumMustHaves = 10;
export const sourcingBriefMaximumTextLength = 300;
const maximumListEntries = 10;
const maximumLabelLength = 100;
const maximumCompensation = 100_000_000;
const maximumTotalRaisedUsd = 1_000_000_000_000;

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

/**
 * The kind of company the Member wants candidates from, as filters rather than
 * names: industries, funding stages, how much was raised, how fast it grows.
 */
export const sourcingBriefCompanyTypeAnswerSchema = z
  .strictObject({
    any: z.boolean(),
    description: text(sourcingBriefMaximumTextLength).nullable(),
    fundingStages: z
      .array(z.enum(sourcingChecklistFundingStages))
      .max(sourcingChecklistFundingStages.length)
      .refine((stages) => new Set(stages).size === stages.length, {
        message: "Funding stages must be unique.",
      }),
    highGrowth: z.boolean().nullable(),
    industries: z.array(text(maximumLabelLength)).max(maximumListEntries),
    minTotalRaisedUsd: z.int().min(0).max(maximumTotalRaisedUsd).nullable(),
  })
  .superRefine((answer, context) => {
    const stated =
      answer.description !== null ||
      answer.fundingStages.length > 0 ||
      answer.highGrowth !== null ||
      answer.industries.length > 0 ||
      answer.minTotalRaisedUsd !== null;
    if (answer.any === stated) {
      context.addIssue({
        code: "custom",
        message: answer.any
          ? '"any" takes no description, industry, funding stage, amount or growth.'
          : "State a kind of company, or answer any.",
        path: ["any"],
      });
    }
  });
export type SourcingBriefCompanyTypeAnswer = z.infer<
  typeof sourcingBriefCompanyTypeAnswerSchema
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

/**
 * A line of a Role Brain version that a stored answer or recommendation rests
 * on. Ordinals are unique only within a section of a version, so the section
 * is part of the line's identity.
 */
export const sourcingBriefRoleBrainCitationSchema = z.strictObject({
  ordinal: z.int().min(0),
  roleBrainVersionId: z.uuid(),
  section: z.enum(roleBrainSections),
});
export type SourcingBriefRoleBrainCitation = z.infer<
  typeof sourcingBriefRoleBrainCitationSchema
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

function itemShapeV2<Answer extends z.ZodType>(answer: Answer) {
  return {
    ...itemShape(answer),
    citations: z
      .array(sourcingBriefRoleBrainCitationSchema)
      .max(sourcingBriefMaximumCitations),
    skipReason: z.enum(sourcingBriefSkipReasons).nullable(),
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

type ItemShapeV2 = ItemShape &
  Readonly<{
    citations: readonly SourcingBriefRoleBrainCitation[];
    skipReason: unknown;
  }>;

function refineItemV2(
  item: ItemShapeV2,
  context: z.RefinementCtx,
  restsOnRoleBrain: boolean,
): void {
  refineItem(item, context, []);
  if ((item.status === "skipped") !== (item.skipReason !== null)) {
    context.addIssue({
      code: "custom",
      message: "An item has a skip reason exactly when it is skipped.",
      path: ["skipReason"],
    });
  }
  if (item.citations.length > 0 && !restsOnRoleBrain) {
    context.addIssue({
      code: "custom",
      message:
        "Only an answered item that came from the Role Brain carries a citation.",
      path: ["citations"],
    });
  }
  const cited = item.citations.map(
    (citation) =>
      `${citation.roleBrainVersionId}:${citation.section}:${String(citation.ordinal)}`,
  );
  if (new Set(cited).size !== cited.length) {
    context.addIssue({
      code: "custom",
      message: "A Role Brain line is cited once.",
      path: ["citations"],
    });
  }
}

function checkedItem<Answer extends z.ZodType>(answer: Answer) {
  return z.strictObject(itemShape(answer)).superRefine((item, context) => {
    refineItem(item, context, []);
  });
}

function checkedItemV2<Answer extends z.ZodType>(answer: Answer) {
  return z.strictObject(itemShapeV2(answer)).superRefine((item, context) => {
    refineItemV2(
      item,
      context,
      item.status === "answered" && item.source === "role_brain",
    );
  });
}

function refineEducation(
  item: Readonly<{
    answer: SourcingBriefEducationAnswer | null;
    requiredBecause: unknown;
  }>,
  context: z.RefinementCtx,
): void {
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
      message: "A required education answer states a degree, field or school.",
      path: ["answer"],
    });
  }
}

const educationItemV1Schema = z
  .strictObject({
    ...itemShape(sourcingBriefEducationAnswerSchema),
    requiredBecause: sourcingBriefEducationRequiredBecauseSchema.nullable(),
  })
  .superRefine((item, context) => {
    refineItem(item, context, []);
    refineEducation(item, context);
  });

const educationItemSchema = z
  .strictObject({
    ...itemShapeV2(sourcingBriefEducationAnswerSchema),
    requiredBecause: sourcingBriefEducationRequiredBecauseSchema.nullable(),
  })
  .superRefine((item, context) => {
    refineItemV2(
      item,
      context,
      item.status === "answered" && item.source === "role_brain",
    );
    refineEducation(item, context);
  });

const mustHavesItemSchema = z
  .strictObject(itemShapeV2(sourcingBriefMustHavesAnswerSchema))
  .superRefine((item, context) => {
    refineItemV2(
      item,
      context,
      item.status === "answered" &&
        (item.source === "role_brain" ||
          (item.answer?.mustHaves.some(
            (mustHave) => mustHave.origin === "role_brain",
          ) ??
            false)),
    );
  });

/** The pending question of a brief stored as schemaVersion 1. */
const sourcingBriefV1PendingQuestionSchema = z.strictObject({
  itemKey: z.enum(sourcingBriefV1ItemKeys),
  toolCallId: z.uuid(),
  turnId: z.uuid(),
});

/** Where a recommended answer came from, so the card can say so. */
export const sourcingBriefRecommendedFromSchema = z.discriminatedUnion(
  "source",
  [
    z
      .strictObject({
        citation: sourcingBriefRoleBrainCitationSchema,
        section: z.enum(roleBrainSections),
        source: z.literal("role_brain"),
      })
      .refine((from) => from.citation.section === from.section, {
        message: "The citation is a line of the section the answer is from.",
        path: ["citation", "section"],
      }),
    z.strictObject({
      section: z.enum(companyBrainSections),
      source: z.literal("company_brain"),
    }),
    z.strictObject({ source: z.literal("job_description") }),
    z.strictObject({ source: z.literal("agent") }),
  ],
);
export type SourcingBriefRecommendedFrom = z.infer<
  typeof sourcingBriefRecommendedFromSchema
>;

type CompanyQuestionItemKey = "excluded_companies" | "target_companies";

function allDistinct(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

/**
 * The questions of a card, one schema per item. `extra` adds fields the tool
 * result carries beside the brief's own (`required`). A `companies` question
 * offers 1 to 6 grounded companies and recommends at least one; the Member may
 * keep several. A `choice` question offers 1 to 6 answers and recommends
 * exactly one.
 */
function questionSchemaWith<Extra extends z.ZodRawShape>(extra: Extra) {
  const common = {
    recommendedFrom: sourcingBriefRecommendedFromSchema,
    text: text(sourcingBriefMaximumQuestionTextLength),
    ...extra,
  };
  const companies = <Key extends CompanyQuestionItemKey>(itemKey: Key) =>
    z.strictObject({
      ...common,
      itemKey: z.literal(itemKey),
      kind: z.literal("companies"),
      options: z
        .array(
          z.strictObject({
            label: text(sourcingBriefMaximumOptionLabelLength),
            providerCompanyId: sourcingProviderCompanyIdSchema,
            recommended: z.boolean(),
          }),
        )
        .min(1)
        .max(sourcingBriefMaximumOptions)
        .superRefine((options, context) => {
          if (!allDistinct(options.map((o) => o.providerCompanyId))) {
            context.addIssue({
              code: "custom",
              message: "Company ids must be unique.",
            });
          }
          if (!options.some((option) => option.recommended)) {
            context.addIssue({
              code: "custom",
              message: "Recommend at least one company.",
            });
          }
        }),
      quantifier: z.enum(sourcingBriefQuantifiers),
    });
  const choice = <Key extends SourcingBriefItemKey, Answer extends z.ZodType>(
    itemKey: Key,
    answer: Answer,
  ) =>
    z.strictObject({
      ...common,
      itemKey: z.literal(itemKey),
      kind: z.literal("choice"),
      options: z
        .array(
          z.strictObject({
            answer,
            label: text(sourcingBriefMaximumOptionLabelLength),
            recommended: z.boolean(),
          }),
        )
        .min(1)
        .max(sourcingBriefMaximumOptions)
        .superRefine((options, context) => {
          if (!allDistinct(options.map((option) => option.label))) {
            context.addIssue({
              code: "custom",
              message: "Option labels must be unique.",
            });
          }
          if (options.filter((option) => option.recommended).length !== 1) {
            context.addIssue({
              code: "custom",
              message: "Recommend exactly one option.",
            });
          }
        }),
    });
  return z.discriminatedUnion("itemKey", [
    companies("target_companies"),
    choice("company_type", sourcingBriefCompanyTypeAnswerSchema),
    companies("excluded_companies"),
    choice("location", sourcingBriefLocationAnswerSchema),
    choice("seniority", sourcingBriefSeniorityAnswerSchema),
    choice("education", sourcingBriefEducationAnswerSchema),
    choice("compensation", sourcingBriefCompensationAnswerSchema),
    choice("must_haves", sourcingBriefMustHavesAnswerSchema),
  ]);
}

function cardSchemaWith<Question extends z.ZodType<{ itemKey: string }>>(
  question: Question,
) {
  return z
    .array(question)
    .min(1)
    .max(sourcingBriefMaximumQuestions)
    .refine((questions) => allDistinct(questions.map((q) => q.itemKey)), {
      message: "A card asks about an item once.",
    });
}

/** One question of a card, as the brief stores it while the card is pending. */
export const sourcingBriefQuestionSchema = questionSchemaWith({});
export type SourcingBriefQuestion = z.infer<typeof sourcingBriefQuestionSchema>;

/** The question a `sourcing_question` result carries: the stored one plus whether the item is required. */
export const sourcingBriefResultQuestionSchema = questionSchemaWith({
  required: z.boolean(),
});
export type SourcingBriefResultQuestion = z.infer<
  typeof sourcingBriefResultQuestionSchema
>;

/** A card of one to three questions, each about a different item. */
export const sourcingQuestionCardSchema = cardSchemaWith(
  sourcingBriefQuestionSchema,
);
export const sourcingQuestionResultCardSchema = cardSchemaWith(
  sourcingBriefResultQuestionSchema,
);

/**
 * What the brief waits on: one item the agent asked about, or a card of
 * questions. The `item` form is what version 1 stored and what the ask tool
 * still writes.
 */
export const sourcingBriefPendingQuestionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    itemKey: z.enum(sourcingBriefV1ItemKeys),
    kind: z.literal("item"),
    toolCallId: z.uuid(),
    turnId: z.uuid(),
  }),
  z.strictObject({
    kind: z.literal("card"),
    questions: sourcingQuestionCardSchema,
    toolCallId: z.uuid(),
    turnId: z.uuid(),
  }),
]);
export type SourcingBriefPendingQuestion = z.infer<
  typeof sourcingBriefPendingQuestionSchema
>;

/** The items a pending question waits on, in the order it asks them. */
export function sourcingBriefPendingItemKeys(
  pending: SourcingBriefPendingQuestion | null,
): readonly SourcingBriefItemKey[] {
  if (pending === null) return [];
  return pending.kind === "item"
    ? [pending.itemKey]
    : pending.questions.map((question) => question.itemKey);
}

const encoder = new TextEncoder();

function refineCompanies(
  brief: Readonly<{
    items: Readonly<{
      excluded_companies: Readonly<{
        answer: SourcingBriefCompaniesAnswer | null;
      }>;
      target_companies: Readonly<{
        answer: SourcingBriefCompaniesAnswer | null;
      }>;
    }>;
  }>,
  context: z.RefinementCtx,
): void {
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
}

function refineSize(brief: unknown, context: z.RefinementCtx): void {
  if (
    encoder.encode(JSON.stringify(brief)).length > sourcingBriefMaximumBytes
  ) {
    context.addIssue({
      code: "custom",
      message: "The brief is too large.",
      path: [],
    });
  }
}

/** The brief as version 1 stored it. Read only: nothing writes this shape any more. */
export const sourcingBriefV1Schema = z
  .strictObject({
    items: z.strictObject({
      compensation: checkedItem(sourcingBriefCompensationAnswerSchema),
      education: educationItemV1Schema,
      excluded_companies: checkedItem(sourcingBriefCompaniesAnswerSchema),
      location: checkedItem(sourcingBriefLocationAnswerSchema),
      must_haves: checkedItem(sourcingBriefMustHavesAnswerSchema),
      seniority: checkedItem(sourcingBriefSeniorityAnswerSchema),
      target_companies: checkedItem(sourcingBriefCompaniesAnswerSchema),
    }),
    pendingQuestion: sourcingBriefV1PendingQuestionSchema.nullable(),
    roleBrainVersionId: z.uuid().nullable(),
    schemaVersion: z.literal(sourcingBriefV1SchemaVersion),
  })
  .superRefine((brief, context) => {
    refineCompanies(brief, context);
    refineSize(brief, context);
  });
export type SourcingBriefV1 = z.infer<typeof sourcingBriefV1Schema>;

/**
 * The brief's shape and cross-item rules, without the size limit. A version 1
 * brief upgraded on read is checked against this: it was within the limit when
 * it was stored, and the upgrade only adds fields.
 */
export const sourcingBriefV2ShapeSchema = z
  .strictObject({
    /** How many question cards the agent has asked; the ask tool caps it. */
    askedQuestionCount: z
      .int()
      .min(0)
      .max(sourcingBriefMaximumAskedQuestions)
      .default(0),
    items: z.strictObject({
      company_type: checkedItemV2(sourcingBriefCompanyTypeAnswerSchema),
      compensation: checkedItemV2(sourcingBriefCompensationAnswerSchema),
      education: educationItemSchema,
      excluded_companies: checkedItemV2(sourcingBriefCompaniesAnswerSchema),
      location: checkedItemV2(sourcingBriefLocationAnswerSchema),
      must_haves: mustHavesItemSchema,
      seniority: checkedItemV2(sourcingBriefSeniorityAnswerSchema),
      target_companies: checkedItemV2(sourcingBriefCompaniesAnswerSchema),
    }),
    pendingQuestion: sourcingBriefPendingQuestionSchema.nullable(),
    roleBrainVersionId: z.uuid().nullable(),
    schemaVersion: z.literal(sourcingBriefSchemaVersion),
  })
  .superRefine((brief, context) => {
    refineCompanies(brief, context);
    const citations = [
      ...Object.values(brief.items).flatMap((item) => item.citations),
      ...(brief.pendingQuestion?.kind === "card"
        ? brief.pendingQuestion.questions.flatMap((question) =>
            question.recommendedFrom.source === "role_brain"
              ? [question.recommendedFrom.citation]
              : [],
          )
        : []),
    ];
    if (
      citations.some(
        (citation) => citation.roleBrainVersionId !== brief.roleBrainVersionId,
      )
    ) {
      context.addIssue({
        code: "custom",
        message: "A citation names the Role Brain version the brief is for.",
        path: ["roleBrainVersionId"],
      });
    }
  });
export type SourcingBriefV2Shape = z.infer<typeof sourcingBriefV2ShapeSchema>;

/** The brief every write stores: version 2, within the size limit. */
export const sourcingBriefV2Schema = sourcingBriefV2ShapeSchema.superRefine(
  (brief, context) => {
    refineSize(brief, context);
  },
);
export type SourcingBriefV2 = z.infer<typeof sourcingBriefV2Schema>;
export type SourcingBrief = SourcingBriefV2;

const skipReasonOf = (
  status: SourcingBriefItemStatus,
): "no_preference" | null => (status === "skipped" ? "no_preference" : null);

function upgradeV1Item<
  Item extends Readonly<{ status: SourcingBriefItemStatus }>,
>(
  item: Item,
): Item & {
  citations: SourcingBriefRoleBrainCitation[];
  skipReason: SourcingBriefSkipReason | null;
} {
  return { ...item, citations: [], skipReason: skipReasonOf(item.status) };
}

/**
 * Reads a version 1 brief as version 2 with the same answers. A skip had no
 * reason then, so it becomes "no_preference"; nothing was cited, and the
 * `company_type` item has not been asked. A pending question keeps its item.
 */
export function upgradeSourcingBriefV1(
  brief: SourcingBriefV1,
): SourcingBriefV2 {
  const { items } = brief;
  return {
    askedQuestionCount: 0,
    items: {
      company_type: {
        answer: null,
        citations: [],
        skipReason: null,
        source: null,
        status: "open",
      },
      compensation: upgradeV1Item(items.compensation),
      education: upgradeV1Item(items.education),
      excluded_companies: upgradeV1Item(items.excluded_companies),
      location: upgradeV1Item(items.location),
      must_haves: upgradeV1Item(items.must_haves),
      seniority: upgradeV1Item(items.seniority),
      target_companies: upgradeV1Item(items.target_companies),
    },
    pendingQuestion:
      brief.pendingQuestion === null
        ? null
        : { ...brief.pendingQuestion, kind: "item" },
    roleBrainVersionId: brief.roleBrainVersionId,
    schemaVersion: sourcingBriefSchemaVersion,
  };
}

/**
 * A stored brief of either version, as version 2. Every reader of a stored
 * brief uses this; only writers use `sourcingBriefV2Schema`.
 */
export const sourcingBriefStoredSchema = z.union([
  sourcingBriefV2Schema,
  sourcingBriefV1Schema.transform((brief, context) => {
    const upgraded = sourcingBriefV2ShapeSchema.safeParse(
      upgradeSourcingBriefV1(brief),
    );
    if (upgraded.success) return upgraded.data;
    for (const issue of upgraded.error.issues) {
      context.addIssue({
        code: "custom",
        message: issue.message,
        path: issue.path,
      });
    }
    return z.NEVER;
  }),
]);

export function parseStoredSourcingBrief(
  json: unknown,
): z.ZodSafeParseResult<SourcingBriefV2> {
  return sourcingBriefStoredSchema.safeParse(json);
}

/** A brief with every item open, for a Role that has none yet. */
export function emptySourcingBrief(
  roleBrainVersionId: string | null,
): SourcingBriefV2 {
  const open = () =>
    ({
      answer: null,
      citations: [] as SourcingBriefRoleBrainCitation[],
      skipReason: null,
      source: null,
      status: "open",
    }) as const;
  return {
    askedQuestionCount: 0,
    items: {
      company_type: open(),
      compensation: open(),
      education: { ...open(), requiredBecause: null },
      excluded_companies: open(),
      location: open(),
      must_haves: open(),
      seniority: open(),
      target_companies: open(),
    },
    pendingQuestion: null,
    roleBrainVersionId,
    schemaVersion: sourcingBriefSchemaVersion,
  };
}

const currentItems = sourcingBriefV2ShapeSchema.shape.items.shape;
const legacyItems = sourcingBriefV1Schema.shape.items.shape;

/** The item sides of a stored change: version 2, or version 1 read as version 2. */
const changedItemSides = {
  company_type: currentItems.company_type,
  compensation: z.union([
    currentItems.compensation,
    legacyItems.compensation
      .transform(upgradeV1Item)
      .pipe(currentItems.compensation),
  ]),
  education: z.union([
    currentItems.education,
    legacyItems.education.transform(upgradeV1Item).pipe(currentItems.education),
  ]),
  excluded_companies: z.union([
    currentItems.excluded_companies,
    legacyItems.excluded_companies
      .transform(upgradeV1Item)
      .pipe(currentItems.excluded_companies),
  ]),
  location: z.union([
    currentItems.location,
    legacyItems.location.transform(upgradeV1Item).pipe(currentItems.location),
  ]),
  must_haves: z.union([
    currentItems.must_haves,
    legacyItems.must_haves
      .transform(upgradeV1Item)
      .pipe(currentItems.must_haves),
  ]),
  seniority: z.union([
    currentItems.seniority,
    legacyItems.seniority.transform(upgradeV1Item).pipe(currentItems.seniority),
  ]),
  target_companies: z.union([
    currentItems.target_companies,
    legacyItems.target_companies
      .transform(upgradeV1Item)
      .pipe(currentItems.target_companies),
  ]),
} as const;

function changedItem<Key extends SourcingBriefItemKey>(key: Key) {
  return z.strictObject({
    after: changedItemSides[key],
    before: changedItemSides[key],
    /** Only a seniority change that moved one way has a direction. */
    direction: z.enum(["higher", "lower"]).nullable(),
    item: z.literal(key),
  });
}

/**
 * PRO-588. What a save of the brief changed in an answer the Member had already
 * given: the item as it stood and as it stands now. Absent while the brief is
 * still being answered, so a first answer never draws a change. A change stored
 * with version 1 items still parses, its items read as version 2.
 */
export const sourcingBriefChangeSchema = z
  .strictObject({
    fromVersion: z.int().min(1),
    items: z
      .array(
        z.discriminatedUnion("item", [
          changedItem("target_companies"),
          changedItem("company_type"),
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

const cardAnswerItemKey = z.enum(sourcingBriefItemKeys);

/**
 * How the Member answered one question of a card. `recommended` takes the
 * question's recommended answer, `option` another listed one (`optionIndex`
 * counts into the question's options), `companies` the companies picked from a
 * companies question, `any` answers "any", and `skip` and `unknown` leave the
 * item skipped with the reason "no_preference" or "unknown".
 */
export const sourcingBriefCardAnswerSchema = z.discriminatedUnion("mode", [
  z.strictObject({ itemKey: cardAnswerItemKey, mode: z.literal("any") }),
  z.strictObject({ itemKey: cardAnswerItemKey, mode: z.literal("skip") }),
  z.strictObject({ itemKey: cardAnswerItemKey, mode: z.literal("unknown") }),
  z.strictObject({
    itemKey: z.enum(["target_companies", "excluded_companies"]),
    mode: z.literal("companies"),
    providerCompanyIds: z
      .array(sourcingProviderCompanyIdSchema)
      .min(1)
      .max(maximumSourcingSearchCompanyIds)
      .refine(allDistinct, { message: "Company ids must be unique." }),
    quantifier: z.enum(sourcingBriefQuantifiers),
  }),
  z.strictObject({
    itemKey: cardAnswerItemKey,
    mode: z.literal("recommended"),
  }),
  z.strictObject({
    itemKey: cardAnswerItemKey,
    mode: z.literal("option"),
    optionIndex: z
      .int()
      .min(0)
      .max(sourcingBriefMaximumOptions - 1),
  }),
]);
export type SourcingBriefCardAnswer = z.infer<
  typeof sourcingBriefCardAnswerSchema
>;

/** One "Send answers": an answer for each question of the card, none twice. */
export const sourcingBriefCardAnswersSchema = z.strictObject({
  answers: z
    .array(sourcingBriefCardAnswerSchema)
    .min(1)
    .max(sourcingBriefMaximumQuestions)
    .refine((answers) => allDistinct(answers.map((a) => a.itemKey)), {
      message: "A card answers an item once.",
    }),
  toolCallId: z.uuid(),
});
export type SourcingBriefCardAnswers = z.infer<
  typeof sourcingBriefCardAnswersSchema
>;
