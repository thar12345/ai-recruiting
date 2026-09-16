// @vitest-environment node
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => undefined,
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadHistory: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (load) => {
  const actual = await load<typeof import("@provena/application")>();
  return { ...actual, loadSourcingRunHistory: mocks.loadHistory };
});
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({ webLogger: { error: vi.fn() } }));

import { loadSourcingRunHistoryData } from "./sourcing-run-history-data";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const ids = {
  auth: id("1"),
  company: id("2"),
  member: id("3"),
  role: id("4"),
} as const;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue({ close: mocks.close });
  mocks.requireActiveMember.mockResolvedValue({
    authUserId: ids.auth,
    id: ids.member,
  });
});

describe("loadSourcingRunHistoryData", () => {
  it("loads the protected history and closes the database", async () => {
    mocks.loadHistory.mockResolvedValue({
      history: {
        companyId: ids.company,
        latestRunId: null,
        roleId: ids.role,
        runs: [],
        schemaVersion: 1,
        truncated: false,
      },
      outcome: "ready",
      schemaVersion: 1,
    });
    await expect(loadSourcingRunHistoryData(ids.role)).resolves.toMatchObject({
      history: { roleId: ids.role, runs: [] },
      status: "loaded",
    });
    expect(mocks.loadHistory).toHaveBeenCalledWith(expect.anything(), {
      actorAuthUserId: ids.auth,
      actorMemberId: ids.member,
      roleId: ids.role,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("preserves authorization redirect outside the availability boundary", async () => {
    const signal = new Error("redirect-signal");
    mocks.loadHistory.mockResolvedValue({
      outcome: "forbidden",
      schemaVersion: 1,
    });
    mocks.redirect.mockImplementationOnce(() => {
      throw signal;
    });
    await expect(loadSourcingRunHistoryData(ids.role)).rejects.toBe(signal);
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
