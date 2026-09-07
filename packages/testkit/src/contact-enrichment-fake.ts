import type {
  ContactEnrichmentCallContext,
  ContactEnrichmentOutcome,
  ContactEnrichmentPort,
  ContactEnrichmentRequest,
} from "@provena/application";
import { createCrustContactEnrichment } from "@provena/integrations/outreach/crust";

export type FakeCrustContactResponse =
  | Readonly<{
      kind: "response";
      status: number;
      body: unknown;
      headers?: Record<string, string>;
    }>
  | Readonly<{ kind: "lost_response" }>;

/** Synthetic wire responses go through the real strict adapter, never bypass its parser. */
export class FakeContactEnrichmentProvider implements ContactEnrichmentPort {
  readonly provider = "crust";
  readonly requests: {
    request: ContactEnrichmentRequest;
    context: ContactEnrichmentCallContext;
  }[] = [];
  readonly dispatches: { input: string; init: RequestInit | undefined }[] = [];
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
    return createCrustContactEnrichment({
      apiKey: "synthetic-test-key",
      now: this.now,
      random: () => 0,
      fetchApi: async (input, init) => {
        this.dispatches.push({ input: String(input), init });
        if (this.#response.kind === "lost_response")
          throw new TypeError("synthetic connection reset");
        return new Response(JSON.stringify(this.#response.body), {
          status: this.#response.status,
          headers: {
            "content-type": "application/json",
            ...this.#response.headers,
          },
        });
      },
    }).enrich(request, context);
  };
}
