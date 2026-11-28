import { describe, expect, it, vi } from "vitest";
import type {
  HeyReachReplyRequest,
  ProviderCallContext,
} from "@provena/application";
vi.mock("server-only", () => ({}));
import {
  createHeyReachReplySender,
  unavailableHeyReachReplySender,
} from "../src/heyreach/inbox.ts";

const request: HeyReachReplyRequest = {
  workspaceId: "123",
  senderAccountId: "456",
  conversationId: "synthetic-conversation",
  message: "Synthetic reply\nsecond line",
};
function context(deadlineMs = 30_000): ProviderCallContext {
  return {
    correlationId: "synthetic-correlation",
    deadline: new Date(Date.now() + deadlineMs),
    idempotencyKey: "synthetic-key",
    providerConnectionId: "synthetic-connection",
    reconciliationTag: "synthetic-tag",
  };
}
function setup(answer: Response | Error) {
  const fetchApi = vi.fn<typeof fetch>();
  if (answer instanceof Error) fetchApi.mockRejectedValue(answer);
  else fetchApi.mockResolvedValue(answer);
  return {
    port: createHeyReachReplySender({
      apiKey: "synthetic-key",
      workspaceId: "123",
      fetchApi,
    }),
    fetchApi,
  };
}

describe("HeyReach reply sender", () => {
  it("posts the exact SendMessage request and reads an empty 200 as acknowledged", async () => {
    const { port, fetchApi } = setup(new Response(null, { status: 200 }));
    await expect(port.sendMessage(request, context())).resolves.toEqual({
      outcome: "acknowledged",
      contactProof: false,
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
    const [url, init] = fetchApi.mock.calls[0] ?? [];
    expect(url).toBe("https://api.heyreach.io/api/public/inbox/SendMessage");
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    expect(init?.cache).toBe("no-store");
    expect(init?.headers).toEqual({
      "X-API-KEY": "synthetic-key",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      message: "Synthetic reply\nsecond line",
      subject: "",
      conversationId: "synthetic-conversation",
      linkedInAccountId: 456,
    });
  });

  it.each([
    [new Response(null, { status: 204 })],
    [new Response("{}", { status: 200 })],
    [new Response("null", { status: 200 })],
  ])("acknowledges an expected empty 2xx body", async (response) => {
    const { port } = setup(response);
    await expect(port.sendMessage(request, context())).resolves.toMatchObject({
      outcome: "acknowledged",
    });
  });

  it.each([
    [401, "provider_unauthorized", "unauthorized"],
    [403, "provider_unauthorized", "unauthorized"],
    [404, "provider_not_found", "permanent"],
    [409, "provider_conflict", "conflict"],
    [429, "provider_rate_limited", "rate_limited"],
    [400, "provider_request_invalid", "invalid_request"],
    [422, "provider_request_invalid", "invalid_request"],
  ] as const)(
    "rejects a definite %i without retry",
    async (status, errorCode, kind) => {
      const { port } = setup(new Response("refused", { status }));
      await expect(port.sendMessage(request, context())).resolves.toEqual({
        outcome: "rejected",
        errorCode,
        kind,
        retryable: false,
      });
    },
  );

  it.each([500, 502, 503, 408, 425])(
    "treats %i as possibly sent",
    async (status) => {
      const { port } = setup(new Response(null, { status }));
      await expect(port.sendMessage(request, context())).resolves.toEqual({
        outcome: "ambiguous",
        reasonCode: "provider_unavailable",
      });
    },
  );

  it.each([
    [new Response('{"unexpected":true}', { status: 200 })],
    [new Response(null, { status: 201 })],
    [new Response("x".repeat(70_000), { status: 200 })],
    [new Response(new Uint8Array([0xff, 0xfe]), { status: 200 })],
  ])("treats a malformed 2xx as possibly sent", async (response) => {
    const { port } = setup(response);
    await expect(port.sendMessage(request, context())).resolves.toEqual({
      outcome: "ambiguous",
      reasonCode: "provider_response_malformed",
    });
  });

  it("treats a network failure as possibly sent", async () => {
    const { port } = setup(new TypeError("synthetic network failure"));
    await expect(port.sendMessage(request, context())).resolves.toEqual({
      outcome: "ambiguous",
      reasonCode: "provider_unavailable",
    });
  });

  it("treats an abort at the deadline as a timeout, not a refusal", async () => {
    const fetchApi = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const port = createHeyReachReplySender({
      apiKey: "synthetic-key",
      workspaceId: "123",
      fetchApi,
    });
    await expect(port.sendMessage(request, context(20))).resolves.toEqual({
      outcome: "ambiguous",
      reasonCode: "provider_timeout",
    });
  });

  it("rejects an expired deadline before any request", async () => {
    const { port, fetchApi } = setup(new Response(null, { status: 200 }));
    await expect(port.sendMessage(request, context(-1))).resolves.toEqual({
      outcome: "rejected",
      errorCode: "heyreach_reply_deadline_expired_before_call",
      kind: "transient",
      retryable: false,
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it.each([
    { ...request, workspaceId: "999" },
    { ...request, senderAccountId: "not-a-number" },
    { ...request, senderAccountId: "0" },
    { ...request, conversationId: "" },
    { ...request, conversationId: "bad\u0000id" },
    { ...request, message: "" },
    { ...request, message: "x".repeat(4001) },
    { ...request, message: " padded" },
    { ...request, message: "tab\there" },
    { ...request, extra: true },
  ])("rejects invalid input before any request", async (input) => {
    const { port, fetchApi } = setup(new Response(null, { status: 200 }));
    await expect(
      port.sendMessage(input as HeyReachReplyRequest, context()),
    ).resolves.toEqual({
      outcome: "rejected",
      errorCode: "heyreach_reply_input_invalid",
      kind: "invalid_request",
      retryable: false,
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it.each([
    ["ZWJ emoji", "Great \u{1F469}\u200D\u{1F4BB}"],
    ["soft hyphen", "co\u00ADoperate"],
    ["zero-width space", "a\u200Bb"],
    ["NBSP inside", "a\u00A0b"],
    ["leading NBSP", "\u00A0kept"],
    ["4000 astral code points", "\u{1F600}".repeat(4000)],
    ["inner newlines", "a\n\nb"],
  ])("accepts the SQL-normalized form with %s", async (_name, message) => {
    const { port, fetchApi } = setup(new Response(null, { status: 200 }));
    await expect(
      port.sendMessage({ ...request, message }, context()),
    ).resolves.toMatchObject({ outcome: "acknowledged" });
    expect(JSON.parse(String(fetchApi.mock.calls[0]?.[1]?.body)).message).toBe(
      message,
    );
  });

  it.each([
    ["NUL", "a\u0000b"],
    ["C0 control", "a\u0001b"],
    ["tab", "a\tb"],
    ["vertical tab", "a\u000Bb"],
    ["unit separator", "a\u001Fb"],
    ["DEL", "a\u007Fb"],
    ["CR", "a\rb"],
    ["CRLF", "a\r\nb"],
    ["trailing newline", "a\n"],
    ["leading space", " a"],
    ["trailing space", "a "],
    ["not NFC", "e\u0301"],
    ["4001 astral code points", "\u{1F600}".repeat(4001)],
  ])("rejects a non-normalized body with %s", async (_name, message) => {
    const { port, fetchApi } = setup(new Response(null, { status: 200 }));
    await expect(
      port.sendMessage({ ...request, message }, context()),
    ).resolves.toMatchObject({
      outcome: "rejected",
      errorCode: "heyreach_reply_input_invalid",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("accepts a 4000-character message", async () => {
    const { port } = setup(new Response(null, { status: 200 }));
    await expect(
      port.sendMessage({ ...request, message: "x".repeat(4000) }, context()),
    ).resolves.toMatchObject({ outcome: "acknowledged" });
  });

  it("fails closed without a key or a valid workspace", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    for (const options of [
      { apiKey: " ", workspaceId: "123", fetchApi },
      { apiKey: "synthetic-key", workspaceId: "abc", fetchApi },
    ]) {
      const port = createHeyReachReplySender(options);
      expect(port).toBe(unavailableHeyReachReplySender);
      await expect(port.sendMessage(request, context())).resolves.toEqual({
        outcome: "rejected",
        errorCode: "heyreach_reply_configuration_unavailable",
        kind: "permanent",
        retryable: false,
      });
    }
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
