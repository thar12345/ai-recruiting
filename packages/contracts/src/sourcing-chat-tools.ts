import { z } from "zod";

import {
  sourcingFieldKeys,
  type SourcingFieldKey,
} from "./sourcing-field-catalog.ts";
import {
  isCanonicalWireLiteral,
  sourcingSearchSpecJsonSchema,
  sourcingSearchSpecSchema,
} from "./sourcing-search-spec.ts";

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
export const sourcingChatToolMaximumQueriesPerTurn = 25 as const;

/**
 * F9 (PRO-259): the agent's second tool, `preview_people(spec, sample)`. One
 * small paid `/person/search` call the tool executor issues at most three
 * times per turn (also counted inside the shared eight-call cap above), so
 * the agent can test a draft spec against the real dataset -- how many people
 * match, the provider's own zero-result `remarks`, and a handful of real
 * sample profiles -- and repair it in the same turn rather than guessing.
 */
export const previewPeopleToolName = "preview_people" as const;

export const sourcingChatToolMaximumPreviewsPerTurn = 3 as const;

const minimumPreviewSample = 1;
const maximumPreviewSample = 10;

export const previewPeopleToolArgumentsSchema = z
  .object({
    sample: z
      .number()
      .int()
      .min(minimumPreviewSample)
      .max(maximumPreviewSample),
    spec: sourcingSearchSpecSchema,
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
 * `explore_values(field, query)` with no `scope` argument -- see
 * `docs/plans/sourcing-chat.md`'s F10 row for the recorded evidence and gap.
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
