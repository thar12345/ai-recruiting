import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isMarketRefreshAvailable } from "./market-refresh";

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
