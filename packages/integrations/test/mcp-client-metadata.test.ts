import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  SafeJdExtractionFailure,
  type JdHttpResponse,
  type PinnedHttpsRequest,
} from "../src/jd-extraction/internal-types.ts";
import { createMcpClientMetadataFetcher } from "../src/mcp-client-metadata/index.ts";

const documentUrl = "https://claude.ai/oauth/claude-code-client-metadata";
const publicAddress = Object.freeze({
  address: "93.184.216.34",
  family: 4 as const,
});
const document = {
  client_id: documentUrl,
  redirect_uris: ["http://localhost/callback"],
};

type Answer = Readonly<{
  body?: AsyncIterable<Uint8Array> | string;
  headers?: Readonly<Record<string, string | undefined>>;
  statusCode?: number;
}>;

function bodyOf(
  value: string | AsyncIterable<Uint8Array>,
): AsyncIterable<Uint8Array> {
  if (typeof value !== "string") return value;
  const bytes = Buffer.from(value, "utf8");
  return (async function* () {
    const middle = Math.floor(bytes.byteLength / 2);
    yield bytes.subarray(0, middle);
    yield bytes.subarray(middle);
  })();
}

function setup(
  answer:
    Answer | Error | ((request: PinnedHttpsRequest) => Promise<JdHttpResponse>),
  addresses: readonly { address: string; family: 4 | 6 }[] = [publicAddress],
) {
  const close = vi.fn();
  const resolver = { lookup: vi.fn(async () => addresses) };
  const transport = {
    request: vi.fn(
      async (request: PinnedHttpsRequest): Promise<JdHttpResponse> => {
        if (typeof answer === "function") return answer(request);
        if (answer instanceof Error) throw answer;
        return {
          body: bodyOf(answer.body ?? JSON.stringify(document)),
          close,
          connectedAddress: publicAddress.address,
          headers: { "content-type": "application/json", ...answer.headers },
          statusCode: answer.statusCode ?? 200,
        };
      },
    ),
  };
  return {
    close,
    resolver,
    transport,
    fetcher: createMcpClientMetadataFetcher({ resolver, transport }),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("MCP client metadata fetch", () => {
  it("reads a JSON document over a pinned public connection", async () => {
    const { fetcher, resolver, transport, close } = setup({});
    await expect(fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: true,
      document,
    });
    expect(resolver.lookup).toHaveBeenCalledExactlyOnceWith("claude.ai");
    const request = transport.request.mock.calls[0]![0];
    expect(request.address).toStrictEqual(publicAddress);
    expect(request.url.href).toBe(documentUrl);
    expect(request.connectDeadlineMs).toBe(2000);
    expect(request.headers).toStrictEqual({
      accept: "application/json",
      "accept-encoding": "identity",
    });
    expect(close).toHaveBeenCalled();
  });

  it("accepts an explicit UTF-8 charset and returns any JSON value for the caller to check", async () => {
    const { fetcher } = setup({
      headers: { "content-type": "Application/JSON; charset=UTF-8" },
      body: '["not", "an", "object"]',
    });
    await expect(fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: true,
      document: ["not", "an", "object"],
    });
  });

  it.each([
    ["http", "http://claude.ai/oauth/meta"],
    ["a non-default port", "https://claude.ai:8443/oauth/meta"],
    ["userinfo", "https://user@claude.ai/oauth/meta"],
    ["a malformed URL", "not a url"],
  ])("refuses %s without resolving or connecting", async (_label, url) => {
    const { fetcher, resolver, transport } = setup({});
    await expect(fetcher.fetch(url)).resolves.toStrictEqual({
      ok: false,
      reason: "blocked_destination",
    });
    expect(resolver.lookup).not.toHaveBeenCalled();
    expect(transport.request).not.toHaveBeenCalled();
  });

  it.each([
    ["a private address", [{ address: "10.0.0.5", family: 4 as const }]],
    ["a loopback address", [{ address: "127.0.0.1", family: 4 as const }]],
    [
      "a link-local address",
      [{ address: "169.254.169.254", family: 4 as const }],
    ],
    ["an IPv6 loopback", [{ address: "::1", family: 6 as const }]],
    [
      "a public address beside a private one",
      [publicAddress, { address: "192.168.1.1", family: 4 as const }],
    ],
  ])("refuses a host that resolves to %s", async (_label, addresses) => {
    const { fetcher, transport } = setup({}, addresses);
    await expect(fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: false,
      reason: "blocked_destination",
    });
    expect(transport.request).not.toHaveBeenCalled();
  });

  it("fails when resolution fails or finds nothing", async () => {
    const failing = setup({});
    failing.resolver.lookup.mockRejectedValueOnce(new Error("ENOTFOUND"));
    await expect(failing.fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: false,
      reason: "fetch_failed",
    });
    const empty = setup({}, []);
    await expect(empty.fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: false,
      reason: "fetch_failed",
    });
    const blocked = setup({});
    blocked.resolver.lookup.mockRejectedValueOnce(
      new SafeJdExtractionFailure("blocked_destination"),
    );
    await expect(blocked.fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: false,
      reason: "blocked_destination",
    });
  });

  it.each([301, 302, 303, 307, 308])(
    "never follows a %i redirect",
    async (statusCode) => {
      const { fetcher, transport } = setup({
        statusCode,
        headers: { location: "https://claude.ai/elsewhere" },
      });
      await expect(fetcher.fetch(documentUrl)).resolves.toStrictEqual({
        ok: false,
        reason: "http_status",
      });
      expect(transport.request).toHaveBeenCalledTimes(1);
    },
  );

  it.each([201, 204, 400, 404, 500])(
    "refuses status %i",
    async (statusCode) => {
      const { fetcher } = setup({ statusCode });
      await expect(fetcher.fetch(documentUrl)).resolves.toStrictEqual({
        ok: false,
        reason: "http_status",
      });
    },
  );

  it.each([
    ["text/html", "text/html"],
    ["text/plain", "text/plain"],
    ["a JSON look-alike", "application/jsonp"],
    ["a structured suffix", "application/ld+json"],
    ["a Latin-1 charset", "application/json; charset=iso-8859-1"],
    ["a missing type", undefined],
  ])("refuses %s", async (_label, contentType) => {
    const { fetcher } = setup({ headers: { "content-type": contentType } });
    await expect(fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: false,
      reason: "unsupported_type",
    });
  });

  it("refuses a compressed response it never asked for", async () => {
    const { fetcher } = setup({ headers: { "content-encoding": "gzip" } });
    await expect(fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: false,
      reason: "unsupported_type",
    });
    const identity = setup({ headers: { "content-encoding": "identity" } });
    await expect(identity.fetcher.fetch(documentUrl)).resolves.toMatchObject({
      ok: true,
    });
  });

  it("limits the document to 16 KiB, declared or streamed", async () => {
    const declared = setup({
      headers: { "content-length": String(16 * 1024 + 1) },
    });
    await expect(declared.fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: false,
      reason: "too_large",
    });
    const streamed = setup({ body: `"${"a".repeat(16 * 1024)}"` });
    await expect(streamed.fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: false,
      reason: "too_large",
    });
    const exact = setup({
      body: JSON.stringify({ pad: "a".repeat(16 * 1024 - 11) }),
    });
    await expect(exact.fetcher.fetch(documentUrl)).resolves.toMatchObject({
      ok: true,
    });
  });

  it.each([
    ["malformed JSON", "{not json"],
    ["an empty body", ""],
  ])("refuses %s", async (_label, body) => {
    const { fetcher } = setup({ body });
    await expect(fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: false,
      reason: "invalid_json",
    });
  });

  it("refuses a body that is not valid UTF-8", async () => {
    const { fetcher } = setup({
      body: (async function* () {
        yield Uint8Array.of(0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d);
      })(),
    });
    await expect(fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: false,
      reason: "invalid_json",
    });
  });

  it("maps a connection failure, a failure while reading and a timeout", async () => {
    const down = setup(new Error("ECONNRESET"));
    await expect(down.fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: false,
      reason: "fetch_failed",
    });
    const connectTimeout = setup(new SafeJdExtractionFailure("timeout"));
    await expect(
      connectTimeout.fetcher.fetch(documentUrl),
    ).resolves.toStrictEqual({ ok: false, reason: "timeout" });
    const cut = setup({
      body: (async function* () {
        yield Buffer.from("{");
        throw new Error("socket hang up");
      })(),
    });
    await expect(cut.fetcher.fetch(documentUrl)).resolves.toStrictEqual({
      ok: false,
      reason: "fetch_failed",
    });
    expect(cut.close).toHaveBeenCalled();
  });

  it("gives up after five seconds when the server stalls", async () => {
    vi.useFakeTimers();
    const close = vi.fn();
    const { fetcher } = setup(async (request) => ({
      body: (async function* () {
        await new Promise<void>((_resolve, reject) => {
          request.signal.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        });
        yield Buffer.from("{");
      })(),
      close,
      connectedAddress: publicAddress.address,
      headers: { "content-type": "application/json" },
      statusCode: 200,
    }));
    const pending = fetcher.fetch(documentUrl);
    await vi.advanceTimersByTimeAsync(4_999);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    await expect(pending).resolves.toStrictEqual({
      ok: false,
      reason: "timeout",
    });
    expect(close).toHaveBeenCalled();
  });

  it("gives up after five seconds when the DNS lookup never answers", async () => {
    vi.useFakeTimers();
    const { fetcher, resolver, transport } = setup({});
    resolver.lookup.mockImplementation(() => new Promise(() => undefined));
    const pending = fetcher.fetch(documentUrl);
    await vi.advanceTimersByTimeAsync(4_999);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    await expect(pending).resolves.toStrictEqual({
      ok: false,
      reason: "timeout",
    });
    expect(transport.request).not.toHaveBeenCalled();
  });

  it("times out a connection that never opens", async () => {
    vi.useFakeTimers();
    const { fetcher } = setup(
      (request) =>
        new Promise((_resolve, reject) => {
          request.signal.addEventListener("abort", () =>
            reject(new SafeJdExtractionFailure("timeout")),
          );
        }),
    );
    const pending = fetcher.fetch(documentUrl);
    await vi.advanceTimersByTimeAsync(5_001);
    await expect(pending).resolves.toStrictEqual({
      ok: false,
      reason: "timeout",
    });
  });
});
