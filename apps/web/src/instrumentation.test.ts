// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const registerOTel = vi.hoisted(() => vi.fn());

vi.mock("@sentry/nextjs", () => ({
  captureRequestError: vi.fn(),
  init: vi.fn(),
  pinoIntegration: vi.fn(),
}));
vi.mock("@prisma/instrumentation", () => ({
  PrismaInstrumentation: class PrismaInstrumentation {},
}));
vi.mock("@vercel/otel", () => ({ registerOTel }));

import { register, traceQueryRedactionProcessor } from "./instrumentation";

describe("web instrumentation", () => {
  beforeEach(() => {
    registerOTel.mockClear();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("OTEL_EXPORTER_OTLP_HEADERS", "");
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps local instrumentation without installing a default exporter", async () => {
    await register();

    expect(registerOTel).toHaveBeenCalledWith(
      expect.objectContaining({ spanProcessors: [] }),
    );
  });

  it("uses the configured hosted trace exporter", async () => {
    vi.stubEnv("OTEL_EXPORTER_OTLP_HEADERS", "x-sentry-auth=test-only");
    vi.stubEnv(
      "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
      "https://otel.example.invalid/integration/otlp/v1/traces",
    );

    await register();

    expect(registerOTel.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        spanProcessors: [traceQueryRedactionProcessor, "auto"],
      }),
    );
  });

  it("removes every query and fragment from exported URL attributes", () => {
    const attributes = {
      "http.referer": "https://accounts.google.com/authorize?code=secret",
      "http.target": "/auth/callback?code=secret&sb_flow_id=secret#fragment",
      "http.url": "https://app.example.com/roles?filter=secret",
      "url.full": "https://app.example.com/settings#private",
      "url.query": "code=secret",
    };

    traceQueryRedactionProcessor.onEnd({ attributes });

    expect(attributes).toEqual({
      "http.referer": "https://accounts.google.com/authorize",
      "http.target": "/auth/callback",
      "http.url": "https://app.example.com/roles",
      "url.full": "https://app.example.com/settings",
      "url.query": "",
    });
  });
});

it("removes SQL parameters and raw exception evidence before trace export", () => {
  const sentinel = "PRIVATE_PROFILE_CONTACT_STRATEGY_CREDENTIAL_SQL_SENTINEL";
  const span = {
    status: { code: 2, message: sentinel },
    attributes: {
      "db.statement": sentinel,
      "db.query.text": sentinel,
      "db.query.parameters": sentinel,
      "db.system": "postgresql",
      "exception.message": sentinel,
      "exception.stacktrace": sentinel,
    },
    events: [
      {
        attributes: {
          "exception.message": sentinel,
          "exception.stacktrace": sentinel,
          "exception.type": "RuntimeDatabaseError",
        },
      },
    ],
  };
  traceQueryRedactionProcessor.onEnd(span);
  expect(JSON.stringify(span)).not.toContain(sentinel);
  expect(span.attributes["db.system"]).toBe("postgresql");
});
