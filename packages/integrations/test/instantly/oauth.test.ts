import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createInstantlyMailboxOAuth,
  unavailableMailboxOAuth,
  type InstantlyMailboxOAuthTelemetryEvent,
} from "../../src/outreach/instantly/index.ts";
import {
  API_KEY,
  EMAIL,
  assertNoPersonalData,
  context as providerContext,
  createFakeFetch,
  fixture,
  fixtureWith,
  installNetworkGuard,
  jsonResponse,
  type FakeRoute,
} from "./support.ts";

// Synthetic fixtures from Instantly's OAuth documentation, 2026-11-12.
// These tests establish parsing and transport safety, not live account behavior.
const NOW = new Date("2026-11-12T12:00:00.000Z");
const SESSION = { sessionId: "synthetic-session" };
const WORKSPACE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const context = (...args: Parameters<typeof providerContext>) => ({
  ...providerContext(...args),
  providerWorkspaceId: WORKSPACE,
});
function createMailboxFetch(route: FakeRoute) {
  return createFakeFetch((request) =>
    request.url.pathname === "/api/v2/workspaces/current"
      ? jsonResponse({ id: WORKSPACE })
      : route(request),
  );
}

installNetworkGuard();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

function harness(route: FakeRoute) {
  const { fetchApi, requests } = createMailboxFetch(route);
  const events: InstantlyMailboxOAuthTelemetryEvent[] = [];
  const redirects: (string | undefined)[] = [];
  const adapter = createInstantlyMailboxOAuth({
    apiKey: API_KEY,
    executionEnabled: true,
    fetchApi: (input, init) => {
      redirects.push(init?.redirect);
      return fetchApi(input, init);
    },
    telemetry: {
      record: (event) => {
        assertNoPersonalData("OAuth telemetry", event);
        events.push(event);
      },
    },
  });
  return { adapter, events, redirects, requests };
}

describe("Google mailbox OAuth", () => {
  it.each(["", "malformed"])(
    "rejects an invalid workspace binding %s before network",
    async (providerWorkspaceId) => {
      const { createInstantlyMailboxDisconnect } =
        await import("../../src/outreach/instantly/index.ts");
      const fetchApi = vi.fn<typeof fetch>();
      const options = {
        apiKey: API_KEY,
        executionEnabled: true,
        fetchApi,
        telemetry: { record: vi.fn() },
      };
      const oauth = createInstantlyMailboxOAuth(options);
      const invalidContext = { ...context(), providerWorkspaceId };
      expect((await oauth.initializeGoogle(invalidContext)).outcome).toBe(
        "rejected",
      );
      expect((await oauth.consumeStatus(SESSION, invalidContext)).outcome).toBe(
        "rejected",
      );
      expect(
        (
          await createInstantlyMailboxDisconnect(options).disconnectMailbox(
            EMAIL,
            invalidContext,
          )
        ).outcome,
      ).toBe("rejected");
      expect(fetchApi).not.toHaveBeenCalled();
    },
  );
  it.each(["initialize", "poll", "disconnect"] as const)(
    "refuses %s when the configured credential belongs to another workspace",
    async (operation) => {
      const { createInstantlyMailboxDisconnect } =
        await import("../../src/outreach/instantly/index.ts");
      const { fetchApi, requests } = createFakeFetch(() =>
        jsonResponse({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }),
      );
      const options = {
        apiKey: API_KEY,
        executionEnabled: true,
        fetchApi,
        telemetry: { record: vi.fn() },
      };
      const oauth = createInstantlyMailboxOAuth(options);
      const result =
        operation === "initialize"
          ? await oauth.initializeGoogle(context())
          : operation === "poll"
            ? await oauth.consumeStatus(SESSION, context())
            : await createInstantlyMailboxDisconnect(options).disconnectMailbox(
                EMAIL,
                context(),
              );
      expect(result).toMatchObject({
        outcome: "rejected",
        errorCode: "provider_workspace_mismatch",
        retryable: false,
      });
      expect(requests).toHaveLength(1);
      expect(requests[0]?.url.pathname).toBe("/api/v2/workspaces/current");
      expect(requests[0]?.method).toBe("GET");
      expect(requests[0]?.headers.get("authorization")).toBe(
        `Bearer ${API_KEY}`,
      );
    },
  );
  it.each([{}, { id: "invalid" }, null, 401, 404, 503])(
    "never deletes an account after unreadable workspace identity: %j",
    async (body) => {
      const { createInstantlyMailboxDisconnect } =
        await import("../../src/outreach/instantly/index.ts");
      const { fetchApi, requests } = createFakeFetch(() =>
        typeof body === "number" ? jsonResponse({}, body) : jsonResponse(body),
      );
      const adapter = createInstantlyMailboxDisconnect({
        apiKey: API_KEY,
        executionEnabled: true,
        fetchApi,
        telemetry: { record: vi.fn() },
      });
      expect(await adapter.disconnectMailbox(EMAIL, context())).toMatchObject({
        outcome: "rejected",
        errorCode: "provider_workspace_unconfirmed",
        retryable: false,
      });
      expect(requests).toHaveLength(1);
      expect(requests.every((request) => request.method === "GET")).toBe(true);
    },
  );
  it("initializes once through the SDK with redirects disabled", async () => {
    const h = harness(() =>
      jsonResponse(fixture("oauth-init-documented.json")),
    );
    const result = await h.adapter.initializeGoogle(context());
    expect(result).toEqual({
      outcome: "accepted",
      value: {
        authorizationUrl:
          "https://accounts.google.com/o/oauth2/v2/auth?client_id=synthetic-client&state=synthetic-state",
        expiresAt: new Date("2026-11-12T12:10:00.000Z"),
        sessionId: SESSION.sessionId,
      },
    });
    expect(h.requests).toHaveLength(2);
    expect(h.requests[1]?.url.pathname).toBe("/api/v2/oauth/google/init");
    expect(h.requests[1]?.method).toBe("POST");
    expect(h.requests[1]?.headers.get("authorization")).toBe(
      `Bearer ${API_KEY}`,
    );
    expect(h.redirects).toEqual(["error", "error"]);
    expect(h.events).toHaveLength(1);
    expect(h.events[0]).toMatchObject({
      method: "initialize_google_oauth",
      outcome: "accepted",
      statusBucket: "http_2xx",
    });
  });

  it.each(["/o/oauth2/auth", "/o/oauth2/v2/auth"])(
    "accepts the documented Google authorization path %s",
    async (path) => {
      const h = harness(() =>
        jsonResponse(
          fixtureWith("oauth-init-documented.json", {
            auth_url: `https://accounts.google.com${path}?state=synthetic-state`,
          }),
        ),
      );
      expect((await h.adapter.initializeGoogle(context())).outcome).toBe(
        "accepted",
      );
    },
  );

  it.each([
    "http://accounts.google.com/o/oauth2/auth",
    "https://accounts.google.com.example.invalid/o/oauth2/auth",
    "https://example.invalid/o/oauth2/auth",
    "https://user@accounts.google.com/o/oauth2/auth",
    "https://accounts.google.com/o/oauth2/auth#fragment",
    "https://accounts.google.com:444/o/oauth2/auth",
    "https://accounts.google.com/redirect",
    "javascript:alert(1)",
  ])("does not expose an unsafe authorization URL %s", async (auth_url) => {
    const h = harness(() =>
      jsonResponse(fixtureWith("oauth-init-documented.json", { auth_url })),
    );
    expect((await h.adapter.initializeGoogle(context())).outcome).toBe(
      "ambiguous",
    );
    expect(h.requests).toHaveLength(2);
  });

  it.each([
    { session_id: "" },
    { session_id: "../other" },
    { expires_at: "invalid" },
    { expires_at: NOW.toISOString() },
    { auth_url: 123 },
  ])("keeps a malformed creation response ambiguous: %j", async (overrides) => {
    const h = harness(() =>
      jsonResponse(fixtureWith("oauth-init-documented.json", overrides)),
    );
    expect((await h.adapter.initializeGoogle(context())).outcome).toBe(
      "ambiguous",
    );
  });

  it("projects terminal success and treats the next missing status as ambiguous", async () => {
    let calls = 0;
    const h = harness(() =>
      ++calls === 1
        ? jsonResponse(fixture("oauth-success-documented.json"))
        : jsonResponse({}, 404),
    );
    expect(await h.adapter.consumeStatus(SESSION, context())).toEqual({
      outcome: "accepted",
      value: { email: EMAIL, status: "connected" },
    });
    expect(h.requests[1]?.method).toBe("GET");
    expect(h.requests[1]?.url.pathname).toBe(
      "/api/v2/oauth/session/status/synthetic-session",
    );
    expect(await h.adapter.consumeStatus(SESSION, context())).toMatchObject({
      outcome: "ambiguous",
    });
    expect(h.requests).toHaveLength(4);
    expect(JSON.stringify(h.events)).not.toContain(EMAIL);
    expect(JSON.stringify(h.events)).not.toContain(SESSION.sessionId);
  });

  it.each(["pending", "expired"])("projects %s status", async (status) => {
    const h = harness(() => jsonResponse({ status, unexpected: EMAIL }));
    expect(await h.adapter.consumeStatus(SESSION, context())).toEqual({
      outcome: "accepted",
      value: { status },
    });
  });

  it("preserves a consumed terminal result when telemetry throws", async () => {
    let calls = 0;
    const { fetchApi, requests } = createMailboxFetch(() =>
      ++calls === 1
        ? jsonResponse(fixture("oauth-success-documented.json"))
        : jsonResponse({}, 404),
    );
    const record = vi.fn(() => {
      throw new Error("telemetry_unavailable");
    });
    const adapter = createInstantlyMailboxOAuth({
      apiKey: API_KEY,
      executionEnabled: true,
      fetchApi,
      telemetry: { record },
    });

    await expect(adapter.consumeStatus(SESSION, context())).resolves.toEqual({
      outcome: "accepted",
      value: { email: EMAIL, status: "connected" },
    });
    expect(record).toHaveBeenCalledOnce();
    expect(requests).toHaveLength(2);
    await expect(
      adapter.consumeStatus(SESSION, context()),
    ).resolves.toMatchObject({
      outcome: "ambiguous",
    });
    expect(requests).toHaveLength(4);
  });

  it.each([
    ["access_denied", "access_denied"],
    ["account_exists", "account_exists"],
    ["expired", "expired"],
    ["server_error", "provider_error"],
    [EMAIL, "unknown"],
  ])("maps %s without exposing provider prose", async (error, reason) => {
    const h = harness(() =>
      jsonResponse(
        fixtureWith("oauth-error-documented.json", {
          error,
          error_description: EMAIL,
        }),
      ),
    );
    expect(await h.adapter.consumeStatus(SESSION, context())).toEqual({
      outcome: "accepted",
      value: { reason, status: "failed" },
    });
  });

  it.each([
    null,
    {},
    { status: "unknown" },
    { status: "success", email: "invalid" },
    { status: "error", error: "" },
  ])("keeps malformed terminal status ambiguous: %j", async (body) => {
    const h = harness(() => jsonResponse(body));
    expect((await h.adapter.consumeStatus(SESSION, context())).outcome).toBe(
      "ambiguous",
    );
  });

  it.each(["", "../other", "a/b", "a?b", EMAIL, "x".repeat(201)])(
    "refuses an invalid session identifier before dispatch",
    async (sessionId) => {
      const h = harness(() => jsonResponse({ status: "pending" }));
      expect(
        await h.adapter.consumeStatus({ sessionId }, context()),
      ).toMatchObject({
        errorCode: "provider_request_invalid",
        outcome: "rejected",
        retryable: false,
      });
      expect(h.requests).toHaveLength(0);
    },
  );

  it.each([400, 401, 403, 409])(
    "classifies HTTP %i without retry",
    async (status) => {
      const h = harness(() => jsonResponse({ error: EMAIL }, status));
      expect(await h.adapter.initializeGoogle(context())).toMatchObject({
        errorCode: `provider_http_${String(status)}`,
        outcome: "rejected",
        retryable: false,
      });
      expect(h.requests).toHaveLength(2);
    },
  );

  it.each([408, 500, 502, 503])(
    "keeps HTTP %i ambiguous for both calls",
    async (status) => {
      const h = harness(() => jsonResponse({ error: EMAIL }, status));
      expect((await h.adapter.initializeGoogle(context())).outcome).toBe(
        "ambiguous",
      );
      expect((await h.adapter.consumeStatus(SESSION, context())).outcome).toBe(
        "ambiguous",
      );
      expect(h.requests).toHaveLength(4);
    },
  );

  it.each([
    ["7", 7000],
    ["Thu, 12 Nov 2026 12:00:05 GMT", 5000],
    ["invalid", null],
  ])(
    "preserves safe retry guidance for %s without retrying",
    async (header, retryAfterMs) => {
      const h = harness(() =>
        jsonResponse({}, 429, { "retry-after": String(header) }),
      );
      expect(await h.adapter.initializeGoogle(context())).toMatchObject({
        outcome: "rejected",
        kind: "rate_limited",
        retryAfterMs,
        retryable: true,
      });
      expect(h.requests).toHaveLength(2);
    },
  );

  it("redacts transport exceptions and does not retry", async () => {
    const h = harness(() => {
      throw new Error(EMAIL);
    });
    const result = await h.adapter.initializeGoogle(context());
    expect(result.outcome).toBe("ambiguous");
    expect(JSON.stringify(result)).not.toContain(EMAIL);
    expect(h.requests).toHaveLength(2);
  });

  it.each([
    () => new Response("{"),
    () => new Response(new Uint8Array([0xff])),
    () => new Response(" ".repeat(16_385)),
    () => new Response(null),
  ])("bounds and validates the body without exposing it", async (response) => {
    const h = harness(response);
    expect((await h.adapter.initializeGoogle(context())).outcome).toBe(
      "ambiguous",
    );
  });

  it("cancels an oversized stream", async () => {
    const cancelled = vi.fn();
    const h = harness(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(16_385));
            },
            cancel: cancelled,
          }),
        ),
    );
    expect((await h.adapter.initializeGoogle(context())).outcome).toBe(
      "ambiguous",
    );
    expect(cancelled).toHaveBeenCalledOnce();
  });

  it("bounds a transport that ignores abort", async () => {
    const h = harness(() => new Promise<Response>(() => {}));
    const result = h.adapter.initializeGoogle(context());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toMatchObject({
      outcome: "ambiguous",
      reasonCode: "provider_call_deadline_exceeded",
    });
    expect(h.requests[1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("caps body reads at ten seconds and cancels stalled bodies", async () => {
    const cancelled = vi.fn();
    const h = harness(
      () => new Response(new ReadableStream({ cancel: cancelled })),
    );
    const result = h.adapter.initializeGoogle(
      context({ deadline: new Date(NOW.getTime() + 60_000) }),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await result).outcome).toBe("ambiguous");
    expect(cancelled).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([new Date(NaN), NOW, new Date(NOW.getTime() - 1)])(
    "refuses invalid or elapsed deadlines before dispatch",
    async (deadline) => {
      const h = harness(() => jsonResponse({}));
      expect(
        (await h.adapter.initializeGoogle(context({ deadline }))).outcome,
      ).toBe("rejected");
      expect(h.requests).toHaveLength(0);
    },
  );

  it.each([
    { apiKey: API_KEY, executionEnabled: false },
    { apiKey: "", executionEnabled: true },
    { apiKey: "  ", executionEnabled: true },
  ])("fails closed without enabled credentials: %j", async (options) => {
    const fetchApi = vi.fn<typeof fetch>();
    const adapter = createInstantlyMailboxOAuth({
      ...options,
      fetchApi,
      telemetry: { record: vi.fn() },
    });
    expect(adapter).toBe(unavailableMailboxOAuth);
    expect((await adapter.initializeGoogle(context())).outcome).toBe(
      "rejected",
    );
    expect((await adapter.consumeStatus(SESSION, context())).outcome).toBe(
      "rejected",
    );
    expect(fetchApi).not.toHaveBeenCalled();
  });
});

describe("client mailbox disconnection", () => {
  it("deletes exactly the admitted mailbox with redirects disabled", async () => {
    const { createInstantlyMailboxDisconnect } =
      await import("../../src/outreach/instantly/index.ts");
    const { fetchApi, requests } = createMailboxFetch(() =>
      jsonResponse({ email: EMAIL }),
    );
    const adapter = createInstantlyMailboxDisconnect({
      apiKey: API_KEY,
      executionEnabled: true,
      fetchApi,
      telemetry: { record: () => undefined },
    });
    expect(await adapter.disconnectMailbox(EMAIL, context())).toEqual({
      outcome: "accepted",
      value: { status: "disconnected" },
    });
    expect(requests).toHaveLength(2);
    expect(requests[1]?.method).toBe("DELETE");
    expect(requests[1]?.url.pathname).toBe(
      `/api/v2/accounts/${encodeURIComponent(EMAIL)}`,
    );
  });
  it("treats server errors as ambiguous rather than confirming removal", async () => {
    const { createInstantlyMailboxDisconnect } =
      await import("../../src/outreach/instantly/index.ts");
    const { fetchApi, requests } = createMailboxFetch(() =>
      jsonResponse({}, 503),
    );
    const adapter = createInstantlyMailboxDisconnect({
      apiKey: API_KEY,
      executionEnabled: true,
      fetchApi,
      telemetry: { record: () => undefined },
    });
    expect((await adapter.disconnectMailbox(EMAIL, context())).outcome).toBe(
      "ambiguous",
    );
    expect(requests).toHaveLength(2);
  });
});
