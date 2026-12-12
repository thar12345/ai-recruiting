// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSourcingBrief: vi.fn(),
  loadWebServerConfig: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadSourcingBrief: mocks.loadSourcingBrief,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { emptySourcingBrief } from "@provena/contracts";

import { loadSourcingBriefData } from "./sourcing-brief-data";

const conversationId = "00000000-0000-4000-8000-000000000201";
const roleId = "00000000-0000-4000-8000-000000000202";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue({
    authUserId: "00000000-0000-4000-8000-000000000102",
    id: "00000000-0000-4000-8000-000000000101",
  });
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic",
  });
  mocks.createDatabase.mockReturnValue({ close: mocks.close });
  mocks.close.mockResolvedValue(undefined);
});

describe("loadSourcingBriefData", () => {
  it("returns the newest brief with whether the reader may answer", async () => {
    const brief = emptySourcingBrief(null);
    mocks.loadSourcingBrief.mockResolvedValue({
      brief,
      ok: true,
      state: "loaded",
      versionNumber: 4,
    });
    expect(await loadSourcingBriefData(conversationId, roleId, true)).toEqual({
      brief,
      canAnswer: true,
      conversationId,
      roleId,
      versionNumber: 4,
    });
    expect(
      (await loadSourcingBriefData(conversationId, roleId, false))?.canAnswer,
    ).toBe(false);
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });

  it("is null without a Role, without a brief, when it cannot be read and when the read fails", async () => {
    expect(await loadSourcingBriefData(conversationId, null, true)).toBeNull();
    expect(mocks.createDatabase).not.toHaveBeenCalled();

    mocks.loadSourcingBrief.mockResolvedValue({ ok: true, state: "none" });
    expect(
      await loadSourcingBriefData(conversationId, roleId, true),
    ).toBeNull();
    mocks.loadSourcingBrief.mockResolvedValue({
      error: { code: "sourcing_brief_unreadable" },
      ok: false,
    });
    expect(
      await loadSourcingBriefData(conversationId, roleId, true),
    ).toBeNull();
    mocks.loadSourcingBrief.mockRejectedValue(new Error("down"));
    expect(
      await loadSourcingBriefData(conversationId, roleId, true),
    ).toBeNull();
    expect(mocks.close).toHaveBeenCalledTimes(3);
  });
});
