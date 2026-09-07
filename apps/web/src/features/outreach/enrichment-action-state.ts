import { parseRetryEnrichmentBatchResult } from "@provena/application";
import { z } from "zod";

/** Match the M4 command's canonical UUID boundary, including refusal of nil/max sentinels. */
export const enrichmentRetryUuidSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
  );
const timestamp = z.string().refine((value) => {
  const time = new Date(value);
  return Number.isFinite(time.valueOf()) && time.toISOString() === value;
});
const requestSchema = z
  .object({
    roleId: enrichmentRetryUuidSchema,
    batchId: enrichmentRetryUuidSchema,
    expectedGeneration: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER - 1),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/u),
  })
  .strict();

/** Retain this exact request until its outcome is known; no action or response creates a replacement key. */
export type EnrichmentRetryRequest = Readonly<z.infer<typeof requestSchema>>;

export const enrichmentRetryErrorCodes = [
  "invalid_request",
  "actor_forbidden",
  "not_found",
  "stale_generation",
  "nothing_to_retry",
  "idempotency_conflict",
] as const;

const stateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("idle") }).strict(),
  z
    .object({
      status: z.literal("error"),
      code: z.enum(enrichmentRetryErrorCodes),
      request: requestSchema.nullable(),
    })
    .strict()
    .refine(
      (value) => value.request !== null || value.code === "invalid_request",
    ),
  z
    .object({ status: z.literal("unconfirmed"), request: requestSchema })
    .strict(),
  z
    .object({
      status: z.literal("waiting"),
      code: z.enum(["retry_after", "batch_in_progress", "recovering"]),
      nextEligibleAt: timestamp.nullable(),
      request: requestSchema,
    })
    .strict()
    .refine(
      (value) =>
        (value.code === "retry_after") === (value.nextEligibleAt !== null),
    ),
  z
    .object({
      status: z.literal("success"),
      request: requestSchema,
      generation: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
      requestOutboxId: enrichmentRetryUuidSchema,
      retriedCount: z.number().int().min(1).max(500),
      replayed: z.boolean(),
    })
    .strict()
    .refine(
      (value) => value.generation === value.request.expectedGeneration + 1,
    ),
]);

export type EnrichmentRetryActionState = Readonly<z.infer<typeof stateSchema>>;

export const idleEnrichmentRetryActionState = Object.freeze({
  status: "idle",
} as const satisfies EnrichmentRetryActionState);

export function parseEnrichmentRetryRequest(
  input: unknown,
): EnrichmentRetryRequest | null {
  const parsed = requestSchema.safeParse(input);
  return parsed.success ? Object.freeze(parsed.data) : null;
}

export function parseEnrichmentRetryActionState(
  input: unknown,
): EnrichmentRetryActionState | null {
  const parsed = stateSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

/** A validated database result names eligibility; pending age or a missing facet never does. */
export function projectEnrichmentRetryResult(
  input: unknown,
  request: EnrichmentRetryRequest,
): EnrichmentRetryActionState {
  const result = parseRetryEnrichmentBatchResult(input);
  if (result === null) return { status: "unconfirmed", request };
  if (result.outcome === "retried" || result.outcome === "replayed") {
    if (result.batchId !== request.batchId)
      return { status: "unconfirmed", request };
    return (
      parseEnrichmentRetryActionState({
        status: "success",
        request,
        generation: result.generation,
        requestOutboxId: result.requestOutboxId,
        retriedCount: result.retriedCount,
        replayed: result.outcome === "replayed",
      }) ?? { status: "unconfirmed", request }
    );
  }
  if (result.outcome === "retry_after")
    return {
      status: "waiting",
      code: "retry_after",
      nextEligibleAt: result.nextEligibleAt,
      request,
    };
  if (result.outcome === "unavailable")
    return {
      status: "waiting",
      code: result.reasonCode,
      nextEligibleAt: null,
      request,
    };
  return { status: "error", code: result.outcome, request };
}
