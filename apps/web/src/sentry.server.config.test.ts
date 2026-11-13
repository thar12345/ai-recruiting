// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  init: vi.fn(),
  pinoIntegration: vi.fn(() => ({ name: "Pino" })),
  vercelAIIntegration: vi.fn((options: unknown) => ({
    name: "VercelAI",
    options,
  })),
}));

vi.mock("@sentry/nextjs", () => mocks);
vi.mock("@provena/observability/sentry", () => ({
  scrubSentryEvent: (event: unknown) => event,
}));

describe("the server Sentry configuration", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("never records what the AI SDK sends to or receives from the model", async () => {
    await import("./sentry.server.config");
    expect(mocks.vercelAIIntegration).toHaveBeenCalledExactlyOnceWith({
      recordInputs: false,
      recordOutputs: false,
    });
    const options = mocks.init.mock.calls[0]?.[0] as {
      integrations: { name: string }[];
      sendDefaultPii: boolean;
    };
    expect(options.integrations.map((integration) => integration.name)).toEqual(
      ["Pino", "VercelAI"],
    );
    expect(options.sendDefaultPii).toBe(false);
  });
});
