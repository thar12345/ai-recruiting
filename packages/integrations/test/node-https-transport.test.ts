import type { LookupAddress } from "node:dns";
import type { RequestOptions } from "node:https";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  JD_CONNECT_DEADLINE_MS,
  JD_REQUEST_HEADERS,
  JD_TOTAL_DEADLINE_MS,
} from "../src/jd-extraction/constants.js";
import {
  SafeJdExtractionFailure,
  type PinnedHttpsRequest,
} from "../src/jd-extraction/internal-types.js";
import {
  createNodeHttpsTransport,
  type NodeHttpsIncomingResponse,
  type NodeHttpsRequestPrimitive,
  type NodeHttpsSocketHandle,
} from "../src/jd-extraction/node-https-transport.js";
import { createJdExtractionResolver } from "../src/jd-extraction/resolver.js";

const CORRELATION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PUBLIC_ADDRESS = Object.freeze({
  address: "8.8.8.8",
  family: 4 as const,
});

function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`${name} was not registered`);
  return value;
}

function asyncBody(value: string): AsyncIterable<Uint8Array> {
  return Object.freeze({
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(value, "utf8");
    },
  });
}

function responseFixture(
  remoteAddress: string = PUBLIC_ADDRESS.address,
): Readonly<{
  destroy: ReturnType<typeof vi.fn>;
  response: NodeHttpsIncomingResponse;
}> {
  const destroy = vi.fn();
  return Object.freeze({
    destroy,
    response: Object.freeze({
      body: asyncBody("Synthetic role"),
      destroy,
      headers: Object.freeze({ "content-type": "text/plain" }),
      remoteAddress,
      statusCode: 200,
    }),
  });
}

function primitiveHarness() {
  const destroyErrors: Error[] = [];
  const options: RequestOptions[] = [];
  const endCalls: (readonly unknown[])[] = [];
  let errorListener: ((error: Error) => void) | undefined;
  let responseListener:
    ((response: NodeHttpsIncomingResponse) => void) | undefined;
  let secureConnectListener: (() => void) | undefined;
  let socketListener: ((socket: NodeHttpsSocketHandle) => void) | undefined;

  const primitive: NodeHttpsRequestPrimitive = (requestOptions, onResponse) => {
    options.push(requestOptions);
    responseListener = onResponse;
    return Object.freeze({
      destroy: (error: Error) => destroyErrors.push(error),
      end: (...args: readonly unknown[]) => {
        endCalls.push(args);
      },
      onceError: (listener: (error: Error) => void) => {
        errorListener = listener;
      },
      onceSocket: (listener: (socket: NodeHttpsSocketHandle) => void) => {
        socketListener = listener;
      },
    });
  };

  return Object.freeze({
    destroyErrors,
    emitError: (error: Error) =>
      required(errorListener, "error listener")(error),
    emitResponse: (response: NodeHttpsIncomingResponse) =>
      required(responseListener, "response listener")(response),
    emitSecureConnect: () =>
      required(secureConnectListener, "secureConnect listener")(),
    emitSocket: () => {
      required(
        socketListener,
        "socket listener",
      )(
        Object.freeze({
          onceSecureConnect: (listener: () => void) => {
            secureConnectListener = listener;
          },
        }),
      );
    },
    endCalls: () => endCalls,
    options,
    primitive,
  });
}

function pinnedRequest(signal: AbortSignal): PinnedHttpsRequest {
  return Object.freeze({
    address: PUBLIC_ADDRESS,
    connectDeadlineMs: JD_CONNECT_DEADLINE_MS,
    headers: JD_REQUEST_HEADERS,
    signal,
    url: new URL("https://jobs.lever.co/acme/role?source=fixture"),
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("production Node HTTPS transport", () => {
  it("pins lookup and SNI and sends one credentialless GET", async () => {
    const harness = primitiveHarness();
    const transport = createNodeHttpsTransport(harness.primitive);
    const fixture = responseFixture();

    const responsePromise = transport.request(
      pinnedRequest(new AbortController().signal),
    );
    harness.emitResponse(fixture.response);
    const response = await responsePromise;

    expect(harness.options).toHaveLength(1);
    expect(harness.endCalls()).toEqual([[]]);
    const options = required(harness.options[0], "request options");
    expect(options).toMatchObject({
      agent: false,
      family: 4,
      headers: JD_REQUEST_HEADERS,
      hostname: "jobs.lever.co",
      maxHeaderSize: 16_384,
      method: "GET",
      path: "/acme/role?source=fixture",
      port: 443,
      protocol: "https:",
      rejectUnauthorized: true,
      servername: "jobs.lever.co",
    });
    expect(options.headers).not.toHaveProperty("authorization");
    expect(options.headers).not.toHaveProperty("cookie");
    expect(options.headers).not.toHaveProperty("content-length");

    const lookup = required(options.lookup, "pinned lookup");
    const lookupResult = await new Promise<
      Readonly<{
        address: string | LookupAddress[];
        family: number | undefined;
      }>
    >((resolveLookup, rejectLookup) => {
      lookup(
        "ignored.example",
        Object.freeze({ all: false }),
        (error, address, family) => {
          if (error !== null) {
            rejectLookup(error);
            return;
          }
          resolveLookup({ address, family });
        },
      );
    });
    expect(lookupResult).toEqual({ address: "8.8.8.8", family: 4 });
    expect(response.connectedAddress).toBe("8.8.8.8");
    response.close();
    expect(fixture.destroy).toHaveBeenCalledTimes(1);
  });

  it("sends a body as one pinned POST with its content length", async () => {
    const harness = primitiveHarness();
    const transport = createNodeHttpsTransport(harness.primitive);
    const fixture = responseFixture();
    const bytes = new TextEncoder().encode('{"pageId":"synthetic-é"}');
    const headers = Object.freeze({
      ...JD_REQUEST_HEADERS,
      "content-type": "application/json",
    });

    const responsePromise = transport.request(
      Object.freeze({
        ...pinnedRequest(new AbortController().signal),
        body: Object.freeze({ bytes }),
        headers,
        url: new URL("https://acme-synthetic.notion.site/api/v3/loadPageChunk"),
      }),
    );
    harness.emitResponse(fixture.response);
    await responsePromise;

    const options = required(harness.options[0], "request options");
    expect(options).toMatchObject({
      hostname: "acme-synthetic.notion.site",
      method: "POST",
      path: "/api/v3/loadPageChunk",
      rejectUnauthorized: true,
      servername: "acme-synthetic.notion.site",
    });
    expect(options.headers).toEqual({
      ...headers,
      "content-length": String(bytes.byteLength),
    });
    expect(options.headers).not.toHaveProperty("authorization");
    expect(options.headers).not.toHaveProperty("cookie");
    expect(bytes.byteLength).toBeGreaterThan('{"pageId":"synthetic-é"}'.length);
    expect(harness.endCalls()).toEqual([[bytes]]);

    const lookup = required(options.lookup, "pinned lookup");
    const lookupResult = await new Promise<unknown>((resolveLookup) => {
      lookup(
        "ignored.example",
        Object.freeze({ all: false }),
        (_error, address, family) => {
          resolveLookup({ address, family });
        },
      );
    });
    expect(lookupResult).toEqual({ address: "8.8.8.8", family: 4 });
  });

  it("closes a response whose remote address differs from the DNS pin", async () => {
    const harness = primitiveHarness();
    const transport = createNodeHttpsTransport(harness.primitive);
    const fixture = responseFixture("127.0.0.1");

    const responsePromise = transport.request(
      pinnedRequest(new AbortController().signal),
    );
    harness.emitResponse(fixture.response);

    await expect(responsePromise).rejects.toMatchObject({
      code: "blocked_destination",
    });
    expect(fixture.destroy).toHaveBeenCalledTimes(1);
    expect(harness.options).toHaveLength(1);
  });

  it("destroys a connection once when the connect deadline expires", async () => {
    vi.useFakeTimers();
    const harness = primitiveHarness();
    const transport = createNodeHttpsTransport(harness.primitive);
    const responsePromise = transport.request(
      pinnedRequest(new AbortController().signal),
    );
    const rejection = expect(responsePromise).rejects.toMatchObject({
      code: "timeout",
    });

    harness.emitSocket();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(JD_CONNECT_DEADLINE_MS);

    await rejection;
    expect(harness.destroyErrors).toHaveLength(1);
    expect(harness.destroyErrors[0]).toBeInstanceOf(SafeJdExtractionFailure);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("destroys an in-flight connection and clears its timer on total abort", async () => {
    vi.useFakeTimers();
    const harness = primitiveHarness();
    const transport = createNodeHttpsTransport(harness.primitive);
    const controller = new AbortController();
    const responsePromise = transport.request(pinnedRequest(controller.signal));
    const rejection = expect(responsePromise).rejects.toMatchObject({
      code: "timeout",
    });

    harness.emitSocket();
    controller.abort();

    await rejection;
    expect(harness.destroyErrors).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(JD_CONNECT_DEADLINE_MS);
    expect(harness.destroyErrors).toHaveLength(1);
  });

  it("closes a response that arrives after the request has timed out", async () => {
    const harness = primitiveHarness();
    const transport = createNodeHttpsTransport(harness.primitive);
    const controller = new AbortController();
    const responsePromise = transport.request(pinnedRequest(controller.signal));
    const rejection = expect(responsePromise).rejects.toMatchObject({
      code: "timeout",
    });

    controller.abort();
    await rejection;

    const fixture = responseFixture();
    harness.emitResponse(fixture.response);
    expect(fixture.destroy).toHaveBeenCalledTimes(1);
  });

  it("clears the connect timer at secureConnect without destroying the request", async () => {
    vi.useFakeTimers();
    const harness = primitiveHarness();
    const transport = createNodeHttpsTransport(harness.primitive);
    const fixture = responseFixture();
    const responsePromise = transport.request(
      pinnedRequest(new AbortController().signal),
    );

    harness.emitSocket();
    expect(vi.getTimerCount()).toBe(1);
    harness.emitSecureConnect();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(JD_CONNECT_DEADLINE_MS);
    expect(harness.destroyErrors).toEqual([]);

    harness.emitResponse(fixture.response);
    const response = await responsePromise;
    response.close();
  });

  it("closes the production response when the total deadline aborts an in-flight body", async () => {
    vi.useFakeTimers();
    const harness = primitiveHarness();
    let releaseBody: (() => void) | undefined;
    let markBodyFinished: (() => void) | undefined;
    let markBodyStarted: (() => void) | undefined;
    const bodyFinished = new Promise<void>((resolveFinished) => {
      markBodyFinished = resolveFinished;
    });
    const bodyStarted = new Promise<void>((resolveStarted) => {
      markBodyStarted = resolveStarted;
    });
    const responseClosed = vi.fn(() => releaseBody?.());
    const stalledResponse: NodeHttpsIncomingResponse = Object.freeze({
      body: Object.freeze({
        async *[Symbol.asyncIterator]() {
          try {
            markBodyStarted?.();
            await new Promise<void>((resolveBody) => {
              releaseBody = resolveBody;
            });
          } finally {
            markBodyFinished?.();
          }
        },
      }),
      destroy: responseClosed,
      headers: Object.freeze({ "content-type": "text/plain" }),
      remoteAddress: PUBLIC_ADDRESS.address,
      statusCode: 200,
    });
    const resolver = createJdExtractionResolver({
      dnsResolver: Object.freeze({
        lookup: async () => Object.freeze([PUBLIC_ADDRESS]),
      }),
      monotonicNow: () => Date.now(),
      now: () => new Date("2026-08-30T14:00:00.000Z"),
      transport: createNodeHttpsTransport(harness.primitive),
    });

    const resolutionPromise = resolver.resolve({
      correlationId: CORRELATION_ID,
      sourceUrl: "https://jobs.lever.co/acme/stalled-body",
    });
    await vi.waitFor(() => expect(harness.options).toHaveLength(1));
    harness.emitResponse(stalledResponse);
    await bodyStarted;
    await vi.advanceTimersByTimeAsync(JD_TOTAL_DEADLINE_MS);
    const result = await resolutionPromise;
    await bodyFinished;

    expect(result).toEqual({
      error: {
        code: "timeout",
        correlationId: CORRELATION_ID,
        kind: "job_description_resolution_failed",
      },
      ok: false,
    });
    expect(responseClosed).toHaveBeenCalled();
    expect(harness.options).toHaveLength(1);
  });

  it("maps an opaque request error safely and never retries", async () => {
    const marker = "synthetic-native-error-marker";
    const harness = primitiveHarness();
    const resolver = createJdExtractionResolver({
      dnsResolver: Object.freeze({
        lookup: async () => Object.freeze([PUBLIC_ADDRESS]),
      }),
      monotonicNow: () => 0,
      now: () => new Date("2026-08-30T14:00:00.000Z"),
      transport: createNodeHttpsTransport(harness.primitive),
    });

    const resolutionPromise = resolver.resolve({
      correlationId: CORRELATION_ID,
      sourceUrl: "https://jobs.lever.co/acme/error",
    });
    await vi.waitFor(() => expect(harness.options).toHaveLength(1));
    harness.emitError(new Error(marker));
    const result = await resolutionPromise;

    expect(result).toEqual({
      error: {
        code: "extraction_failed",
        correlationId: CORRELATION_ID,
        kind: "job_description_resolution_failed",
      },
      ok: false,
    });
    expect(harness.options).toHaveLength(1);
    expect(harness.endCalls()).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain(marker);
  });
});
