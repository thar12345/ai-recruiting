import type { ContactEnrichmentAccountAccess } from "@provena/application";
import {
  crustAccountHttpFailure,
  crustAccountResponseByteLimit,
  parseCrustAccountCapabilityInventory,
  parseCrustAccountCredits,
  projectContactEnrichmentAccountAccess,
  type CrustCapabilityParseResult,
} from "../../crust/account-contract.ts";

export {
  crustAccountHttpFailure,
  crustAccountResponseByteLimit,
  parseCrustAccountCredits,
};
export const crustContactEndpoint = "/person/contact/enrich";

export type CrustAccountParseResult<T> = CrustCapabilityParseResult<T>;

/** Explicit leaf grants are required; a broad parent grant is not proof of status access. */
export function parseCrustAccountPermissions(
  body: unknown,
): CrustAccountParseResult<ContactEnrichmentAccountAccess> {
  const parsed = parseCrustAccountCapabilityInventory(body);
  if (!parsed.ok) return parsed;
  const access = projectContactEnrichmentAccountAccess(parsed.value);
  return access === null
    ? { ok: false, errorCode: "provider_not_entitled" }
    : { ok: true, value: access };
}
