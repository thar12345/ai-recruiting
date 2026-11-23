import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  isMarketNewsAvailable,
  isMarketRefreshAvailable,
} from "./market-refresh";

describe("isMarketRefreshAvailable", () => {
  it("needs the gate and the Exa key together", () => {
    expect(
      isMarketRefreshAvailable({
        exaApiKey: "synthetic-exa-key",
        marketRefreshEnabled: true,
      }),
    ).toBe(true);
    expect(isMarketRefreshAvailable({ marketRefreshEnabled: true })).toBe(
      false,
    );
    expect(
      isMarketRefreshAvailable({
        exaApiKey: "synthetic-exa-key",
        marketRefreshEnabled: false,
      }),
    ).toBe(false);
    expect(isMarketRefreshAvailable({ marketRefreshEnabled: false })).toBe(
      false,
    );
  });
});

describe("isMarketNewsAvailable", () => {
  it("needs the gate and the OpenAI key together, and not the Exa key", () => {
    expect(
      isMarketNewsAvailable({
        marketRefreshEnabled: true,
        openAiApiKey: "synthetic-openai-key",
      }),
    ).toBe(true);
    expect(isMarketNewsAvailable({ marketRefreshEnabled: true })).toBe(false);
    expect(
      isMarketNewsAvailable({
        marketRefreshEnabled: false,
        openAiApiKey: "synthetic-openai-key",
      }),
    ).toBe(false);
    expect(isMarketNewsAvailable({ marketRefreshEnabled: false })).toBe(false);
  });
});
