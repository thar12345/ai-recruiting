import { z } from "zod";

import { sourcingCompanyFieldKeys } from "./sourcing-company-field-catalog.ts";
import {
  sourcingFieldKeys,
  type SourcingFieldKey,
} from "./sourcing-field-catalog.ts";
import {
  isCanonicalWireLiteral,
  sourcingSearchSpecJsonSchema,
} from "./sourcing-search-spec.ts";
import {
  sourcingChecklistSpecJsonSchema,
  sourcingChecklistSpecSchema,
  sourcingCrustSearchSpecSchema,
} from "./sourcing-checklist.ts";

/**
 * F8 (PRO-258): the one free-standing tool the sourcing chat agent is given,
 * `resolve(kind, queries[])`. Every kind maps to a Crustdata company-identify
 * or autocomplete call in `packages/integrations/src/crust`; this file knows
 * neither adapter, only the closed vocabulary and the model-facing argument
 * shape both the OpenAI adapter and `packages/application`'s tool executor
 * validate against.
 */
export const sourcingResolveKinds = Object.freeze([
  "company",
  "school",
  "title",
  "location",
  "skill",
  "industry",
  "investor",
] as const);
export type SourcingResolveKind = (typeof sourcingResolveKinds)[number];

/**
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const resolveToolName = "resolve" as const;

const maximumResolveQueriesPerCall = 10;
const maximumResolveQueryLength = 200;

/** Every resolved value must itself be storable in a spec, so a query the
 * model asks about is held to the same wire-literal rule as a saved filter
 * value. */
const resolveQuerySchema = z
  .string()
  .trim()
  .min(1)
  .max(maximumResolveQueryLength)
  .refine(isCanonicalWireLiteral, {
    message:
      "A resolve query must be trim-stable NFC, control-free, pipe-free, and at most 200 code points.",
  });

/**
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const resolveToolArgumentsSchema = z
  .object({
    kind: z.enum(sourcingResolveKinds),
    queries: z
      .array(resolveQuerySchema)
      .min(1)
      .max(maximumResolveQueriesPerCall),
  })
  .strict();

export type ResolveToolArguments = z.infer<typeof resolveToolArgumentsSchema>;

/**
 * Hand-written strict JSON Schema for the `resolve` function tool, following
 * `sourcingSearchSpecJsonSchema`'s conventions (`sourcing-search-spec.ts:613`):
 * `additionalProperties: false`, every property in `required`, no
 * `uniqueItems` (OpenAI strict rejects it; duplicate queries are a harmless,
 * de-duplicated no-op for the tool executor rather than a refusal).
 *
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const resolveToolJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    kind: { enum: [...sourcingResolveKinds], type: "string" },
    queries: {
      items: {
        maxLength: maximumResolveQueryLength,
        minLength: 1,
        type: "string",
      },
      maxItems: maximumResolveQueriesPerCall,
      minItems: 1,
      type: "array",
    },
  },
  required: ["kind", "queries"],
  type: "object",
} as const);

/** Per-turn tool budget: `packages/application/src/sourcing-chat-tools.ts`
 * enforces both in code, independently of whatever the model or the OpenAI
 * adapter's own `max_tool_calls` would otherwise allow. */
export const sourcingChatToolMaximumCallsPerTurn = 8 as const;
/** The search-provider agent's own per-turn budget: ten company lookups and two
 * hosted web searches. The SQL progress door holds the same bound. */
export const sourcingChatToolMaximumCallsPerTurnV6 = 12 as const;
export const sourcingChatToolMaximumQueriesPerTurn = 25 as const;

/**
 * F9 (PRO-259): the agent's second tool, `preview_people(spec, sample)`. One
 * small paid `/person/search` call the tool executor issues at most three
 * times per turn (also counted inside the shared eight-call cap above), so
 * the agent can test a draft spec against the real dataset -- how many people
 * match, the provider's own zero-result `remarks`, and a handful of real
 * sample profiles -- and repair it in the same turn rather than guessing.
 *
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const previewPeopleToolName = "preview_people" as const;

export const sourcingChatToolMaximumPreviewsPerTurn = 3 as const;

const minimumPreviewSample = 1;
const maximumPreviewSample = 10;

/**
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const previewPeopleToolArgumentsSchema = z
  .object({
    sample: z
      .number()
      .int()
      .min(minimumPreviewSample)
      .max(maximumPreviewSample),
    spec: sourcingCrustSearchSpecSchema,
  })
  .strict();

export type PreviewPeopleToolArguments = z.infer<
  typeof previewPeopleToolArgumentsSchema
>;

/**
 * Hand-written strict JSON Schema for the `preview_people` function tool,
 * reusing `sourcingSearchSpecJsonSchema`'s own `$defs` and `spec` shape
 * rather than duplicating the filter/ranking definitions: `$ref` paths such
 * as `#/$defs/filter` resolve against this schema's own root regardless of
 * how deep `spec` is nested, so promoting the shared `$defs` here is enough.
 * `additionalProperties: false`, every property in `required`, no
 * `uniqueItems` -- the same conventions `resolveToolJsonSchema` follows.
 *
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const previewPeopleToolJsonSchema = Object.freeze({
  $defs: sourcingSearchSpecJsonSchema.$defs,
  additionalProperties: false,
  properties: {
    sample: {
      maximum: maximumPreviewSample,
      minimum: minimumPreviewSample,
      type: "integer",
    },
    spec: {
      additionalProperties: sourcingSearchSpecJsonSchema.additionalProperties,
      properties: sourcingSearchSpecJsonSchema.properties,
      required: sourcingSearchSpecJsonSchema.required,
      type: sourcingSearchSpecJsonSchema.type,
    },
  },
  required: ["spec", "sample"],
  type: "object",
} as const);

const maximumPreviewSamples = 5;
const maximumPreviewNameLength = 300;
const maximumPreviewTitleLength = 300;
const maximumPreviewCompanyNameLength = 300;
const maximumPreviewMatchCountRelationLength = 100;

/**
 * One sample profile as the tool executor keeps it and the Sourcing tab
 * renders it: display-only, and never crossed back into a tool result the
 * model reads (owner decision: the model never sees a sample's name or URL).
 */
export const sourcingChatTurnPreviewSampleSchema = z
  .object({
    currentCompanyName: z
      .string()
      .trim()
      .min(1)
      .max(maximumPreviewCompanyNameLength)
      .nullable(),
    currentTitle: z
      .string()
      .trim()
      .min(1)
      .max(maximumPreviewTitleLength)
      .nullable(),
    fullName: z.string().trim().min(1).max(maximumPreviewNameLength),
    linkedinUrl: z.url().max(2048).nullable(),
  })
  .strict();

export type SourcingChatTurnPreviewSample = z.infer<
  typeof sourcingChatTurnPreviewSampleSchema
>;

/**
 * The last successful preview's stored shape (owner decision: samples are
 * kept only when that preview's compiled filters equal the final saved
 * spec's compiled filters -- `runSourcingChatTurn` decides that equality, not
 * this schema). Persisted on the turn as `preview_json`.
 */
export const sourcingChatTurnPreviewSchema = z
  .object({
    matchCount: z.number().int().min(0).nullable(),
    matchCountRelation: z
      .string()
      .trim()
      .min(1)
      .max(maximumPreviewMatchCountRelationLength)
      .nullable(),
    samples: z
      .array(sourcingChatTurnPreviewSampleSchema)
      .max(maximumPreviewSamples),
  })
  .strict();

export type SourcingChatTurnPreview = z.infer<
  typeof sourcingChatTurnPreviewSchema
>;

/**
 * F10 (PRO-260): the agent's third tool, `explore_values(field, query)`. An
 * owner-authorized, bounded free probe (2026-09-19, via the vendor's MCP
 * wrapper, 0 credits, balance unchanged) confirmed
 * `POST /person/search/autocomplete` accepts an empty `query` and returns the
 * field's most common values by frequency, and that only a bounded subset of
 * the field catalog's provider paths are actually accepted -- a field outside
 * that set answers 400. A direct call (bypassing that wrapper) could not be
 * re-run this session: no `CRUSTDATA_API_KEY` was available in this
 * environment, so whether a `scope` filter narrows the result stayed
 * unproven (the wrapper-based evidence showed no effect from one). Per the
 * owner's standing decision for that outcome, this tool ships as
 * `explore_values(field, query)` with no `scope` argument rather than one
 * that might silently do nothing.
 *
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const exploreValuesToolName = "explore_values" as const;

const maximumExploreQueryLength = 200;

/**
 * The 18 catalog keys the probe confirmed the provider's autocomplete
 * endpoint accepts, out of the full 31-key catalog. Every row here has a
 * plain string `providerPath` (never `current_company`/`past_company`'s
 * `{include, exclude}` shape), which `sourcing-chat-explore.ts` maps
 * directly to the wire field. `open_to_work` was on the confirmed allowlist
 * too, but is deliberately excluded: it is a fixed boolean flag
 * (`vocabulary: "none"`), and exploring "values" for a flag has no meaning a
 * recruiter's message could use -- an owner decision, recorded here rather
 * than silently applied.
 */
export const sourcingExplorableFieldKeys = Object.freeze([
  "current_title",
  "past_title",
  "any_title",
  "headline",
  "skill",
  "education_field_of_study",
  "current_company_industry",
  "past_company_industry",
  "any_company_industry",
  "person_city",
  "person_region",
  "person_country",
  "current_seniority",
  "past_seniority",
  "any_seniority",
  "current_function",
  "past_function",
  "any_function",
] as const satisfies readonly SourcingFieldKey[]);

export type SourcingExplorableFieldKey =
  (typeof sourcingExplorableFieldKeys)[number];

/**
 * `field` spans the whole catalog, not just `sourcingExplorableFieldKeys`:
 * the model may legally name any catalog field, and a non-explorable one is
 * refused by the tool executor as a readable `unsupported_field` status with
 * no provider call, never a schema-level tool-call failure.
 *
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const exploreValuesToolArgumentsSchema = z
  .object({
    field: z.enum(sourcingFieldKeys),
    query: z
      .string()
      .trim()
      .max(maximumExploreQueryLength)
      .refine(isCanonicalWireLiteral, {
        message:
          "A non-null explore query must be trim-stable NFC, control-free, pipe-free, and at most 200 code points.",
      })
      .nullable(),
  })
  .strict();

export type ExploreValuesToolArguments = z.infer<
  typeof exploreValuesToolArgumentsSchema
>;

/**
 * Hand-written strict JSON Schema for the `explore_values` function tool,
 * following `resolveToolJsonSchema`'s conventions: `additionalProperties:
 * false`, every property in `required`, and `query`'s nullability expressed
 * as an OpenAI-strict-compatible `type` union rather than `anyOf`.
 *
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const exploreValuesToolJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    field: { enum: [...sourcingFieldKeys], type: "string" },
    query: {
      maxLength: maximumExploreQueryLength,
      minLength: 1,
      type: ["string", "null"],
    },
  },
  required: ["field", "query"],
  type: "object",
} as const);

/**
 * F11 (PRO-261): the agent's fourth tool, `find_companies(filters, limit)`.
 * One bounded, paid Crust `POST /company/search` call the tool executor may
 * issue at most once per turn (also counted inside F8's shared eight-call
 * cap; zero of the twenty-five-query budget, since it carries no `resolve`-
 * style query list) that turns a *kind* of company ("high-growth startups",
 * "recently funded", "top fintechs") into an explicit, prunable list of real
 * companies -- the tool `resolve` cannot answer, because there is no name to
 * resolve. See `sourcing-company-field-catalog.ts` for the closed field set
 * and the evidence behind it.
 *
 * `limit` is capped at 25, not the adapter's own 50-row ceiling: a returned
 * company becomes a `past_company`/`current_company` filter value, and that
 * filter's `values` array is already bounded to 25 entries
 * (`sourcing-search-spec.ts`'s `maximumFilterValues`) independently of this
 * tool, so 25 is the largest result the model could ever turn into one
 * prunable filter without a spec-schema change.
 *
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const findCompaniesToolName = "find_companies" as const;

export const sourcingChatToolMaximumCompanySearchesPerTurn = 1 as const;
export const sourcingChatFindCompaniesMaximumRows = 25 as const;

const minimumFindCompaniesConditions = 1;
const maximumFindCompaniesConditions = 7;
const maximumFindCompaniesFilterValues = sourcingChatFindCompaniesMaximumRows;
const maximumFindCompaniesFilterValueLength = 200;
/** A numeric or ISO calendar-date bound, both well under this length. */
const maximumFindCompaniesBoundLength = 32;

const findCompaniesFilterValueSchema = z
  .string()
  .trim()
  .min(1)
  .max(maximumFindCompaniesFilterValueLength)
  .refine(isCanonicalWireLiteral, {
    message:
      "A find_companies filter value must be trim-stable NFC, control-free, pipe-free, and at most 200 code points.",
  });

/**
 * Every bound field but `last_fundraise` is a number (`headcount`,
 * `headcount_growth_3m|6m|12m`); `last_fundraise` alone is an ISO calendar
 * date. Rather than add two single-purpose catalog rows or an OpenAI-strict-
 * incompatible `anyOf` to keep one row's bound numeric and another's a date,
 * `min`/`max` carry a bounded wire string for every field, and
 * `packages/application/src/sourcing-company-search-compiler.ts` alone
 * parses it as an integer or an ISO date per the referenced field's own
 * `valueType` -- the same "the model never sees the wire format" boundary
 * `sourcing-field-catalog.ts`'s `providerPath` already draws.
 */
const findCompaniesFilterBoundSchema = z
  .string()
  .trim()
  .min(1)
  .max(maximumFindCompaniesBoundLength)
  .refine(isCanonicalWireLiteral, {
    message:
      "A find_companies filter bound must be trim-stable NFC, control-free, pipe-free, and at most 32 code points.",
  });

export const findCompaniesToolFilterSchema = z
  .object({
    field: z.enum(sourcingCompanyFieldKeys),
    max: findCompaniesFilterBoundSchema.nullable(),
    min: findCompaniesFilterBoundSchema.nullable(),
    values: z
      .array(findCompaniesFilterValueSchema)
      .min(1)
      .max(maximumFindCompaniesFilterValues)
      .nullable(),
  })
  .strict();

export type FindCompaniesToolFilter = z.infer<
  typeof findCompaniesToolFilterSchema
>;

/**
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const findCompaniesToolArgumentsSchema = z
  .object({
    filters: z
      .array(findCompaniesToolFilterSchema)
      .min(minimumFindCompaniesConditions)
      .max(maximumFindCompaniesConditions),
    limit: z.number().int().min(1).max(sourcingChatFindCompaniesMaximumRows),
  })
  .strict();

export type FindCompaniesToolArguments = z.infer<
  typeof findCompaniesToolArgumentsSchema
>;

/**
 * Hand-written strict JSON Schema for the `find_companies` function tool,
 * following `previewPeopleToolJsonSchema`'s and `exploreValuesToolJsonSchema`'s
 * conventions: `additionalProperties: false`, every property in `required`,
 * nullability as a `type` union rather than `anyOf`, no `uniqueItems`.
 *
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const findCompaniesToolJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    filters: {
      items: {
        additionalProperties: false,
        properties: {
          field: { enum: [...sourcingCompanyFieldKeys], type: "string" },
          max: {
            maxLength: maximumFindCompaniesBoundLength,
            minLength: 1,
            type: ["string", "null"],
          },
          min: {
            maxLength: maximumFindCompaniesBoundLength,
            minLength: 1,
            type: ["string", "null"],
          },
          values: {
            items: {
              maxLength: maximumFindCompaniesFilterValueLength,
              minLength: 1,
              type: "string",
            },
            maxItems: maximumFindCompaniesFilterValues,
            minItems: 1,
            type: ["array", "null"],
          },
        },
        required: ["field", "values", "min", "max"],
        type: "object",
      },
      maxItems: maximumFindCompaniesConditions,
      minItems: minimumFindCompaniesConditions,
      type: "array",
    },
    limit: {
      maximum: sourcingChatFindCompaniesMaximumRows,
      minimum: 1,
      type: "integer",
    },
  },
  required: ["filters", "limit"],
  type: "object",
} as const);

/**
 * The search-provider agent's company tool, `company_lookup(query, numResults)`:
 * one company search the tool executor runs on the model's behalf, at most
 * `sourcingChatToolMaximumCompanyLookupsPerTurn` times per turn. It replaces
 * `resolve`, `explore_values`, `preview_people`, `estimate_checklist` and
 * `find_companies`, which stay exported for reading old turns.
 */
export const companyLookupToolName = "company_lookup" as const;

export const sourcingChatToolMaximumCompanyLookupsPerTurn = 10 as const;

const maximumCompanyLookupQueryLength = 200;
const maximumCompanyLookupResults = 10;

export const companyLookupToolArgumentsSchema = z
  .object({
    query: z
      .string()
      .trim()
      .min(1)
      .max(maximumCompanyLookupQueryLength)
      .refine(isCanonicalWireLiteral, {
        message:
          "A company_lookup query must be trim-stable NFC, control-free, pipe-free, and at most 200 code points.",
      }),
    numResults: z.number().int().min(1).max(maximumCompanyLookupResults),
  })
  .strict();

export type CompanyLookupToolArguments = z.infer<
  typeof companyLookupToolArgumentsSchema
>;

/**
 * Hand-written strict JSON Schema for the `company_lookup` function tool,
 * following `resolveToolJsonSchema`'s conventions: `additionalProperties:
 * false`, every property in `required`, no `uniqueItems`.
 */
export const companyLookupToolJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    numResults: {
      maximum: maximumCompanyLookupResults,
      minimum: 1,
      type: "integer",
    },
    query: {
      maxLength: maximumCompanyLookupQueryLength,
      minLength: 1,
      type: "string",
    },
  },
  required: ["query", "numResults"],
  type: "object",
} as const);

/**
 * F12 (PRO-262): the agent's fifth and last tool of milestone C,
 * `web_search`. Unlike `resolve`/`preview_people`/`explore_values`/
 * `find_companies`, it is OpenAI's own **built-in** tool -- the same
 * `{ external_web_access: true, type: "web_search" }` entry
 * `openai-company-brain.ts` sends -- executed server-side inside one OpenAI
 * response rather than routed through this codebase's tool executor. It
 * finds a company *name* on the public web for a fact the Crustdata dataset
 * cannot answer (an accelerator batch, an award list, recent news); every
 * name it yields must still be confirmed by `resolve` before it can become a
 * company id (owner decision, ticket acceptance), so this file declares only
 * its name, per-turn cap and the shape of a consulted source -- there is no
 * argument schema, because the model never calls it with arguments this
 * codebase validates.
 */
export const webSearchToolName = "web_search" as const;

export const sourcingChatToolMaximumWebSearchesPerTurn = 2 as const;
export const sourcingChatMaximumWebSources = 10 as const;

const maximumWebSourceUrlLength = 2_048;
const maximumWebSourceTitleLength = 300;

/**
 * One consulted page, code-normalized (`normalizePublicSourceUrl` in
 * `packages/domain`) before it is ever stored: `https:` only, bounded
 * length, no credentials or fragment, no private/reserved host, never a
 * LinkedIn profile page. Sources are pages the model's built-in search
 * *consulted* (`web_search_call.action.sources`), not a per-claim citation
 * list -- the same distinction `openai-company-brain.ts`'s own
 * `consultedSources` draws (owner decision).
 */
export const sourcingChatWebSourceSchema = z
  .object({
    title: z.string().trim().min(1).max(maximumWebSourceTitleLength).nullable(),
    url: z.url().max(maximumWebSourceUrlLength),
  })
  .strict();

export type SourcingChatWebSource = z.infer<typeof sourcingChatWebSourceSchema>;

export const sourcingChatWebSourcesSchema = z
  .array(sourcingChatWebSourceSchema)
  .max(sourcingChatMaximumWebSources);

/**
 * S4 (PRO-304): the agent's sixth tool, `estimate_checklist(spec)`. One
 * bounded, paid Crust `POST /person/search` sample (a fixed 100-person
 * sample -- an owner decision, so it is not a model argument) the tool
 * executor may issue at most once per turn, only for a checklist spec: it
 * runs the real checklist evaluator (`evaluateSourcingChecklist`,
 * `@provena/application`) over the sample, so the agent (and the Member) sees
 * an honest Match/Near-miss rate and pool size *before* anyone spends credits
 * on a full scan, rather than guessing from the pool filters alone. Company
 * facts for an `employer_definition` requirement or `employer_growth`
 * preference are fetched too, trimmed to a fixed credit ceiling
 * (`sourcingChatEstimateCeilingMilli`) so the estimate itself never spends
 * more than a small, predictable amount.
 *
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const estimateChecklistToolName = "estimate_checklist" as const;

export const sourcingChatEstimateSampleSize = 100 as const;
export const sourcingChatEstimateCeilingMilli = 12_000 as const;
export const sourcingChatEstimatesPerTurn = 1 as const;
/** Conservative milli-credit price of the one people-search sample page,
 * mirroring `claim_sourcing_run_page`'s own unknown-cost pricing rule
 * (`page_size × 30`): 100 × 30 = 3,000. */
export const sourcingChatEstimatePeoplePagePriceMilli = 3_000 as const;
/** Conservative milli-credit price of one company-facts snapshot fetch,
 * mirroring `admit_company_fact_fetch`'s own per-call pricing. */
export const sourcingChatEstimateCompanySnapshotPriceMilli = 30 as const;

/**
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const estimateChecklistToolArgumentsSchema = z
  .object({ spec: sourcingChecklistSpecSchema })
  .strict();

export type EstimateChecklistToolArguments = z.infer<
  typeof estimateChecklistToolArgumentsSchema
>;

/**
 * Hand-written strict JSON Schema for the `estimate_checklist` function tool,
 * reusing `sourcingChecklistSpecJsonSchema`'s own `$defs` and `spec` shape
 * exactly the way `previewPeopleToolJsonSchema` reuses the legacy ones.
 *
 * @deprecated The Crust-era agent tools are replaced by `company_lookup`; removed in release 2.
 */
export const estimateChecklistToolJsonSchema = Object.freeze({
  $defs: sourcingChecklistSpecJsonSchema.$defs,
  additionalProperties: false,
  properties: {
    spec: {
      additionalProperties:
        sourcingChecklistSpecJsonSchema.additionalProperties,
      properties: sourcingChecklistSpecJsonSchema.properties,
      required: sourcingChecklistSpecJsonSchema.required,
      type: sourcingChecklistSpecJsonSchema.type,
    },
  },
  required: ["spec"],
  type: "object",
} as const);

const maximumEstimateRequirementIdLength = 64;
const maximumEstimateRelationLength = 100;
const maximumEstimateRequirements = 12;

const estimateRequirementPassCountSchema = z
  .object({
    id: z.string().min(1).max(maximumEstimateRequirementIdLength),
    passedCount: z.number().int().min(0),
  })
  .strict();

const estimateCompanyFactsCoverageSchema = z
  .object({
    cached: z.number().int().min(0),
    fetched: z.number().int().min(0),
    needed: z.number().int().min(0),
    unfetched: z.number().int().min(0),
  })
  .strict();

/**
 * S4 (PRO-304): the pure projection of a requested scan's page count and
 * credit spend from this estimate's own sample rate, computed for the
 * default `requestedMatchCount` of 50 and persisted alongside the estimate --
 * `projectSourcingChecklistScan` (`@provena/application`) is the same pure
 * function the web Run card calls again for whatever count the CPL actually
 * chooses. `null` exactly when the sample found zero matches, since a rate of
 * zero cannot project a page count.
 */
const estimateProjectionSchema = z
  .object({
    creditsMilli: z.number().int().min(0),
    exceedsPageCap: z.boolean(),
    pages: z.number().int().min(1),
    requestedMatchCount: z.number().int().min(1),
  })
  .strict();

/**
 * The estimate envelope, persisted on the turn (`estimate_json`) and read by
 * the Sourcing tab's chat bubble and Run card alike. Deliberately carries no
 * profile or identity field -- a sample's matches are counted, never shown.
 */
export const sourcingChatTurnEstimateSchema = z
  .object({
    companyCreditsMilli: z.number().int().min(0),
    companyFacts: estimateCompanyFactsCoverageSchema,
    matchCount: z.number().int().min(0),
    nearMissCount: z.number().int().min(0),
    peopleCreditsMilli: z.number().int().min(0),
    projection: estimateProjectionSchema.nullable(),
    requirementPassCounts: z
      .array(estimateRequirementPassCountSchema)
      .max(maximumEstimateRequirements),
    sampleSize: z.number().int().min(1),
    scannedCount: z.number().int().min(0),
    totalCount: z.number().int().min(0).nullable(),
    totalCountRelation: z
      .string()
      .trim()
      .min(1)
      .max(maximumEstimateRelationLength)
      .nullable(),
  })
  .strict();

export type SourcingChatTurnEstimate = z.infer<
  typeof sourcingChatTurnEstimateSchema
>;
