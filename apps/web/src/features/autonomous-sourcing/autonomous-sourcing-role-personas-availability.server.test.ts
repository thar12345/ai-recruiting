// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ loadWebServerConfig: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));

import { autonomousSourcingRolePersonasEnabled } from "./autonomous-sourcing-role-personas-availability.server";

describe("autonomousSourcingRolePersonasEnabled", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("is open only when the configuration says so", () => {
    mocks.loadWebServerConfig.mockReturnValue({
      autonomousSourcingRolePersonasEnabled: true,
    });
    expect(autonomousSourcingRolePersonasEnabled()).toBe(true);
    mocks.loadWebServerConfig.mockReturnValue({
      autonomousSourcingRolePersonasEnabled: false,
    });
    expect(autonomousSourcingRolePersonasEnabled()).toBe(false);
  });

  it("stays closed when the configuration cannot be read", () => {
    mocks.loadWebServerConfig.mockImplementation(() => {
      throw new Error("synthetic private configuration");
    });
    expect(autonomousSourcingRolePersonasEnabled()).toBe(false);
  });
});
