import { FetchError, RequiredError, ResponseError } from "@instantlyai/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderCallError } from "../../src/outreach/execution.ts";
import { withProviderCall } from "../../src/outreach/instantly/client.ts";
import { createCallTrace } from "../../src/outreach/instantly/telemetry.ts";
import {
  API_KEY,
  assertNoPersonalData,
  context,
  createHarness,
  DEADLINE_MS,
  EMAIL,
  errorFields,
  fixture,
  hangUntilAborted,
  installNetworkGuard,
  jsonResponse,
} from "./support.ts";

installNetworkGuard();

afterEach(() => {
  vi.useRealTimers();
});

describe("HTTP failures", () => {
  it.each([
    [429, "rate_limited", true, "http_4xx"],
    [401, "unauthorized", false, "http_4xx"],
    [403, "unauthorized", false, "http_4xx"],
    [402, "invalid_request", false, "http_4xx"],
    [500, "transient", true, "http_5xx"],
    [503, "transient", true, "http_5xx"],
  ] as const)(
    "maps HTTP %i to a rejected %s outcome",
    async (status, kind, retryable, statusBucket) => {
      const fixedNow = Date.UTC(2026, 8, 2, 12, 0, 0);
      const harness = createHarness(
        () => jsonResponse({ error: "synthetic provider error body" }, status),
        { now: () => fixedNow },
      );

      const outcome = await harness.adapter.readMailboxes(
        { emails: [EMAIL] },
        context({ deadline: new Date(fixedNow + DEADLINE_MS) }),
      );

      expect(outcome).toEqual({
        errorCode: `provider_http_${String(status)}`,
        kind,
        outcome: "rejected",
        retryable,
      });
      assertNoPersonalData("outcome", outcome);
      expect(harness.events).toEqual([
        {
          code: `provider_http_${String(status)}`,
          correlationId: context().correlationId,
          durationBucket: "lt_100ms",
          method: "read_mailboxes",
          outcome: "rejected",
          provider: "instantly",
          statusBucket,
          unknownEnumCount: 0,
        },
      ]);
    },
  );
});

describe("transport failures", () => {
  it("records a fetch that outlives the deadline as ambiguous", async () => {
    vi.useFakeTimers();
    const harness = createHarness(hangUntilAborted);

    const pending = harness.adapter.readMailboxes(
      { emails: [EMAIL] },
      context(),
    );
    await vi.advanceTimersByTimeAsync(DEADLINE_MS + 1);
    const outcome = await pending;

    expect(outcome).toEqual({
      outcome: "ambiguous",
      reasonCode: "provider_call_deadline_exceeded",
    });
    expect(harness.requests[0]?.signal?.aborted).toBe(true);
    expect(harness.events).toEqual([
      expect.objectContaining({
        code: "provider_call_deadline_exceeded",
        durationBucket: "ge_10s",
        outcome: "ambiguous",
        statusBucket: "no_response",
      }),
    ]);
  });

  it("records a socket failure as ambiguous, never as rejected", async () => {
    const harness = createHarness(() => {
      throw new TypeError("fetch failed");
    });

    const outcome = await harness.adapter.readMailboxes(
      { emails: [EMAIL] },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "ambiguous",
      reasonCode: "provider_call_failed_unclassified",
    });
    assertNoPersonalData("outcome", outcome);
  });

  it("does not call the provider when the deadline has already passed", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("plan-details.json")),
    );

    const outcome = await harness.adapter.probe(
      context({ deadline: new Date(Date.now() - 1) }),
    );

    expect(outcome).toEqual({
      outcome: "ambiguous",
      reasonCode: "provider_deadline_expired_before_call",
    });
    expect(harness.requests).toHaveLength(0);
  });
});

describe("malformed bodies", () => {
  it("rejects a body that is not JSON", async () => {
    const harness = createHarness(
      () =>
        new Response("<html>maintenance</html>", {
          headers: { "content-type": "text/html" },
          status: 200,
        }),
    );

    const outcome = await harness.adapter.probe(context());

    expect(outcome).toEqual({
      errorCode: "provider_response_malformed",
      kind: "invalid_request",
      outcome: "rejected",
      retryable: false,
    });
    expect(harness.events).toEqual([
      expect.objectContaining({
        code: "provider_response_malformed",
        outcome: "rejected",
        statusBucket: "http_2xx",
      }),
    ]);
  });

  it("rejects JSON of the wrong shape", async () => {
    const harness = createHarness(() => jsonResponse({ subscriptions: [] }));

    const outcome = await harness.adapter.probe(context());

    expect(outcome).toEqual({
      errorCode: "provider_response_malformed",
      kind: "invalid_request",
      outcome: "rejected",
      retryable: false,
    });
  });
});

describe("withProviderCall", () => {
  async function thrownBy(run: () => Promise<unknown>): Promise<unknown> {
    try {
      await withProviderCall(createCallTrace(), run);
    } catch (error: unknown) {
      return error;
    }
    throw new Error("expected withProviderCall to throw");
  }

  it("classifies a ResponseError from its status and Retry-After", async () => {
    const error = await thrownBy(() => {
      throw new ResponseError(
        jsonResponse({ message: `rate limited for ${EMAIL}` }, 429, {
          "retry-after": "30",
        }),
      );
    });

    expect(error).toBeInstanceOf(ProviderCallError);
    expect(errorFields(error)).toEqual({
      kind: "rate_limited",
      message: "provider_http_429",
      retryAfterMs: 30_000,
      retryable: true,
      status: 429,
    });
    assertNoPersonalData("thrown error", errorFields(error));
  });

  it("classifies a request the SDK refused to send as a definite rejection", async () => {
    const error = await thrownBy(() => {
      throw new RequiredError("email", `Required parameter "email" was null`);
    });

    expect(error).toBeInstanceOf(ProviderCallError);
    expect(errorFields(error)).toEqual({
      kind: "invalid_request",
      message: "provider_request_invalid",
      retryAfterMs: null,
      retryable: false,
      status: null,
    });
    assertNoPersonalData("thrown error", errorFields(error));
  });

  it("rethrows a FetchError so the executor records ambiguity", async () => {
    const cause = new DOMException("This operation was aborted", "AbortError");
    const fetchError = new FetchError(cause, "The request failed");

    const error = await thrownBy(() => {
      throw fetchError;
    });

    expect(error).toBe(fetchError);
  });

  it("keeps a parse failure's fields free of the body it rejected", async () => {
    const trace = createCallTrace();
    const error = await (async () => {
      try {
        await withProviderCall(trace, () => {
          throw new SyntaxError(`Unexpected token < in JSON: ${EMAIL}`);
        });
      } catch (caught: unknown) {
        return caught;
      }
      return null;
    })();

    expect(error).toBeInstanceOf(ProviderCallError);
    expect(errorFields(error)).toEqual({
      kind: "invalid_request",
      message: "provider_response_malformed",
      retryAfterMs: null,
      retryable: false,
      status: null,
    });
    expect(trace.statusBucket).toBe("http_2xx");
    assertNoPersonalData("thrown error", errorFields(error));
  });
});

describe("transport", () => {
  it("uses only the injected fetchApi", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("plan-details.json")),
    );

    await harness.adapter.probe(context());
    await harness.adapter.probe(context());

    expect(harness.requests).toHaveLength(2);
    expect(
      harness.requests.every(
        (request) => request.url.origin === "https://api.instantly.ai",
      ),
    ).toBe(true);
    expect(harness.requests[0]?.headers.get("authorization")).toBe(
      `Bearer ${API_KEY}`,
    );
  });
});
