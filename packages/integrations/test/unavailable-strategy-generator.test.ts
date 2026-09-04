import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { unavailableStrategyGenerator } from "../src/strategy/unavailable-strategy-generator.js";

describe("unavailable Strategy generator", () => {
  it("fails closed without inspecting input or making a provider call", async () => {
    await expect(
      unavailableStrategyGenerator.generate({} as never),
    ).resolves.toEqual({
      errorCode: "provider_not_configured",
      inputTokenCount: 0,
      outcome: "failed",
      outputTokenCount: 0,
      providerResponseId: null,
      usageMeasurementStatus: "unknown",
    });
  });
});
