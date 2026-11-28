// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createHeyReachAccountHealth } from "./heyreach-account-health";

describe("HeyReach health composition", () => {
  it("does not select a provider without both key and workspace", () => {
    const fetchApi = vi.fn<typeof fetch>();
    expect(createHeyReachAccountHealth({}, fetchApi).provider).toBeNull();
    expect(
      createHeyReachAccountHealth(
        { heyReachApiKey: "synthetic-not-used" },
        fetchApi,
      ).provider,
    ).toBeNull();
    expect(
      createHeyReachAccountHealth({ heyReachWorkspaceId: "12" }, fetchApi)
        .provider,
    ).toBeNull();
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("keeps read-only observation available while positive login is off", () => {
    const fetchApi = vi.fn<typeof fetch>();
    const config = {
      heyReachApiKey: "synthetic-not-used",
      heyReachWorkspaceId: "12",
      heyReachConnectionEnabled: false,
    };
    const health = createHeyReachAccountHealth(config, fetchApi);
    expect(health.workspaceId).toBe("12");
    expect(Object.keys(health.provider ?? {})).toEqual(["observe"]);
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
