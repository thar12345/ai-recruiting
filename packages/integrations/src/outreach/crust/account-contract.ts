import type {
  ContactEnrichmentAccountAccess,
  ContactEnrichmentDiscoveryErrorCode,
} from "@provena/application";
import { z } from "zod";

export const crustAccountResponseByteLimit = 262_144;
export const crustContactEndpoint = "/person/contact/enrich";
const requiredEmail = "contact.personal_emails.email";
const requiredStatus = "contact.personal_emails.status";
const rate = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable();
const field = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*$/);
const fields = z.object({
  enabled: z.array(field).max(4096),
  disabled: z.array(field).max(4096),
});
const permissions = z.object({
  api_version: z.literal("2025-11-01"),
  token_limit_rpm: rate,
  endpoints: z
    .array(
      z.object({
        path: z.string().min(1).max(256),
        status: z.enum(["enabled", "disabled"]),
        effective_rate_limit_rpm: rate,
        fields: fields.optional(),
      }),
    )
    .max(128),
});
const credits = z.object({
  account: z.object({
    credits: z.number().min(0).max(Number.MAX_SAFE_INTEGER).nullish(),
  }),
});
const insufficientCredits = z.object({
  error: z.object({ type: z.literal("insufficient_credits") }),
});

export type CrustAccountParseResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; errorCode: ContactEnrichmentDiscoveryErrorCode }>;

/** Status/type only: never interpret an error's potentially sensitive prose. */
export function crustAccountHttpFailure(
  status: number,
  body: unknown,
): ContactEnrichmentDiscoveryErrorCode | null {
  if (!Number.isInteger(status) || status < 100 || status > 599)
    return "provider_response_malformed";
  if (status >= 200 && status < 300) return null;
  switch (status) {
    case 400:
      return "provider_invalid_request";
    case 401:
      return "provider_authentication_failed";
    case 402:
      return "provider_credits_exhausted";
    case 403:
      return insufficientCredits.safeParse(body).success
        ? "provider_credits_exhausted"
        : "provider_not_entitled";
    case 429:
      return "provider_rate_limited";
    default:
      return status >= 500
        ? "provider_unavailable"
        : "provider_response_malformed";
  }
}

/** Explicit leaf grants are required; a broad parent grant is not proof of status access. */
export function parseCrustAccountPermissions(
  body: unknown,
): CrustAccountParseResult<ContactEnrichmentAccountAccess> {
  const parsed = permissions.safeParse(body);
  if (!parsed.success)
    return { ok: false, errorCode: "provider_response_malformed" };
  const matching = parsed.data.endpoints.filter(
    (entry) => entry.path === crustContactEndpoint,
  );
  if (matching.length > 1)
    return { ok: false, errorCode: "provider_response_malformed" };
  const endpoint = matching[0];
  if (!endpoint || endpoint.status !== "enabled" || !endpoint.fields)
    return { ok: false, errorCode: "provider_not_entitled" };
  const granted = endpoint.fields.enabled;
  const denied = endpoint.fields.disabled;
  if (
    [requiredEmail, requiredStatus].some(
      (required) =>
        !granted.includes(required) ||
        denied.some(
          (path) => required === path || required.startsWith(`${path}.`),
        ),
    )
  )
    return { ok: false, errorCode: "provider_not_entitled" };
  return {
    ok: true,
    value: Object.freeze({
      personalEmailGranted: true,
      personalEmailStatusGranted: true,
      effectiveRateLimitRpm: endpoint.effective_rate_limit_rpm,
      tokenLimitRpm: parsed.data.token_limit_rpm,
    }),
  };
}

export function parseCrustAccountCredits(
  body: unknown,
): CrustAccountParseResult<number | null> {
  const parsed = credits.safeParse(body);
  if (!parsed.success)
    return { ok: false, errorCode: "provider_response_malformed" };
  const value = parsed.data.account.credits ?? null;
  return { ok: true, value };
}
