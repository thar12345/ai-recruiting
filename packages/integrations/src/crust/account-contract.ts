import {
  crustCapabilities,
  crustCapabilityApiVersion,
  crustEndpointPaths,
  crustKnownResponseFields,
  employerFactsAccountRequirementsV1,
  projectContactEnrichmentAccountAccess,
  type ContactEnrichmentDiscoveryErrorCode,
  type CrustAccountCapabilityInventory,
  type CrustCapability,
  type CrustCompanyAccountAccess,
  type CrustCompanyEndpointAccess,
  type CrustEndpointCapability,
  type CrustFieldEvidence,
} from "@provena/application";
import { z } from "zod";

import { crustSearchFieldPath } from "./search-field-aliases.ts";

export const crustAccountResponseByteLimit = 262_144;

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
  api_version: z.literal(crustCapabilityApiVersion),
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

export type CrustCapabilityParseResult<T> =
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

function unavailableFields(): readonly CrustFieldEvidence[] {
  return Object.freeze(
    crustKnownResponseFields.map((known) =>
      Object.freeze({ field: known, availability: "unknown" as const }),
    ),
  );
}

function evidenceFor(
  capability: CrustCapability,
  enabled: readonly string[],
  disabled: readonly string[],
): readonly CrustFieldEvidence[] {
  return Object.freeze(
    crustKnownResponseFields.map((known) => {
      const wirePath =
        capability === "search" ? crustSearchFieldPath(known) : known;
      const denied = disabled.some(
        (path) =>
          known === path ||
          known.startsWith(`${path}.`) ||
          wirePath === path ||
          wirePath.startsWith(`${path}.`),
      );
      return Object.freeze({
        field: known,
        availability: denied
          ? ("disabled" as const)
          : enabled.includes(wirePath)
            ? ("enabled" as const)
            : ("unknown" as const),
      });
    }),
  );
}

function endpointCapability(
  capability: CrustCapability,
  endpoint:
    | Readonly<{
        status: "enabled" | "disabled";
        effective_rate_limit_rpm: number | null;
        fields?:
          | Readonly<{
              enabled: readonly string[];
              disabled: readonly string[];
            }>
          | undefined;
      }>
    | undefined,
): CrustEndpointCapability {
  const path = crustEndpointPaths[capability];
  return Object.freeze({
    capability,
    path,
    access:
      endpoint === undefined
        ? "unknown"
        : endpoint.status === "enabled"
          ? "granted"
          : "denied",
    effectiveRateLimitRpm: endpoint?.effective_rate_limit_rpm ?? null,
    fields:
      endpoint?.fields === undefined
        ? unavailableFields()
        : evidenceFor(
            capability,
            endpoint.fields.enabled,
            endpoint.fields.disabled,
          ),
  });
}

/**
 * Parses the bounded account inventory and retains only the reviewed endpoint
 * and response-field registry. Unknown provider fields never cross this seam.
 */
export function parseCrustAccountCapabilityInventory(
  body: unknown,
): CrustCapabilityParseResult<CrustAccountCapabilityInventory> {
  const parsed = permissions.safeParse(body);
  if (!parsed.success)
    return { ok: false, errorCode: "provider_response_malformed" };
  const seen = new Set<string>();
  for (const endpoint of parsed.data.endpoints) {
    if (seen.has(endpoint.path))
      return { ok: false, errorCode: "provider_response_malformed" };
    seen.add(endpoint.path);
  }
  const byCapability = Object.fromEntries(
    crustCapabilities.map((capability) => [
      capability,
      parsed.data.endpoints.find(
        (endpoint) => endpoint.path === crustEndpointPaths[capability],
      ),
    ]),
  ) as Readonly<
    Record<CrustCapability, (typeof parsed.data.endpoints)[number] | undefined>
  >;
  return {
    ok: true,
    value: Object.freeze({
      apiVersion: crustCapabilityApiVersion,
      tokenLimitRpm: parsed.data.token_limit_rpm,
      endpoints: Object.freeze({
        search: endpointCapability("search", byCapability.search),
        profileEnrich: endpointCapability(
          "profile_enrich",
          byCapability.profile_enrich,
        ),
        contactEnrichment: endpointCapability(
          "contact_enrichment",
          byCapability.contact_enrichment,
        ),
      }),
    }),
  };
}

/**
 * Company endpoint grants for employer facts, from the same inventory body. A
 * required field counts only when it is listed enabled and no disabled path
 * covers it; an absent row is unknown, never granted.
 */
export function parseCrustCompanyEndpointGrants(
  body: unknown,
): CrustCapabilityParseResult<CrustCompanyAccountAccess> {
  const parsed = permissions.safeParse(body);
  if (!parsed.success)
    return { ok: false, errorCode: "provider_response_malformed" };
  const grant = (
    requirement: (typeof employerFactsAccountRequirementsV1)[keyof typeof employerFactsAccountRequirementsV1],
  ): CrustCompanyEndpointAccess | null => {
    const rows = parsed.data.endpoints.filter(
      (endpoint) => endpoint.path === requirement.path,
    );
    if (rows.length > 1) return null;
    const row = rows[0];
    if (row === undefined)
      return Object.freeze({
        access: "unknown",
        effectiveRateLimitRpm: null,
        requiredFieldsEnabled: false,
      });
    const enabled = row.fields?.enabled ?? [];
    const disabled = row.fields?.disabled ?? [];
    return Object.freeze({
      access: row.status === "enabled" ? "granted" : "denied",
      effectiveRateLimitRpm: row.effective_rate_limit_rpm,
      requiredFieldsEnabled: requirement.responseFields.every(
        (field) =>
          enabled.includes(field) &&
          !disabled.some(
            (path) => field === path || field.startsWith(`${path}.`),
          ),
      ),
    });
  };
  const search = grant(employerFactsAccountRequirementsV1.search);
  const enrich = grant(employerFactsAccountRequirementsV1.enrich);
  return search === null || enrich === null
    ? { ok: false, errorCode: "provider_response_malformed" }
    : { ok: true, value: Object.freeze({ search, enrich }) };
}

export type CrustCompanyHistoryEndpointAccess =
  "granted" | "denied" | "unknown";

export type CrustCompanyHistoryEndpointGrants = Readonly<{
  identify: CrustCompanyHistoryEndpointAccess;
  enrich: CrustCompanyHistoryEndpointAccess;
}>;

/**
 * The two company endpoints the headcount-history probe needs. A row counts as
 * granted only when its status is `enabled`; an absent row is unknown, never
 * granted, and a repeated row is malformed.
 */
export function parseCrustCompanyHistoryEndpointGrants(
  body: unknown,
): CrustCapabilityParseResult<CrustCompanyHistoryEndpointGrants> {
  const parsed = permissions.safeParse(body);
  if (!parsed.success)
    return { ok: false, errorCode: "provider_response_malformed" };
  const access = (path: string): CrustCompanyHistoryEndpointAccess | null => {
    const rows = parsed.data.endpoints.filter(
      (endpoint) => endpoint.path === path,
    );
    if (rows.length > 1) return null;
    const row = rows[0];
    if (row === undefined) return "unknown";
    return row.status === "enabled" ? "granted" : "denied";
  };
  const identify = access("/company/identify");
  const enrich = access("/company/enrich");
  return identify === null || enrich === null
    ? { ok: false, errorCode: "provider_response_malformed" }
    : { ok: true, value: Object.freeze({ identify, enrich }) };
}

/** Compatibility projection for B's exact contact admission contract. */
export { projectContactEnrichmentAccountAccess };

export function parseCrustAccountCredits(
  body: unknown,
): CrustCapabilityParseResult<number | null> {
  const parsed = credits.safeParse(body);
  if (!parsed.success)
    return { ok: false, errorCode: "provider_response_malformed" };
  return { ok: true, value: parsed.data.account.credits ?? null };
}
