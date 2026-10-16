import type {
  ContactEnrichmentAccountAccess,
  ContactEnrichmentDiscoveryContext,
  ContactEnrichmentDiscoveryEndpoint,
  ContactEnrichmentDiscoveryErrorCode,
  ContactEnrichmentDiscoveryOutcome,
  ContactEnrichmentDiscoveryPort,
  ContactEnrichmentDiscoveryReceipt,
} from "@provena/application";
import {
  crustAccountResponseByteLimit,
  crustAccountHttpFailure,
  parseCrustAccountPermissions,
  parseCrustAccountCredits,
} from "@provena/integrations/outreach/crust/account-contract";
import { readEnforcedContactEnrichmentMetadata } from "@provena/integrations/outreach/crust/contract";
import type { FakeCrustContactResponse } from "./contact-enrichment-fake.ts";

/** Synthetic wire fixtures, parsed by the same strict contract as real discovery. */
export class FakeContactEnrichmentDiscovery implements ContactEnrichmentDiscoveryPort {
  readonly provider = "crust";
  readonly dispatches: ContactEnrichmentDiscoveryEndpoint[] = [];
  #responses: Record<
    ContactEnrichmentDiscoveryEndpoint,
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
            path: "/person/contact/enrich",
            category: "Person",
            status: "disabled",
            effective_rate_limit_rpm: null,
            fields: {
              enabled: [],
              disabled: [
                "contact.personal_emails.email",
                "contact.personal_emails.status",
              ],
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
    endpoint: ContactEnrichmentDiscoveryEndpoint,
    response: FakeCrustContactResponse,
  ): void {
    this.#responses[endpoint] = response;
  }

  discover = async (
    context: ContactEnrichmentDiscoveryContext,
  ): Promise<ContactEnrichmentDiscoveryOutcome> => {
    const receipts: ContactEnrichmentDiscoveryReceipt[] = [];
    let observedAccess: ContactEnrichmentAccountAccess | null = null;
    let creditsRemaining: number | null = null;
    const failed = (
      errorCode: ContactEnrichmentDiscoveryErrorCode,
    ): ContactEnrichmentDiscoveryOutcome => ({
      outcome: "failed",
      errorCode,
      observedAccess,
      creditsRemaining,
      receipts,
    });
    const deadline =
      context.deadline instanceof Date ? context.deadline.getTime() : NaN;
    if (!Number.isFinite(deadline)) return failed("provider_invalid_request");
    if (deadline <= this.now()) return failed("provider_timeout");
    const read = (endpoint: ContactEnrichmentDiscoveryEndpoint) => {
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
    const permissions = parseCrustAccountPermissions(permissionsResponse.body);
    if (!permissions.ok) return failed(permissions.errorCode);
    observedAccess = permissions.value;
    const creditsResponse = read("credits");
    if (!creditsResponse.ok) return failed(creditsResponse.errorCode);
    const credits = parseCrustAccountCredits(creditsResponse.body);
    if (!credits.ok) return failed(credits.errorCode);
    creditsRemaining = credits.value;
    if (creditsRemaining === 0) return failed("provider_credits_exhausted");
    return {
      outcome: "available",
      value: { ...permissions.value, creditsRemaining: credits.value },
      receipts,
    };
  };
}
