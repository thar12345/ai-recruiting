// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAgentJobWatches: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@provena/application", () => ({
  loadAgentJobWatches: mocks.loadAgentJobWatches,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadJobWatchData } from "./job-watch-data";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { authUserId: id(2), id: id(1) };
const settledAt = new Date("2026-11-13T10:05:00.000Z");
const watch = {
  costCapMicroUsd: 500_000,
  costMicroUsd: 21_000,
  failureCode: null,
  matchCount: 7,
  nearMissCount: 3,
  roleId: id(8),
  runId: id(9),
  runNumber: 2,
  scannedCount: 40,
  settledAt,
  state: "done",
  toolCallId: id(5),
  watchId: id(4),
};

describe("loadJobWatchData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://x",
    });
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`redirect:${path}`);
    });
    mocks.loadAgentJobWatches.mockResolvedValue({
      outcome: "loaded",
      watches: [watch],
    });
  });

  it("reads the chat's watches as the page and the route carry them", async () => {
    const data = await loadJobWatchData(id(3));

    expect(data.watches).toEqual([
      {
        ...watch,
        settledAt: "2026-11-13T10:05:00.000Z",
      },
    ]);
    expect(mocks.createDatabase).toHaveBeenCalledWith("postgresql://x", {
      runtime: "web",
    });
    expect(mocks.loadAgentJobWatches).toHaveBeenCalledWith(expect.anything(), {
      actorAuthUserId: id(2),
      actorMemberId: id(1),
      conversationId: id(3),
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("gives no watch when the chat cannot be found or the read fails, and still closes", async () => {
    mocks.loadAgentJobWatches.mockResolvedValueOnce({ outcome: "not_found" });
    await expect(loadJobWatchData(id(3))).resolves.toEqual({ watches: [] });

    mocks.loadAgentJobWatches.mockRejectedValueOnce(new Error("down"));
    await expect(loadJobWatchData(id(3))).resolves.toEqual({ watches: [] });

    mocks.loadWebServerConfig.mockImplementationOnce(() => {
      throw new Error("missing");
    });
    await expect(loadJobWatchData(id(3))).resolves.toEqual({ watches: [] });
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });

  it("sends a Member who is no longer allowed away", async () => {
    mocks.loadAgentJobWatches.mockResolvedValueOnce({
      outcome: "actor_forbidden",
    });
    await expect(loadJobWatchData(id(3))).rejects.toThrow(
      "redirect:/not-authorized",
    );
  });
});
