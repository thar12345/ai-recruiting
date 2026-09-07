import type {
  ContactEnrichmentCallContext,
  ContactEnrichmentOutcome,
  ContactEnrichmentPort,
  ContactEnrichmentRequest,
} from "@provena/application";
import {
  crustContactResponseByteLimit,
  interpretCrustContactEnrichmentResponse,
  prepareCrustContactEnrichmentRequest,
  readContactEnrichmentMetadata,
} from "@provena/integrations/outreach/crust/contract";

export type FakeCrustContactResponse =
  | Readonly<{
      kind: "response";
      status: number;
      body: unknown;
      headers?: Record<string, string>;
    }>
  | Readonly<{ kind: "lost_response" }>;

/** Network-free fake sharing the real adapter's strict wire/error/metadata contract. */
export class FakeContactEnrichmentProvider implements ContactEnrichmentPort {
  readonly provider = "crust";
  readonly requests: {
    request: ContactEnrichmentRequest;
    context: ContactEnrichmentCallContext;
  }[] = [];
  readonly dispatches: ContactEnrichmentRequest[] = [];
  #response: FakeCrustContactResponse = {
    kind: "response",
    status: 403,
    body: { error: { type: "permission_error" } },
  };

  constructor(private readonly now: () => number = Date.now) {}

  respondWith(response: FakeCrustContactResponse): void {
    this.#response = response;
  }

  enrich = async (
    request: ContactEnrichmentRequest,
    context: ContactEnrichmentCallContext,
  ): Promise<ContactEnrichmentOutcome> => {
    this.requests.push({ request, context });
    const parsed = prepareCrustContactEnrichmentRequest(request);
    const metadata = readContactEnrichmentMetadata(new Headers(), 0);
    const deadline =
      context.deadline instanceof Date ? context.deadline.getTime() : NaN;
    if (!parsed || !Number.isFinite(deadline)) {
      return {
        outcome: "failed",
        errorCode: "provider_invalid_request",
        dispatched: false,
        metadata,
      };
    }
    if (deadline <= this.now()) {
      return {
        outcome: "failed",
        errorCode: "provider_timeout",
        dispatched: false,
        metadata,
      };
    }
    this.dispatches.push(parsed);
    if (this.#response.kind === "lost_response") {
      return {
        outcome: "ambiguous",
        errorCode: "provider_unavailable",
        dispatched: true,
        metadata,
      };
    }
    let body: unknown;
    try {
      const encoded = JSON.stringify(this.#response.body);
      if (
        typeof encoded === "string" &&
        new TextEncoder().encode(encoded).byteLength <=
          crustContactResponseByteLimit
      ) {
        body = JSON.parse(encoded);
      }
    } catch {
      // Non-JSON synthetic data exercises the same malformed-body result.
    }
    return interpretCrustContactEnrichmentResponse({
      status: this.#response.status,
      headers: new Headers(this.#response.headers),
      body,
      profileUrl: parsed.profileUrl,
    });
  };
}
