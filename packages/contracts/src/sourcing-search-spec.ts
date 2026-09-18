import { z } from "zod";

import {
  sourcingFieldCatalogRow,
  sourcingFieldKeys,
  sourcingFilterModes,
  sourcingFunctionVocabulary,
  sourcingSeniorityVocabulary,
  type SourcingFieldKey,
} from "./sourcing-field-catalog.ts";

/**
 * What the sourcing chat agent is allowed to return: a small closed search
 * spec, never a provider filter tree. `@provena/application`'s
 * `compileSourcingSearch` is the only place that turns this into Crustdata's
 * wire format; nothing here knows that shape.
 *
 * The seven ranking signals are the plan's closed vocabulary
 * (`docs/plans/sourcing-chat.md`): scoring each one is a later feature (F7,
 * F13). A spec only names which signal a criterion asks for.
 */
export const sourcingSearchSignals = Object.freeze([
  "company_set",
  "title_match",
  "promotion_velocity",
  "tenure_stability",
  "experience_fit",
  "school_set",
  "job_change_recency",
] as const);
export type SourcingSearchSignal = (typeof sourcingSearchSignals)[number];

export const sourcingSearchCriterionWeights = Object.freeze([
  "high",
  "medium",
  "low",
] as const);
export type SourcingSearchCriterionWeight =
  (typeof sourcingSearchCriterionWeights)[number];

/** The adapter's exact five sort tuples; only the name crosses this boundary. */
export const sourcingSearchSorts = Object.freeze([
  "stable",
  "recently_updated",
  "recently_changed_jobs",
  "latest_role_start",
  "longest_company_tenure",
] as const);
export type SourcingSearchSort = (typeof sourcingSearchSorts)[number];

const maximumFilters = 40;
const maximumRankingCriteria = 12;
const maximumFilterValues = 25;
const maximumCompanyIds = 50;
const maximumCriterionTextLength = 500;

/**
 * Trim-stable NFC, control-free, pipe-free, at most 200 code points. Copied
 * from the deleted lane's `isCanonicalWireLiteral`
 * (`git show 29ff025d^1:packages/contracts/src/strategy-crustdata.ts`) because
 * every wire literal this spec can produce must still satisfy it.
 */
function isCanonicalWireLiteral(value: string): boolean {
  return (
    value.length > 0 &&
    value === value.trim().normalize("NFC") &&
    [...value].length <= 200 &&
    !value.includes("|") &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

const wireLiteralSchema = z.string().refine(isCanonicalWireLiteral, {
  message:
    "Filter values must be trim-stable NFC, control-free, pipe-free, and at most 200 code points.",
});

const sourcingFilterFieldSchema = z.enum(sourcingFieldKeys);

/**
 * One `(field, mode)` filter. Every property the catalog row's `valueType`
 * does not use must be `null`, enforced below rather than by a discriminated
 * union, because the wire `field` value is what selects the shape and it must
 * still validate against the catalog rather than trusting a `kind` the model
 * also wrote.
 */
const sourcingSearchFilterSchema = z
  .object({
    companyIds: z
      .array(z.number().int().min(1))
      .max(maximumCompanyIds)
      .nullable(),
    field: sourcingFilterFieldSchema,
    max: z.number().int().nullable(),
    min: z.number().int().nullable(),
    mode: z.enum(sourcingFilterModes),
    radiusKm: z.number().finite().nullable(),
    values: z.array(wireLiteralSchema).max(maximumFilterValues).nullable(),
  })
  .strict()
  .superRefine((filter, context) => {
    const row = sourcingFieldCatalogRow(filter.field as SourcingFieldKey);

    if (!(row.modes as readonly (typeof filter.mode)[]).includes(filter.mode)) {
      context.addIssue({
        code: "custom",
        message: `Field "${filter.field}" does not allow mode "${filter.mode}".`,
        path: ["mode"],
      });
    }

    const requireNull = (
      key: "companyIds" | "max" | "min" | "radiusKm" | "values",
    ) => {
      if (filter[key] !== null) {
        context.addIssue({
          code: "custom",
          message: `Field "${filter.field}" does not use "${key}".`,
          path: [key],
        });
      }
    };
    const uniqueValues = (values: readonly string[]) => {
      const normalized = values.map((value) => value.normalize("NFC"));
      if (new Set(normalized).size !== normalized.length) {
        context.addIssue({
          code: "custom",
          message: "Filter values must be unique.",
          path: ["values"],
        });
      }
    };

    switch (row.valueType) {
      case "text":
      case "set":
      case "enum": {
        requireNull("companyIds");
        requireNull("min");
        requireNull("max");
        requireNull("radiusKm");
        if (filter.values === null || filter.values.length === 0) {
          context.addIssue({
            code: "custom",
            message: `Field "${filter.field}" requires at least one value.`,
            path: ["values"],
          });
          break;
        }
        if (row.bounds !== null && filter.values.length > row.bounds.max) {
          context.addIssue({
            code: "custom",
            message: `Field "${filter.field}" accepts at most ${row.bounds.max} values.`,
            path: ["values"],
          });
        }
        uniqueValues(filter.values);
        if (row.valueType === "enum") {
          const vocabulary =
            row.vocabulary === "closed:seniority"
              ? sourcingSeniorityVocabulary
              : sourcingFunctionVocabulary;
          filter.values.forEach((value, index) => {
            if (!(vocabulary as readonly string[]).includes(value)) {
              context.addIssue({
                code: "custom",
                message: `"${value}" is not a canonical value for "${filter.field}".`,
                path: ["values", index],
              });
            }
          });
        }
        break;
      }
      case "range":
      case "tenure_months":
      case "recency_months": {
        requireNull("companyIds");
        requireNull("radiusKm");
        requireNull("values");
        if ("min" in row.operators === false && filter.min !== null) {
          requireNull("min");
        }
        if ("max" in row.operators === false && filter.max !== null) {
          requireNull("max");
        }
        if (filter.min === null && filter.max === null) {
          context.addIssue({
            code: "custom",
            message: `Field "${filter.field}" requires "min", "max", or both.`,
            path: ["min"],
          });
          break;
        }
        for (const [key, value] of [
          ["min", filter.min],
          ["max", filter.max],
        ] as const) {
          if (value === null) continue;
          if (value < row.bounds.min || value > row.bounds.max) {
            context.addIssue({
              code: "custom",
              message: `Field "${filter.field}" "${key}" must be between ${row.bounds.min} and ${row.bounds.max}.`,
              path: [key],
            });
          }
        }
        if (
          filter.min !== null &&
          filter.max !== null &&
          filter.min > filter.max
        ) {
          context.addIssue({
            code: "custom",
            message: `Field "${filter.field}" "min" must not exceed "max".`,
            path: ["min"],
          });
        }
        break;
      }
      case "radius": {
        requireNull("companyIds");
        requireNull("min");
        requireNull("max");
        if (filter.values === null || filter.values.length !== 1) {
          context.addIssue({
            code: "custom",
            message: `Field "${filter.field}" requires exactly one location value.`,
            path: ["values"],
          });
        }
        if (filter.radiusKm === null) {
          context.addIssue({
            code: "custom",
            message: `Field "${filter.field}" requires "radiusKm".`,
            path: ["radiusKm"],
          });
        } else if (
          filter.radiusKm < row.bounds.min ||
          filter.radiusKm > row.bounds.max
        ) {
          context.addIssue({
            code: "custom",
            message: `Field "${filter.field}" "radiusKm" must be between ${row.bounds.min} and ${row.bounds.max}.`,
            path: ["radiusKm"],
          });
        }
        break;
      }
      case "flag": {
        requireNull("companyIds");
        requireNull("min");
        requireNull("max");
        requireNull("radiusKm");
        requireNull("values");
        break;
      }
      case "company": {
        requireNull("min");
        requireNull("max");
        requireNull("radiusKm");
        if (
          filter.companyIds === null ||
          filter.values === null ||
          filter.companyIds.length === 0
        ) {
          context.addIssue({
            code: "custom",
            message: `Field "${filter.field}" requires "companyIds" and "values".`,
            path: ["companyIds"],
          });
          break;
        }
        if (filter.companyIds.length !== filter.values.length) {
          context.addIssue({
            code: "custom",
            message: `Field "${filter.field}" "companyIds" and "values" must be the same length.`,
            path: ["values"],
          });
        }
        if (filter.companyIds.length > row.bounds.max) {
          context.addIssue({
            code: "custom",
            message: `Field "${filter.field}" accepts at most ${row.bounds.max} companies.`,
            path: ["companyIds"],
          });
        }
        if (new Set(filter.companyIds).size !== filter.companyIds.length) {
          context.addIssue({
            code: "custom",
            message: "Company ids must be unique.",
            path: ["companyIds"],
          });
        }
        uniqueValues(filter.values);
        break;
      }
    }
  });

export type SourcingSearchFilter = z.infer<typeof sourcingSearchFilterSchema>;

const sourcingSearchCriterionSchema = z
  .object({
    kind: z.enum(["signal", "judgement"]),
    signal: z.enum(sourcingSearchSignals).nullable(),
    text: z.string().trim().min(1).max(maximumCriterionTextLength).nullable(),
    weight: z.enum(sourcingSearchCriterionWeights),
  })
  .strict()
  .superRefine((criterion, context) => {
    if (criterion.kind === "signal") {
      if (criterion.signal === null) {
        context.addIssue({
          code: "custom",
          message: "A signal criterion requires a signal.",
          path: ["signal"],
        });
      }
      if (criterion.text !== null) {
        context.addIssue({
          code: "custom",
          message: "A signal criterion does not carry free text.",
          path: ["text"],
        });
      }
    } else {
      if (criterion.text === null) {
        context.addIssue({
          code: "custom",
          message: "A judgement criterion requires text.",
          path: ["text"],
        });
      }
      if (criterion.signal !== null) {
        context.addIssue({
          code: "custom",
          message: "A judgement criterion does not carry a signal.",
          path: ["signal"],
        });
      }
    }
  });

export type SourcingSearchCriterion = z.infer<
  typeof sourcingSearchCriterionSchema
>;

function filterValueSet(filter: SourcingSearchFilter): readonly string[] {
  if (filter.values !== null) return filter.values;
  return [];
}

export const sourcingSearchSpecSchema = z
  .object({
    filters: z.array(sourcingSearchFilterSchema).max(maximumFilters),
    ranking: z.array(sourcingSearchCriterionSchema).max(maximumRankingCriteria),
    sort: z.enum(sourcingSearchSorts),
  })
  .strict()
  .superRefine((spec, context) => {
    const seenModePairs = new Set<string>();
    const includedByField = new Map<string, Set<string>>();
    const excludedByField = new Map<string, Set<string>>();

    spec.filters.forEach((filter, index) => {
      const pairKey = `${filter.field}|${filter.mode}`;
      if (seenModePairs.has(pairKey)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate filter for field "${filter.field}" mode "${filter.mode}".`,
          path: ["filters", index],
        });
      }
      seenModePairs.add(pairKey);

      const target =
        filter.mode === "include" ? includedByField : excludedByField;
      const values = target.get(filter.field) ?? new Set<string>();
      for (const value of filterValueSet(filter))
        values.add(value.normalize("NFC"));
      target.set(filter.field, values);
    });

    for (const [field, included] of includedByField) {
      const excluded = excludedByField.get(field);
      if (excluded === undefined) continue;
      for (const value of included) {
        if (excluded.has(value)) {
          context.addIssue({
            code: "custom",
            message: `Field "${field}" cannot both include and exclude "${value}".`,
            path: ["filters"],
          });
        }
      }
    }
  });

export type SourcingSearchSpec = z.infer<typeof sourcingSearchSpecSchema>;

const maximumAssumptionCount = 8;
const maximumAssumptionLength = 300;
const maximumReplyLength = 4_000;

/**
 * The sourcing chat agent's whole answer envelope: a reply, its stated
 * assumptions, and a spec or `null` for a first-turn clarifying question. This
 * is the shape an OpenAI adapter validates the raw JSON envelope against --
 * `spec` is deliberately left `unknown` here rather than parsed against
 * `sourcingSearchSpecSchema`, because a null spec is a valid answer this
 * schema alone must accept, and the closed spec shape is
 * `runSourcingChatTurn`'s concern once `spec` is non-null.
 */
export const sourcingChatTurnOutputSchema = z
  .object({
    assumptions: z
      .array(z.string().trim().min(1).max(maximumAssumptionLength))
      .max(maximumAssumptionCount),
    reply: z.string().trim().min(1).max(maximumReplyLength),
    spec: z.unknown().nullable(),
  })
  .strict();

export type SourcingChatTurnOutput = z.infer<
  typeof sourcingChatTurnOutputSchema
>;

/**
 * Hand-written strict JSON Schema for OpenAI Structured Outputs, following
 * `campaign-copy-draft.ts:37-62`: `additionalProperties: false` everywhere,
 * every property in `required`, nullable expressed as `type: ["x", "null"]`,
 * and no `uniqueItems` (OpenAI strict rejects it — duplicate rejection is a
 * runtime Zod concern only). Keys are alphabetical within each object.
 */
export const sourcingSearchSpecJsonSchema = Object.freeze({
  $defs: {
    filter: {
      additionalProperties: false,
      properties: {
        companyIds: {
          items: { type: "integer" },
          maxItems: maximumCompanyIds,
          type: ["array", "null"],
        },
        field: { enum: [...sourcingFieldKeys], type: "string" },
        max: { type: ["integer", "null"] },
        min: { type: ["integer", "null"] },
        mode: { enum: [...sourcingFilterModes], type: "string" },
        radiusKm: { type: ["number", "null"] },
        values: {
          items: { maxLength: 200, minLength: 1, type: "string" },
          maxItems: maximumFilterValues,
          type: ["array", "null"],
        },
      },
      required: [
        "field",
        "mode",
        "values",
        "companyIds",
        "min",
        "max",
        "radiusKm",
      ],
      type: "object",
    },
    rankingCriterion: {
      additionalProperties: false,
      properties: {
        kind: { enum: ["signal", "judgement"], type: "string" },
        signal: { enum: [...sourcingSearchSignals], type: ["string", "null"] },
        text: {
          maxLength: maximumCriterionTextLength,
          type: ["string", "null"],
        },
        weight: { enum: [...sourcingSearchCriterionWeights], type: "string" },
      },
      required: ["kind", "signal", "text", "weight"],
      type: "object",
    },
  },
  additionalProperties: false,
  properties: {
    filters: {
      items: { $ref: "#/$defs/filter" },
      maxItems: maximumFilters,
      type: "array",
    },
    ranking: {
      items: { $ref: "#/$defs/rankingCriterion" },
      maxItems: maximumRankingCriteria,
      type: "array",
    },
    sort: { enum: [...sourcingSearchSorts], type: "string" },
  },
  required: ["filters", "ranking", "sort"],
  type: "object",
} as const);
