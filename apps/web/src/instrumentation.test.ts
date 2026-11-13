// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const registerOTel = vi.hoisted(() => vi.fn());

vi.mock("@sentry/nextjs", () => ({
  captureRequestError: vi.fn(),
  init: vi.fn(),
  pinoIntegration: vi.fn(),
  vercelAIIntegration: vi.fn(),
}));
vi.mock("@prisma/instrumentation", () => ({
  PrismaInstrumentation: class PrismaInstrumentation {},
}));
vi.mock("@vercel/otel", () => ({ registerOTel }));

import { register } from "./instrumentation";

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
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("APP_VERSION", "release-sha");
    vi.stubEnv("OTEL_EXPORTER_OTLP_HEADERS", "x-sentry-auth=test-only");
    vi.stubEnv(
      "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
      "https://otel.example.invalid/integration/otlp/v1/traces",
    );

    await register();

    const spanProcessors = registerOTel.mock.calls[0]?.[0]?.spanProcessors;
    expect(spanProcessors).toHaveLength(2);
    expect(typeof spanProcessors[0].onStart).toBe("function");
    expect(typeof spanProcessors[0].onEnd).toBe("function");
    expect(spanProcessors[1]).toBe("auto");

    const setAttribute = vi.fn();
    spanProcessors[0].onStart({
      attributes: {},
      setAttribute,
      updateName: vi.fn(),
    });
    expect(setAttribute).toHaveBeenCalledWith("sentry.release", "release-sha");
    expect(setAttribute).toHaveBeenCalledWith("sentry.environment", "staging");
  });
});
