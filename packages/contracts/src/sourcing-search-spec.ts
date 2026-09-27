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
  // S1 (PRO-300): checklist-only preference signals. `promoted_into_current_role`
  // carries no parameters; `named_company_experience` carries `values`/
  // `companyIds` exactly like `company_set` (see `signalsWithValues` /
  // `signalsWithCompanyIds` below).
  "promoted_into_current_role",
  "named_company_experience",
  // S3 (PRO-302): company-facts-backed preference signals. Both are
  // parameterless; on the legacy (non-checklist) run path, which never fetches
  // company facts, `sourcing-signal-scorer.ts` scores them `unknown` rather
  // than refusing the criterion.
  "employer_growth",
  "current_company_tenure_sweet_spot",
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
const maximumCriterionValues = 25;
const maximumCriterionCompanyIds = 50;
const minimumExperienceFitYears = 0;
const maximumExperienceFitYears = 60;

/** F7 (PRO-257). The signals a criterion may carry `values` and/or
 * `companyIds` for -- `company_set` may carry either or both (parallel
 * arrays, same shape rule as the `company` filter type), `title_match` and
 * `school_set` carry `values` only. */
const signalsWithValues = Object.freeze([
  "company_set",
  "title_match",
  "school_set",
  "named_company_experience",
] as const);
const signalsWithCompanyIds = Object.freeze([
  "company_set",
  "named_company_experience",
] as const);
const signalsWithBounds = Object.freeze(["experience_fit"] as const);

/**
 * Trim-stable NFC, control-free, pipe-free, at most 200 code points. Copied
 * from the deleted lane's `isCanonicalWireLiteral`
 * (`git show 29ff025d^1:packages/contracts/src/strategy-crustdata.ts`) because
 * every wire literal this spec can produce must still satisfy it.
 */
export function isCanonicalWireLiteral(value: string): boolean {
  return (
    value.length > 0 &&
    value === value.trim().normalize("NFC") &&
    [...value].length <= 200 &&
    !value.includes("|") &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

export const wireLiteralSchema = z.string().refine(isCanonicalWireLiteral, {
  message:
    "Filter values must be trim-stable NFC, control-free, pipe-free, and at most 200 code points.",
});

/** Reused by `sourcing-checklist.ts` for the employer requirement predicate's
 * parallel `companyIds`/`values` arrays, which follow the `company` filter
 * type's own shape rule. */
export const maximumSourcingSearchCompanyIds = maximumCompanyIds;

const sourcingFilterFieldSchema = z.enum(sourcingFieldKeys);

/**
 * One `(field, mode)` filter. Every property the catalog row's `valueType`
 * does not use must be `null`, enforced below rather than by a discriminated
 * union, because the wire `field` value is what selects the shape and it must
 * still validate against the catalog rather than trusting a `kind` the model
 * also wrote.
 */
export const sourcingSearchFilterSchema = z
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

/**
 * F7 (PRO-257) adds four nullable parameter slots to every criterion so the
 * scorer has something to fulfil a signal against: `values` names (company,
 * title or school text), `companyIds` a parallel resolved-id array for
 * `company_set` only, and `min`/`max` a year band for `experience_fit`. Every
 * stored F4-F6 version omitted these entirely -- `.nullable().default(null)`
 * is what lets it still parse. A signal with no params is not a validation
 * error: `sourcing-signal-scorer.ts` reads that as `not_scorable` rather than
 * this schema refusing it, because refusing an existing stored version here
 * would break every workspace read written before this criterion had params.
 */
export const sourcingSearchCriterionSchema = z
  .object({
    companyIds: z
      .array(z.number().int().min(1))
      .max(maximumCriterionCompanyIds)
      .nullable()
      .default(null),
    kind: z.enum(["signal", "judgement"]),
    max: z.number().int().nullable().default(null),
    min: z.number().int().nullable().default(null),
    signal: z.enum(sourcingSearchSignals).nullable(),
    text: z.string().trim().min(1).max(maximumCriterionTextLength).nullable(),
    values: z
      .array(wireLiteralSchema)
      .max(maximumCriterionValues)
      .nullable()
      .default(null),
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

    const signal = criterion.signal;
    const canCarryValues =
      signal !== null &&
      (signalsWithValues as readonly string[]).includes(signal);
    const canCarryCompanyIds =
      signal !== null &&
      (signalsWithCompanyIds as readonly string[]).includes(signal);
    const canCarryBounds =
      signal !== null &&
      (signalsWithBounds as readonly string[]).includes(signal);

    if (!canCarryValues && criterion.values !== null) {
      context.addIssue({
        code: "custom",
        message: `Signal "${signal ?? ""}" does not carry "values".`,
        path: ["values"],
      });
    }
    if (!canCarryCompanyIds && criterion.companyIds !== null) {
      context.addIssue({
        code: "custom",
        message: `Signal "${signal ?? ""}" does not carry "companyIds".`,
        path: ["companyIds"],
      });
    }
    if (!canCarryBounds && (criterion.min !== null || criterion.max !== null)) {
      context.addIssue({
        code: "custom",
        message: `Signal "${signal ?? ""}" does not carry "min" or "max".`,
        path: ["min"],
      });
    }

    if (criterion.values !== null) {
      const normalized = criterion.values.map((value) =>
        value.normalize("NFC"),
      );
      if (new Set(normalized).size !== normalized.length) {
        context.addIssue({
          code: "custom",
          message: "Criterion values must be unique.",
          path: ["values"],
        });
      }
      if (criterion.values.length === 0) {
        context.addIssue({
          code: "custom",
          message: 'A criterion carrying "values" needs at least one.',
          path: ["values"],
        });
      }
    }

    if (criterion.companyIds !== null) {
      if (criterion.companyIds.length === 0) {
        context.addIssue({
          code: "custom",
          message: 'A criterion carrying "companyIds" needs at least one.',
          path: ["companyIds"],
        });
      }
      if (new Set(criterion.companyIds).size !== criterion.companyIds.length) {
        context.addIssue({
          code: "custom",
          message: "Criterion company ids must be unique.",
          path: ["companyIds"],
        });
      }
      if (
        criterion.values !== null &&
        criterion.companyIds.length !== criterion.values.length
      ) {
        context.addIssue({
          code: "custom",
          message: '"companyIds" and "values" must be the same length.',
          path: ["companyIds"],
        });
      }
    }

    if (canCarryBounds) {
      for (const [key, value] of [
        ["min", criterion.min],
        ["max", criterion.max],
      ] as const) {
        if (
          value !== null &&
          (value < minimumExperienceFitYears ||
            value > maximumExperienceFitYears)
        ) {
          context.addIssue({
            code: "custom",
            message: `"${key}" must be between ${minimumExperienceFitYears} and ${maximumExperienceFitYears}.`,
            path: [key],
          });
        }
      }
      if (
        criterion.min !== null &&
        criterion.max !== null &&
        criterion.min > criterion.max
      ) {
        context.addIssue({
          code: "custom",
          message: '"min" must not exceed "max".',
          path: ["min"],
        });
      }
    }
  });

export type SourcingSearchCriterion = z.infer<
  typeof sourcingSearchCriterionSchema
>;

/** `signal|<name>` -- the same identity `diffSourcingSearchSpecs` and the web
 * view model key a criterion by. Exported so the scorer and the diff agree
 * on one definition rather than each restating the string template. */
export function sourcingSearchCriterionKey(
  criterion: Pick<SourcingSearchCriterion, "kind" | "signal" | "text">,
): string {
  return criterion.kind === "signal"
    ? `signal|${criterion.signal}`
    : `judgement|${criterion.text}`;
}

function filterValueSet(filter: SourcingSearchFilter): readonly string[] {
  if (filter.values !== null) return filter.values;
  return [];
}

/**
 * The same-field include/exclude conflict and duplicate-`(field, mode)`
 * checks a filter set must satisfy regardless of which spec kind holds it.
 * Exported so `sourcing-checklist.ts` runs the identical rule over a
 * checklist's own `filters` array rather than restating it (S1, PRO-300).
 */
export function validateSourcingFilterSet(
  filters: readonly SourcingSearchFilter[],
  context: z.RefinementCtx,
  basePath: readonly PropertyKey[] = ["filters"],
): void {
  const seenModePairs = new Set<string>();
  const includedByField = new Map<string, Set<string>>();
  const excludedByField = new Map<string, Set<string>>();

  filters.forEach((filter, index) => {
    const pairKey = `${filter.field}|${filter.mode}`;
    if (seenModePairs.has(pairKey)) {
      context.addIssue({
        code: "custom",
        message: `Duplicate filter for field "${filter.field}" mode "${filter.mode}".`,
        path: [...basePath, index],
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
          path: [...basePath],
        });
      }
    }
  }
}

/**
 * Two criteria for the same signal would double-count it in the F7 scorer's
 * blend: `criterionKey` identity (`signal|<name>`) is what the diff and the
 * scorer both key a criterion by, so refusing the duplicate here is what
 * keeps that identity meaningful. Exported for the same reuse reason as
 * `validateSourcingFilterSet` above.
 */
export function validateSourcingRankingSet(
  ranking: readonly SourcingSearchCriterion[],
  context: z.RefinementCtx,
  basePath: readonly PropertyKey[] = ["ranking"],
): void {
  const seenSignals = new Set<SourcingSearchSignal>();
  ranking.forEach((criterion, index) => {
    if (criterion.kind !== "signal" || criterion.signal === null) return;
    if (seenSignals.has(criterion.signal)) {
      context.addIssue({
        code: "custom",
        message: `Duplicate ranking criterion for signal "${criterion.signal}".`,
        path: [...basePath, index, "signal"],
      });
    }
    seenSignals.add(criterion.signal);
  });
}

/**
 * The legacy (pre-S1) spec shape: no `kind`, filters compile directly with no
 * recall-safe pool restriction, and a ranking criterion may be `judgement`.
 * `sourcing-checklist.ts` unions this with the checklist spec to produce the
 * public `sourcingSearchSpecSchema` (PRO-300); kept here, rather than built as
 * a union in this file, because the checklist schema needs runtime values
 * (`sourcingSearchFilterSchema`, `sourcingSearchCriterionSchema`) this file
 * exports, and folding the union back in here would make the two modules
 * import each other's runtime consts.
 */
export const sourcingSearchLegacySpecSchema = z
  .object({
    filters: z.array(sourcingSearchFilterSchema).max(maximumFilters),
    ranking: z.array(sourcingSearchCriterionSchema).max(maximumRankingCriteria),
    sort: z.enum(sourcingSearchSorts),
  })
  .strict()
  .superRefine((spec, context) => {
    validateSourcingFilterSet(spec.filters, context);
    validateSourcingRankingSet(spec.ranking, context);
  });

export type SourcingSearchLegacySpec = z.infer<
  typeof sourcingSearchLegacySpecSchema
>;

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
        companyIds: {
          items: { type: "integer" },
          maxItems: maximumCriterionCompanyIds,
          type: ["array", "null"],
        },
        kind: { enum: ["signal", "judgement"], type: "string" },
        max: { type: ["integer", "null"] },
        min: { type: ["integer", "null"] },
        signal: { enum: [...sourcingSearchSignals], type: ["string", "null"] },
        text: {
          maxLength: maximumCriterionTextLength,
          type: ["string", "null"],
        },
        values: {
          items: { maxLength: 200, minLength: 1, type: "string" },
          maxItems: maximumCriterionValues,
          type: ["array", "null"],
        },
        weight: { enum: [...sourcingSearchCriterionWeights], type: "string" },
      },
      required: [
        "kind",
        "signal",
        "text",
        "weight",
        "values",
        "companyIds",
        "min",
        "max",
      ],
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
