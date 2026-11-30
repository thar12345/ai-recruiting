// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createHeyReachManualReply } from "./heyreach-manual-reply";

describe("HeyReach manual reply composition", () => {
  const configured = {
    heyReachManualReplyEnabled: true,
    heyReachApiKey: "synthetic-key",
    heyReachWorkspaceId: "12",
  };
  it.each([
    { heyReachManualReplyEnabled: false },
    { heyReachManualReplyEnabled: true },
    { heyReachManualReplyEnabled: true, heyReachApiKey: "synthetic-key" },
    { heyReachManualReplyEnabled: true, heyReachWorkspaceId: "12" },
    {
      ...configured,
      heyReachManualReplyEnabled: false,
      heyReachControlsEnabled: true,
      heyReachInboxEnabled: true,
      heyReachPreparationEnabled: true,
    },
  ])("stays disabled without its own gate, key and workspace", (config) => {
    const fetchApi = vi.fn<typeof fetch>();
    expect(createHeyReachManualReply(config, fetchApi)).toEqual({
      provider: null,
      workspaceId: null,
      credentialSha256: null,
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("exposes only sendMessage without contacting HeyReach", () => {
    const fetchApi = vi.fn<typeof fetch>();
    const runtime = createHeyReachManualReply(configured, fetchApi);
    expect(runtime.workspaceId).toBe("12");
    expect(Object.keys(runtime.provider ?? {})).toEqual(["sendMessage"]);
    expect(runtime.credentialSha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(JSON.stringify(runtime)).not.toContain(configured.heyReachApiKey);
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
