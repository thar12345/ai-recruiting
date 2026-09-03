import { readFileSync } from "node:fs";
import { join } from "node:path";

import type {
  ProviderCallContext,
  SendingInfrastructurePort,
} from "@provena/application";
import {
  findPersonalDataMatches,
  findUnsafeEventValues,
} from "@provena/domain";
import { afterAll, beforeAll, vi } from "vitest";

import {
  createInstantlySendingInfrastructure,
  type InstantlyTelemetryEvent,
} from "../../src/outreach/instantly/index.ts";

const FIXTURE_DIRECTORY = join(
  import.meta.dirname,
  "..",
  "fixtures",
  "instantly",
);

export const API_KEY = "synthetic-instantly-key-for-tests";
export const CORRELATION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const CONNECTION_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const DOMAIN = "provenacareers-probe.com";
export const EMAIL = "sarah@example.invalid";
export const DEADLINE_MS = 10_000;

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURE_DIRECTORY, name), "utf8"));
}

/** A fixture with fields overridden; the fixture on disk is never mutated. */
export function fixtureWith(
  name: string,
  overrides: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const base = fixture(name);
  if (typeof base !== "object" || base === null || Array.isArray(base)) {
    throw new Error(`${name} is not a JSON object`);
  }
  return { ...base, ...overrides };
}

export type RecordedRequest = Readonly<{
  body: unknown;
  headers: Headers;
  method: string;
  signal: AbortSignal | null;
  url: URL;
}>;

export type FakeRoute = (
  request: RecordedRequest,
) => Response | Promise<Response>;

export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", ...headers },
    status,
  });
}

/** A fetch that never resolves and rejects the way undici does on abort. */
export function hangUntilAborted(request: RecordedRequest): Promise<Response> {
  return new Promise((_resolve, reject) => {
    request.signal?.addEventListener("abort", () => {
      reject(
        request.signal?.reason ??
          new DOMException("This operation was aborted", "AbortError"),
      );
    });
  });
}

export function createFakeFetch(route: FakeRoute): {
  fetchApi: typeof fetch;
  requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const fetchApi: typeof fetch = async (input, init) => {
    const rawBody = init?.body;
    const request: RecordedRequest = Object.freeze({
      body: typeof rawBody === "string" ? JSON.parse(rawBody) : null,
      headers: new Headers(init?.headers),
      method: init?.method ?? "GET",
      signal: init?.signal ?? null,
      url: new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      ),
    });
    requests.push(request);
    return route(request);
  };
  return { fetchApi, requests };
}

export type Harness = Readonly<{
  adapter: SendingInfrastructurePort;
  events: InstantlyTelemetryEvent[];
  requests: RecordedRequest[];
}>;

export function createHarness(
  route: FakeRoute,
  options: Readonly<{ now?: () => number }> = {},
): Harness {
  const { fetchApi, requests } = createFakeFetch(route);
  const events: InstantlyTelemetryEvent[] = [];
  const adapter = createInstantlySendingInfrastructure({
    apiKey: API_KEY,
    fetchApi,
    ...(options.now === undefined ? {} : { now: options.now }),
    telemetry: {
      record: (event) => {
        assertNoPersonalData("telemetry event", event);
        events.push(event);
      },
    },
  });
  return { adapter, events, requests };
}

export function context(
  overrides: Partial<ProviderCallContext> = {},
): ProviderCallContext {
  return Object.freeze({
    correlationId: CORRELATION_ID,
    deadline: new Date(Date.now() + DEADLINE_MS),
    idempotencyKey: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    providerConnectionId: CONNECTION_ID,
    reconciliationTag: "rt-synthetic",
    ...overrides,
  });
}

/**
 * The same two guards `@provena/testkit` runs, applied here because this
 * package's lint boundary keeps testkit out of it: the structural allowlist
 * an event payload must satisfy, and the free-text detectors a log record
 * must satisfy once serialized.
 */
export function assertNoPersonalData(
  surfaceName: string,
  value: unknown,
): void {
  const structural = findUnsafeEventValues(value);
  const textual = findPersonalDataMatches(JSON.stringify(value) ?? "");
  const described = [
    ...structural.map(({ kind, path }) => `payload:${path} (${kind})`),
    ...textual.map(
      ({ index, kind }) => `serialized[${String(index)}] (${kind})`,
    ),
  ];
  if (described.length > 0) {
    throw new Error(
      `${surfaceName} carries personal data at ${described.join(", ")}`,
    );
  }
}

/**
 * Everything a thrown error carries except its class name, which is a
 * constant rather than data and is asserted separately with `instanceof`.
 */
export function errorFields(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) {
    throw new Error("expected an Error");
  }
  const fields: Record<string, unknown> = { ...error, message: error.message };
  delete fields["name"];
  return fields;
}

/**
 * Replace the global fetch for the file so any code path that reaches for it
 * instead of the injected transport fails loudly. No test may open a socket.
 */
export function installNetworkGuard(): void {
  beforeAll(() => {
    vi.stubGlobal("fetch", () => {
      throw new Error(
        "global fetch used: the injected fetchApi is the only transport",
      );
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });
}
