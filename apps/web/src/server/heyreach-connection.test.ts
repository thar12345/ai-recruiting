// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  create: vi.fn(),
  unavailable: { connect: vi.fn() },
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@provena/integrations/heyreach/connection", () => ({
  createHeyReachLogin: mocks.create,
  unavailableHeyReachLogin: mocks.unavailable,
}));
import { heyReachConnectionAdapter } from "./heyreach-connection";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.mockReturnValue({
    heyReachApiKey: "synthetic-key",
    heyReachWorkspaceId: "42",
    heyReachConnectionEnabled: true,
  });
});
describe("HeyReach connection composition", () => {
  it("refuses another workspace before constructing an adapter", () => {
    expect(heyReachConnectionAdapter("99", true)).toBe(mocks.unavailable);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("uses the positive gate while preserving scoped status readback", () => {
    mocks.config.mockReturnValue({
      heyReachApiKey: "synthetic-key",
      heyReachWorkspaceId: "42",
      heyReachConnectionEnabled: false,
    });
    expect(heyReachConnectionAdapter("42", true)).toBe(mocks.unavailable);
    heyReachConnectionAdapter("42", false);
    expect(mocks.create).toHaveBeenCalledWith({
      apiKey: "synthetic-key",
      fetchApi: fetch,
    });
  });
  it("fails closed without key or configured workspace", () => {
    mocks.config.mockReturnValue({ heyReachConnectionEnabled: true });
    expect(heyReachConnectionAdapter("42", false)).toBe(mocks.unavailable);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
