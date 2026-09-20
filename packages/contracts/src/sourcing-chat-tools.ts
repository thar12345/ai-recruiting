import { z } from "zod";

import { isCanonicalWireLiteral } from "./sourcing-search-spec.ts";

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
