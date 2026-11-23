import { describe, expect, it, vi } from "vitest";
import { createHeyReachInboxPolling } from "./heyreach-inbox";

vi.mock("server-only", () => ({}));

describe("HeyReach inbox composition", () => {
  const available = {
    heyReachApiKey: "synthetic-key",
    heyReachWorkspaceId: "123",
    heyReachInboxEnabled: true,
  };
  const unavailableConfigurations: readonly Parameters<
    typeof createHeyReachInboxPolling
  >[0][] = [
    { ...available, heyReachInboxEnabled: false },
    { heyReachInboxEnabled: true, heyReachWorkspaceId: "123" },
    { heyReachInboxEnabled: true, heyReachApiKey: "synthetic-key" },
  ];
  it.each(unavailableConfigurations)(
    "requires the inbox gate, key and exact workspace",
    (config) => {
      const fetchApi = vi.fn<typeof fetch>();
      expect(createHeyReachInboxPolling(config, fetchApi)).toEqual({
        provider: null,
        workspaceId: null,
      });
      expect(fetchApi).not.toHaveBeenCalled();
    },
  );
  it("composes a read-only adapter without making a provider call", () => {
    const fetchApi = vi.fn<typeof fetch>();
    const result = createHeyReachInboxPolling(available, fetchApi);
    expect(result.workspaceId).toBe("123");
    expect(typeof result.provider?.discover).toBe("function");
    expect(typeof result.provider?.readThread).toBe("function");
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
