// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createHeyReachStagePreparation } from "./heyreach-stage-preparation";

describe("HeyReach inactive preparation composition", () => {
  const configured = {
    heyReachPreparationEnabled: true,
    heyReachApiKey: "synthetic-key",
    heyReachWorkspaceId: "12",
  };
  it.each([
    { heyReachPreparationEnabled: false },
    { heyReachPreparationEnabled: true },
    { heyReachPreparationEnabled: true, heyReachApiKey: "synthetic-key" },
    { heyReachPreparationEnabled: true, heyReachWorkspaceId: "12" },
    {
      ...configured,
      heyReachPreparationEnabled: false,
      heyReachConnectionEnabled: true,
    },
  ])(
    "keeps mutation disabled without its own gate, key and scope",
    (config) => {
      const fetchApi = vi.fn<typeof fetch>();
      expect(createHeyReachStagePreparation(config, fetchApi)).toEqual({
        provider: null,
        workspaceId: null,
      });
      expect(fetchApi).not.toHaveBeenCalled();
    },
  );
  it("selects the adapter without contacting HeyReach", () => {
    const fetchApi = vi.fn<typeof fetch>();
    const runtime = createHeyReachStagePreparation(configured, fetchApi);
    expect(runtime.provider).not.toBeNull();
    expect(runtime.workspaceId).toBe("12");
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
