import type {
  ContactEnrichmentDiscoveryErrorCode,
  CrustAccountCapabilityInventory,
  CrustCapabilityDiscoveryEndpoint,
  CrustCapabilityDiscoveryContext,
  CrustCapabilityDiscoveryOutcome,
  CrustCapabilityDiscoveryPort,
  CrustCapabilityDiscoveryReceipt,
} from "@provena/application";
import {
  crustAccountHttpFailure,
  crustAccountResponseByteLimit,
  parseCrustAccountCapabilityInventory,
  parseCrustAccountCredits,
} from "@provena/integrations/crust/account-contract";
import { readEnforcedContactEnrichmentMetadata } from "@provena/integrations/outreach/crust/contract";

import type { FakeCrustContactResponse } from "./contact-enrichment-fake.ts";

/** Synthetic full-account wire fixture parsed through the production contract. */
export class FakeCrustCapabilityDiscovery implements CrustCapabilityDiscoveryPort {
  readonly provider = "crust";
  readonly dispatches: CrustCapabilityDiscoveryEndpoint[] = [];
  #responses: Record<
    CrustCapabilityDiscoveryEndpoint,
    FakeCrustContactResponse
  > = {
    permissions: {
      kind: "response",
      status: 200,
      body: {
        api_version: "2025-11-01",
        token_limit_rpm: null,
        endpoints: [
          {
            path: "/person/search",
            status: "enabled",
            effective_rate_limit_rpm: 30,
            fields: {
              enabled: [
                "crustdata_person_id",
                "basic_profile.name",
                "basic_profile.headline",
                "basic_profile.current_title",
                "basic_profile.location",
                "basic_profile.profile_picture_permalink",
                "social_handles.professional_network_identifier.profile_url",
                "experience.employment_details.current",
                "experience.employment_details.past",
                "education.schools",
              ],
              disabled: [],
            },
          },
          {
            path: "/person/enrich",
            status: "enabled",
            effective_rate_limit_rpm: 15,
            fields: { enabled: [], disabled: [] },
          },
          {
            path: "/person/contact/enrich",
            status: "enabled",
            effective_rate_limit_rpm: 10,
            fields: {
              enabled: [
                "contact.personal_emails.email",
                "contact.personal_emails.status",
              ],
              disabled: [],
            },
          },
        ],
      },
    },
    credits: {
      kind: "response",
      status: 200,
      body: { account: { credits: null } },
    },
  };

  constructor(private readonly now: () => number = Date.now) {}

  respondWith(
    endpoint: CrustCapabilityDiscoveryEndpoint,
    response: FakeCrustContactResponse,
  ): void {
    this.#responses[endpoint] = response;
  }

  discover = async (
    context: CrustCapabilityDiscoveryContext,
  ): Promise<CrustCapabilityDiscoveryOutcome> => {
    const receipts: CrustCapabilityDiscoveryReceipt[] = [];
    let observedInventory: CrustAccountCapabilityInventory | null = null;
    let creditsRemaining: number | null = null;
    const failed = (
      errorCode: ContactEnrichmentDiscoveryErrorCode,
    ): CrustCapabilityDiscoveryOutcome => ({
      outcome: "failed",
      errorCode,
      observedInventory,
      creditsRemaining,
      receipts,
    });
    const deadline =
      context.deadline instanceof Date ? context.deadline.getTime() : NaN;
    if (!Number.isFinite(deadline)) return failed("provider_invalid_request");
    if (deadline <= this.now()) return failed("provider_timeout");
    const read = (endpoint: CrustCapabilityDiscoveryEndpoint) => {
      this.dispatches.push(endpoint);
      const response = this.#responses[endpoint];
      const metadata = readEnforcedContactEnrichmentMetadata(
        new Headers(
          response.kind === "response" ? response.headers : undefined,
        ),
        response.kind === "response" ? response.status : 0,
        0,
      );
      receipts.push({
        endpoint,
        httpStatus: response.kind === "response" ? response.status : null,
        metadata,
      });
      if (response.kind === "lost_response")
        return {
          ok: false as const,
          errorCode: "provider_unavailable" as const,
        };
      if (metadata.creditsUsed !== null && metadata.creditsUsed > 0)
        return {
          ok: false as const,
          errorCode: "provider_discovery_billed" as const,
        };
      let body: unknown;
      try {
        const encoded = JSON.stringify(response.body);
        if (
          typeof encoded === "string" &&
          new TextEncoder().encode(encoded).byteLength <=
            crustAccountResponseByteLimit
        )
          body = JSON.parse(encoded);
      } catch {
        /* Non-JSON fake data is malformed just like a decoded HTTP body. */
      }
      const errorCode = crustAccountHttpFailure(response.status, body);
      return errorCode
        ? { ok: false as const, errorCode }
        : { ok: true as const, body };
    };
    const permissionsResponse = read("permissions");
    if (!permissionsResponse.ok) return failed(permissionsResponse.errorCode);
    const permissions = parseCrustAccountCapabilityInventory(
      permissionsResponse.body,
    );
    if (!permissions.ok) return failed(permissions.errorCode);
    observedInventory = permissions.value;
    const creditsResponse = read("credits");
    if (!creditsResponse.ok) return failed(creditsResponse.errorCode);
    const credits = parseCrustAccountCredits(creditsResponse.body);
    if (!credits.ok) return failed(credits.errorCode);
    creditsRemaining = credits.value;
    if (creditsRemaining === 0) return failed("provider_credits_exhausted");
    return {
      outcome: "available",
      value: { inventory: permissions.value, creditsRemaining },
      receipts,
    };
  };
}
