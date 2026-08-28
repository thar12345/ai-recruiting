import { Writable } from "node:stream";

import { describe, expect, it } from "vitest";

import {
  contextFromHeaders,
  createLogger,
  currentObservabilityContext,
  runWithObservabilityContext,
} from "../src/index.js";
import { scrubSentryEvent } from "../src/sentry.js";

function captureDestination(lines: string[]): Writable {
  return new Writable({
    write(chunk, _encoding, callback) {
      lines.push(String(chunk));
      callback();
    },
  });
}

describe("observability context", () => {
  it("carries request and correlation IDs through asynchronous work", async () => {
    const context = contextFromHeaders(
      new Headers({
        "x-correlation-id": "correlation-fixture",
        "x-request-id": "request-fixture",
      }),
    );

    await runWithObservabilityContext(context, async () => {
      await Promise.resolve();
      expect(currentObservabilityContext()).toEqual({
        correlation_id: "correlation-fixture",
        request_id: "request-fixture",
      });
    });

    expect(currentObservabilityContext()).toBeUndefined();
  });

  it("replaces malformed external IDs with one generated correlation ID", () => {
    const context = contextFromHeaders({
      get: (name) =>
        name === "x-correlation-id" ? "line one\nline two" : "x".repeat(129),
    });

    expect(context.request_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    expect(context.correlation_id).toBe(context.request_id);
  });
});

describe("structured logger", () => {
  it("emits stable service, release, level, event, and active context fields", () => {
    const lines: string[] = [];
    const logger = createLogger(
      {
        appVersion: "0123456789abcdef0123456789abcdef01234567",
        environment: "staging",
        level: "info",
        service: "provena-web",
      },
      captureDestination(lines),
    );

    runWithObservabilityContext(
      {
        correlation_id: "correlation-fixture",
        request_id: "request-fixture",
      },
      () => logger.info({ reason: "fixture" }, "readiness_checked"),
    );

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(entry).toMatchObject({
      app_version: "0123456789abcdef0123456789abcdef01234567",
      correlation_id: "correlation-fixture",
      environment: "staging",
      event: "readiness_checked",
      level: "info",
      reason: "fixture",
      request_id: "request-fixture",
      service: "provena-web",
    });
    expect(entry.time).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/u));
  });

  it("redacts credential-bearing fields before writing externally visible logs", () => {
    const lines: string[] = [];
    const logger = createLogger(
      {
        appVersion: "test",
        environment: "test",
        level: "debug",
        service: "provena-workflows",
      },
      captureDestination(lines),
    );

    logger.warn(
      {
        authorization: "Bearer secret-authorization",
        cookie: "secret-cookie",
        database_url: "postgresql://secret-database",
        provider: { token: "secret-provider-token" },
        safe: "visible",
      },
      "redaction_checked",
    );

    const output = lines.join("");
    expect(output).toContain("visible");
    expect(output).not.toContain("secret-authorization");
    expect(output).not.toContain("secret-cookie");
    expect(output).not.toContain("secret-database");
    expect(output).not.toContain("secret-provider-token");
  });
});

describe("Sentry export boundary", () => {
  it("removes request bodies, credentials, and direct user identifiers", () => {
    const event = scrubSentryEvent({
      message: "safe event",
      request: {
        cookies: { session: "secret-cookie" },
        data: "secret-body",
        headers: {
          Authorization: "Bearer secret-authorization",
          Cookie: "secret-cookie-header",
          "User-Agent": "fixture-agent",
        },
        method: "GET",
        query_string: "token=secret-query",
        url: "https://provena.example/path?token=secret-query#fragment",
      },
      user: {
        email: "person@example.com",
        id: "opaque-user-id",
        ip_address: "192.0.2.1",
        username: "person-name",
      },
    });

    expect(event).toMatchObject({
      message: "safe event",
      request: {
        headers: { "User-Agent": "fixture-agent" },
        method: "GET",
        url: "https://provena.example/path",
      },
      user: { id: "opaque-user-id" },
    });
    expect(JSON.stringify(event)).not.toContain("secret");
    expect(JSON.stringify(event)).not.toContain("person@example.com");
    expect(JSON.stringify(event)).not.toContain("192.0.2.1");
    expect(JSON.stringify(event)).not.toContain("person-name");
  });
});
