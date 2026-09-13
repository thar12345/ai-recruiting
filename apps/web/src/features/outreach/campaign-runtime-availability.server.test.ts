// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ loadWebServerConfig: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));

import { campaignReleaseRuntimeAvailable } from "./campaign-runtime-availability.server";

afterEach(() => vi.clearAllMocks());

describe("campaign release runtime availability", () => {
  it.each([false, true])(
    "returns the parsed web release decision %s",
    (enabled) => {
      mocks.loadWebServerConfig.mockReturnValue({
        sendingReleaseEnabled: enabled,
      });

      expect(campaignReleaseRuntimeAvailable()).toBe(enabled);
    },
  );

  it("fails closed when runtime configuration cannot be read", () => {
    mocks.loadWebServerConfig.mockImplementation(() => {
      throw new Error("invalid runtime configuration");
    });

    expect(campaignReleaseRuntimeAvailable()).toBe(false);
  });
});
