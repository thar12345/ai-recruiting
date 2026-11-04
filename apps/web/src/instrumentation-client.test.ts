import { privateDataCollection } from "@provena/observability/sentry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({
  browserTracingIntegration: vi.fn(() => ({ name: "BrowserTracing" })),
  captureRouterTransitionStart: vi.fn(),
  init: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => sentry);

async function initialisedOptions(
  appEnvironment: string | undefined,
): Promise<Record<string, unknown>> {
  vi.resetModules();
  sentry.init.mockClear();
  vi.unstubAllEnvs();
  vi.stubEnv(
    "NEXT_PUBLIC_SENTRY_DSN",
    "https://key@o0.ingest.example.invalid/1",
  );
  if (appEnvironment !== undefined)
    vi.stubEnv("NEXT_PUBLIC_APP_ENV", appEnvironment);

  await import("./instrumentation-client");

  return sentry.init.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
}

describe("browser instrumentation", () => {
  beforeEach(() => {
    sentry.browserTracingIntegration.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["production", 0.2],
    ["staging", 1],
    ["local", 0],
    ["test", 0],
    ["constructor", 0],
    [undefined, 0],
  ])("samples %s page loads at %s", async (environment, rate) => {
    const options = await initialisedOptions(environment);

    expect(options.tracesSampleRate).toBe(rate);
    expect(options.environment).toBe(environment);
  });

  it("traces page loads and navigations without URL queries or personal data", async () => {
    const options = await initialisedOptions("production");

    expect(sentry.browserTracingIntegration).toHaveBeenCalledOnce();
    expect(sentry.browserTracingIntegration).toHaveBeenCalledWith({
      ignoreResourceSpans: ["resource.img", "resource.other"],
    });
    expect(options.integrations).toEqual([{ name: "BrowserTracing" }]);
    expect(options.dataCollection).toEqual(privateDataCollection);
    expect(options.sendDefaultPii).toBe(false);
    const beforeSendTransaction = options.beforeSendTransaction as (
      event: object,
    ) => unknown;
    expect(
      beforeSendTransaction({
        transaction: "/roles/123e4567-e89b-42d3-a456-426614174000?q=private",
      }),
    ).toEqual({ transaction: "/roles/[id]" });
    expect(typeof options.beforeSend).toBe("function");
    const beforeSendSpan = options.beforeSendSpan as (span: object) => unknown;
    expect(
      beforeSendSpan({
        data: {},
        description: 'button[aria-label="Synthetic Person"]',
      }),
    ).toEqual({ data: {}, description: "button" });

    const origin = new URL(document.URL).origin;
    expect(
      beforeSendSpan({
        data: {
          "url.full": "https://lh3.example.invalid/a/SYNTHETICtoken0123456789",
        },
        description: "https://lh3.example.invalid/a/SYNTHETICtoken0123456789",
        op: "resource.link",
      }),
    ).toEqual({
      data: { "url.full": "https://lh3.example.invalid" },
      description: "https://lh3.example.invalid",
      op: "resource.link",
    });
    expect(
      beforeSendSpan({
        data: {},
        description: `${origin}/_next/static/chunks/app.js?v=1`,
        op: "resource.script",
      }),
    ).toEqual({
      data: {},
      description: `${origin}/_next/static/chunks/app.js`,
      op: "resource.script",
    });
  });

  it("stays disabled without a DSN", async () => {
    vi.resetModules();
    sentry.init.mockClear();
    vi.unstubAllEnvs();
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");

    await import("./instrumentation-client");

    expect(sentry.init.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ enabled: false }),
    );
  });
});
