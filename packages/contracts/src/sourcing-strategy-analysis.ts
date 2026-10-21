import { z } from "zod";

import {
  sourcingChecklistDefinitionSchema,
  sourcingChecklistPoolFieldKeys,
  sourcingChecklistRequirementSchema,
  sourcingChecklistSpecJsonSchema,
} from "./sourcing-checklist.ts";
import {
  sourcingSearchCriterionSchema,
  sourcingSearchSignals,
  wireLiteralSchema,
} from "./sourcing-search-spec.ts";

/**
 * PRO-467. The optional AI analysis of a sourcing strategy before approval.
 *
 * An analysis assesses the thread's current version and answers with a
 * verdict on the breadth of the search, a short summary and up to five
 * suggestions. A suggestion is a *change*, never a replacement spec: the
 * application applies it onto whichever version is current when the Member
 * presses Apply, and validates the result with the same grounding,
 * safe-narrowing and compile checks a chat turn's spec passes, so a stale or
 * unsafe suggestion is refused rather than written.
 *
 * The facts beside a verdict (pool size, sample pass count, requirement
 * count) are computed by code from the stored estimate and the spec; the
 * model never states them.
 */

export const sourcingStrategyAnalysisVerdicts = Object.freeze([
  "too_broad",
  "too_niche",
  "about_right",
] as const);
export type SourcingStrategyAnalysisVerdict =
  (typeof sourcingStrategyAnalysisVerdicts)[number];

export const sourcingStrategyAnalysisSuggestionKinds = Object.freeze([
  "add_requirement",
  "remove_requirement",
  "change_pool_filter",
  "add_preference",
  "remove_preference",
] as const);
export type SourcingStrategyAnalysisSuggestionKind =
  (typeof sourcingStrategyAnalysisSuggestionKinds)[number];

export const sourcingStrategyAnalysisImpacts = Object.freeze([
  "narrows",
  "widens",
  "order_only",
] as const);
export type SourcingStrategyAnalysisImpact =
  (typeof sourcingStrategyAnalysisImpacts)[number];

export const sourcingStrategyAnalysisSuggestionStatuses = Object.freeze([
  "pending",
  "applied",
  "dismissed",
] as const);
export type SourcingStrategyAnalysisSuggestionStatus =
  (typeof sourcingStrategyAnalysisSuggestionStatuses)[number];

export const maximumSourcingStrategyAnalysisSuggestions = 5;
export const maximumSourcingStrategyAnalysisTitleLength = 120;
export const maximumSourcingStrategyAnalysisWhyLength = 500;
export const maximumSourcingStrategyAnalysisSummaryLength = 1_200;
const maximumChangeValues = 25;
const maximumGroundedCompanies = 50;
const maximumPreferenceTextLength = 500;

/**
 * The pool fields a suggestion may add values to or remove values from: the
 * closed recall-safe fields that take a list of values. A range field
 * (`profile_updated_within`) has no values to change, and a company is never a
 * pool field the model authors.
 */
export const sourcingStrategyAnalysisPoolFieldKeys = Object.freeze(
  sourcingChecklistPoolFieldKeys.filter(
    (field) => field !== "profile_updated_within",
  ),
);

const nullableValues = z
  .array(wireLiteralSchema)
  .min(1)
  .max(maximumChangeValues)
  .nullable();

/**
 * The change one suggestion makes, flat so the model-facing strict JSON schema
 * stays within what OpenAI structured outputs accepts. Which members are set
 * follows the suggestion's `kind`; `sourcingStrategyAnalysisSuggestionSchema`
 * refuses every other combination.
 */
export const sourcingStrategyAnalysisChangeSchema = z
  .object({
    addValues: nullableValues,
    definition: sourcingChecklistDefinitionSchema.nullable(),
    filterField: z.enum(sourcingStrategyAnalysisPoolFieldKeys).nullable(),
    filterMode: z.enum(["include", "exclude"]).nullable(),
    preference: sourcingSearchCriterionSchema.nullable(),
    removePreferenceSignal: z.enum(sourcingSearchSignals).nullable(),
    removePreferenceText: z
      .string()
      .trim()
      .min(1)
      .max(maximumPreferenceTextLength)
      .nullable(),
    removeRequirementId: z.string().min(1).max(64).nullable(),
    removeValues: nullableValues,
    requirement: sourcingChecklistRequirementSchema.nullable(),
  })
  .strict();
export type SourcingStrategyAnalysisChange = z.infer<
  typeof sourcingStrategyAnalysisChangeSchema
>;

type ChangeKey = keyof SourcingStrategyAnalysisChange;

const changeKeysByKind: Readonly<
  Record<
    SourcingStrategyAnalysisSuggestionKind,
    Readonly<{ allowed: readonly ChangeKey[]; required: readonly ChangeKey[] }>
  >
> = Object.freeze({
  add_preference: Object.freeze({
    allowed: Object.freeze(["preference"] as const),
    required: Object.freeze(["preference"] as const),
  }),
  add_requirement: Object.freeze({
    allowed: Object.freeze(["requirement", "definition"] as const),
    required: Object.freeze(["requirement"] as const),
  }),
  change_pool_filter: Object.freeze({
    allowed: Object.freeze([
      "filterField",
      "filterMode",
      "addValues",
      "removeValues",
    ] as const),
    required: Object.freeze(["filterField", "filterMode"] as const),
  }),
  remove_preference: Object.freeze({
    allowed: Object.freeze([
      "removePreferenceText",
      "removePreferenceSignal",
    ] as const),
    required: Object.freeze([] as const),
  }),
  remove_requirement: Object.freeze({
    allowed: Object.freeze(["removeRequirementId"] as const),
    required: Object.freeze(["removeRequirementId"] as const),
  }),
});

const everyChangeKey = Object.freeze(
  Object.keys(sourcingStrategyAnalysisChangeSchema.shape) as ChangeKey[],
);

function refineSuggestionChange(
  suggestion: Readonly<{
    change: Readonly<Record<ChangeKey, unknown>>;
    kind: SourcingStrategyAnalysisSuggestionKind;
  }>,
  context: z.RefinementCtx,
): void {
  const { allowed, required } = changeKeysByKind[suggestion.kind];
  for (const key of everyChangeKey) {
    const isSet = suggestion.change[key] !== null;
    if (isSet && !allowed.includes(key)) {
      context.addIssue({
        code: "custom",
        message: `A "${suggestion.kind}" suggestion must leave "${key}" null.`,
        path: ["change", key],
      });
    }
    if (!isSet && required.includes(key)) {
      context.addIssue({
        code: "custom",
        message: `A "${suggestion.kind}" suggestion must set "${key}".`,
        path: ["change", key],
      });
    }
  }
  if (suggestion.kind === "change_pool_filter") {
    const { addValues, removeValues } = suggestion.change;
    if (addValues === null && removeValues === null) {
      context.addIssue({
        code: "custom",
        message:
          'A "change_pool_filter" suggestion must set "addValues" or "removeValues".',
        path: ["change"],
      });
    }
  }
  if (suggestion.kind === "remove_preference") {
    const { removePreferenceSignal, removePreferenceText } = suggestion.change;
    if ((removePreferenceSignal === null) === (removePreferenceText === null)) {
      context.addIssue({
        code: "custom",
        message:
          'A "remove_preference" suggestion must set exactly one of "removePreferenceSignal" and "removePreferenceText".',
        path: ["change"],
      });
    }
  }
}

const suggestionShape = {
  change: sourcingStrategyAnalysisChangeSchema,
  impact: z.enum(sourcingStrategyAnalysisImpacts),
  kind: z.enum(sourcingStrategyAnalysisSuggestionKinds),
  title: z
    .string()
    .trim()
    .min(1)
    .max(maximumSourcingStrategyAnalysisTitleLength),
  why: z.string().trim().min(1).max(maximumSourcingStrategyAnalysisWhyLength),
};

/** One suggestion as the model returns it. The ordinal is assigned by code. */
export const sourcingStrategyAnalysisModelSuggestionSchema = z
  .object(suggestionShape)
  .strict()
  .superRefine(refineSuggestionChange);
export type SourcingStrategyAnalysisModelSuggestion = z.infer<
  typeof sourcingStrategyAnalysisModelSuggestionSchema
>;

const rawNode = z.record(z.string(), z.unknown());

/**
 * What the adapter checks of a suggestion before the application has seen the
 * strategy it is for: that it is an object with a kind, an impact, a title, a
 * reason and a change, and nothing about their content. Which members a kind
 * may set, what a member may hold, the length of a title and the shape of a
 * requirement, definition or preference are all judged per
 * suggestion by `sourcingStrategyAnalysisModelSuggestionSchema` after the
 * application has put the rule right, so one malformed suggestion becomes a
 * repair issue for that suggestion instead of failing the whole answer. The
 * model-facing JSON schema writes a rule as one flat predicate with every
 * sibling key nullable, and a company-backed rule may name a company by id
 * alone; the application, which knows the companies this turn grounded, puts
 * both right.
 */
export const sourcingStrategyAnalysisRawSuggestionSchema = z
  .object({
    change: rawNode,
    impact: z.enum(sourcingStrategyAnalysisImpacts),
    kind: z.enum(sourcingStrategyAnalysisSuggestionKinds),
    title: z.string(),
    why: z.string(),
  })
  .strict();
export type SourcingStrategyAnalysisRawSuggestion = z.infer<
  typeof sourcingStrategyAnalysisRawSuggestionSchema
>;

/**
 * The model's whole answer. A strategy that needs no change returns zero
 * suggestions; five is the most a Member is asked to review at once.
 */
export const sourcingStrategyAnalysisOutputSchema = z
  .object({
    suggestions: z
      .array(sourcingStrategyAnalysisModelSuggestionSchema)
      .max(maximumSourcingStrategyAnalysisSuggestions),
    summary: z
      .string()
      .trim()
      .min(1)
      .max(maximumSourcingStrategyAnalysisSummaryLength),
    verdict: z.enum(sourcingStrategyAnalysisVerdicts),
  })
  .strict();
export type SourcingStrategyAnalysisOutput = z.infer<
  typeof sourcingStrategyAnalysisOutputSchema
>;

/** The answer as the adapter accepts it: the same envelope, with each
 * suggestion's requirement, definition and preference still unparsed. */
export const sourcingStrategyAnalysisRawOutputSchema = z
  .object({
    suggestions: z
      .array(sourcingStrategyAnalysisRawSuggestionSchema)
      .max(maximumSourcingStrategyAnalysisSuggestions),
    summary: z
      .string()
      .trim()
      .min(1)
      .max(maximumSourcingStrategyAnalysisSummaryLength),
    verdict: z.enum(sourcingStrategyAnalysisVerdicts),
  })
  .strict();
export type SourcingStrategyAnalysisRawOutput = z.infer<
  typeof sourcingStrategyAnalysisRawOutputSchema
>;

/**
 * Numbers computed by code and shown beside the verdict. `quantified` is false
 * when the strategy was never estimated (no stored sample and the model did not
 * run one), and then the pool and pass figures are null rather than guessed.
 */
export const sourcingStrategyAnalysisFactsSchema = z
  .object({
    droppedSuggestionCount: z
      .number()
      .int()
      .min(0)
      .max(maximumSourcingStrategyAnalysisSuggestions * 4),
    poolSize: z.number().int().min(0).nullable(),
    quantified: z.boolean(),
    requirementCount: z.number().int().min(0).max(12),
    sampleSize: z.number().int().min(1).nullable(),
    samplePassCount: z.number().int().min(0).nullable(),
    totalCountRelation: z.string().trim().min(1).max(40).nullable(),
  })
  .strict();
export type SourcingStrategyAnalysisFacts = z.infer<
  typeof sourcingStrategyAnalysisFactsSchema
>;

/** What `sourcing_chat_turns.analysis_json` stores for a completed analysis. */
export const sourcingStrategyAnalysisSummarySchema = z
  .object({
    facts: sourcingStrategyAnalysisFactsSchema,
    summary: z
      .string()
      .trim()
      .min(1)
      .max(maximumSourcingStrategyAnalysisSummaryLength),
    verdict: z.enum(sourcingStrategyAnalysisVerdicts),
  })
  .strict();
export type SourcingStrategyAnalysisSummary = z.infer<
  typeof sourcingStrategyAnalysisSummarySchema
>;

/** A company the analysis turn resolved, kept so an Apply later can ground the
 * company ids the suggestion's change carries without another lookup. */
export const sourcingStrategyAnalysisGroundedCompanySchema = z
  .object({
    companyId: z.number().int().min(1),
    name: z.string().trim().min(1).max(200),
  })
  .strict();
export type SourcingStrategyAnalysisGroundedCompany = z.infer<
  typeof sourcingStrategyAnalysisGroundedCompanySchema
>;

/** A suggestion as the completion door stores it: the model's suggestion plus
 * its code-assigned ordinal and the companies the turn grounded. */
export const sourcingStrategyAnalysisStoredSuggestionSchema = z
  .object({
    ...suggestionShape,
    grounded: z
      .array(sourcingStrategyAnalysisGroundedCompanySchema)
      .max(maximumGroundedCompanies),
    ordinal: z
      .number()
      .int()
      .min(1)
      .max(maximumSourcingStrategyAnalysisSuggestions),
  })
  .strict()
  .superRefine(refineSuggestionChange);
export type SourcingStrategyAnalysisStoredSuggestion = z.infer<
  typeof sourcingStrategyAnalysisStoredSuggestionSchema
>;

/**
 * A completed analysis as the workspace read returns it: the stored verdict
 * and facts, and each suggestion with its code-assigned id, its status and,
 * once applied, the version it was saved as.
 */
export const sourcingStrategyAnalysisRecordSuggestionSchema = z
  .object({
    ...suggestionShape,
    appliedVersionId: z.string().min(1).nullable(),
    appliedVersionNumber: z.number().int().min(1).nullable(),
    grounded: z
      .array(sourcingStrategyAnalysisGroundedCompanySchema)
      .max(maximumGroundedCompanies),
    id: z.string().min(1),
    ordinal: z
      .number()
      .int()
      .min(1)
      .max(maximumSourcingStrategyAnalysisSuggestions),
    status: z.enum(sourcingStrategyAnalysisSuggestionStatuses),
  })
  .strict()
  .superRefine(refineSuggestionChange);
export type SourcingStrategyAnalysisRecordSuggestion = z.infer<
  typeof sourcingStrategyAnalysisRecordSuggestionSchema
>;

export const sourcingStrategyAnalysisRecordSchema = z
  .object({
    facts: sourcingStrategyAnalysisFactsSchema,
    suggestions: z
      .array(sourcingStrategyAnalysisRecordSuggestionSchema)
      .max(maximumSourcingStrategyAnalysisSuggestions),
    summary: z
      .string()
      .trim()
      .min(1)
      .max(maximumSourcingStrategyAnalysisSummaryLength),
    verdict: z.enum(sourcingStrategyAnalysisVerdicts),
  })
  .strict();
export type SourcingStrategyAnalysisRecord = z.infer<
  typeof sourcingStrategyAnalysisRecordSchema
>;

// ---------------------------------------------------------------------------
// The model-facing strict JSON Schema
// ---------------------------------------------------------------------------

type JsonSchemaNode = Readonly<Record<string, unknown>>;

const checklistDefs = sourcingChecklistSpecJsonSchema.$defs as Readonly<
  Record<string, JsonSchemaNode>
>;

function collectRefs(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, into);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  for (const [key, child] of Object.entries(value)) {
    if (key === "$ref" && typeof child === "string") {
      into.add(child.replace("#/$defs/", ""));
    } else {
      collectRefs(child, into);
    }
  }
}

/** The definitions of the checklist spec's own JSON schema that a suggestion
 * reaches: `$defs` is shared with it, not copied, so the two cannot drift. */
function reachableChecklistDefs(
  roots: readonly string[],
): Readonly<Record<string, JsonSchemaNode>> {
  const reached = new Set<string>();
  const pending = [...roots];
  while (pending.length > 0) {
    const name = pending.pop();
    if (name === undefined || reached.has(name)) continue;
    const definition = checklistDefs[name];
    if (definition === undefined) {
      throw new Error(`Unknown checklist definition "${name}".`);
    }
    reached.add(name);
    const refs = new Set<string>();
    collectRefs(definition, refs);
    pending.push(...refs);
  }
  return Object.freeze(
    Object.fromEntries(
      Object.entries(checklistDefs).filter(([name]) => reached.has(name)),
    ),
  );
}

const nullableRef = (name: string): JsonSchemaNode =>
  Object.freeze({
    anyOf: [{ $ref: `#/$defs/${name}` }, { type: "null" }],
  });

const nullableValuesJsonSchema: JsonSchemaNode = Object.freeze({
  anyOf: [
    {
      items: { maxLength: 200, minLength: 1, type: "string" },
      maxItems: maximumChangeValues,
      minItems: 1,
      type: "array",
    },
    { type: "null" },
  ],
});

/**
 * Hand-written strict JSON Schema mirroring
 * `sourcingStrategyAnalysisOutputSchema`, following the checklist spec schema's
 * conventions: `additionalProperties: false` everywhere, every property
 * required, a nullable object or array written as `anyOf` with a null branch.
 * The zod `superRefine` rules JSON Schema cannot express stay the
 * application's to enforce.
 */
export const sourcingStrategyAnalysisOutputJsonSchema = Object.freeze({
  $defs: reachableChecklistDefs([
    "checklistRequirement",
    "checklistRankingCriterion",
    "checklistDefinition",
  ]),
  additionalProperties: false,
  properties: {
    suggestions: {
      items: {
        additionalProperties: false,
        properties: {
          change: {
            additionalProperties: false,
            properties: {
              addValues: nullableValuesJsonSchema,
              definition: nullableRef("checklistDefinition"),
              filterField: {
                anyOf: [
                  {
                    enum: [...sourcingStrategyAnalysisPoolFieldKeys],
                    type: "string",
                  },
                  { type: "null" },
                ],
              },
              filterMode: {
                anyOf: [
                  { enum: ["include", "exclude"], type: "string" },
                  { type: "null" },
                ],
              },
              preference: nullableRef("checklistRankingCriterion"),
              removePreferenceSignal: {
                anyOf: [
                  { enum: [...sourcingSearchSignals], type: "string" },
                  { type: "null" },
                ],
              },
              removePreferenceText: {
                anyOf: [
                  {
                    maxLength: maximumPreferenceTextLength,
                    minLength: 1,
                    type: "string",
                  },
                  { type: "null" },
                ],
              },
              removeRequirementId: {
                anyOf: [
                  { maxLength: 64, minLength: 1, type: "string" },
                  { type: "null" },
                ],
              },
              removeValues: nullableValuesJsonSchema,
              requirement: nullableRef("checklistRequirement"),
            },
            required: [
              "requirement",
              "definition",
              "preference",
              "filterField",
              "filterMode",
              "addValues",
              "removeValues",
              "removeRequirementId",
              "removePreferenceText",
              "removePreferenceSignal",
            ],
            type: "object",
          },
          impact: {
            enum: [...sourcingStrategyAnalysisImpacts],
            type: "string",
          },
          kind: {
            enum: [...sourcingStrategyAnalysisSuggestionKinds],
            type: "string",
          },
          title: {
            maxLength: maximumSourcingStrategyAnalysisTitleLength,
            minLength: 1,
            type: "string",
          },
          why: {
            maxLength: maximumSourcingStrategyAnalysisWhyLength,
            minLength: 1,
            type: "string",
          },
        },
        required: ["kind", "title", "why", "impact", "change"],
        type: "object",
      },
      maxItems: maximumSourcingStrategyAnalysisSuggestions,
      type: "array",
    },
    summary: {
      maxLength: maximumSourcingStrategyAnalysisSummaryLength,
      minLength: 1,
      type: "string",
    },
    verdict: { enum: [...sourcingStrategyAnalysisVerdicts], type: "string" },
  },
  required: ["verdict", "summary", "suggestions"],
  type: "object",
} as const);
