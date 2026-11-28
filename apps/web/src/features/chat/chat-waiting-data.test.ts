// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  listAgentWaitingJobs: vi.fn(),
  linkedInTasksEnabled: vi.fn(),
  loadWebServerConfig: vi.fn(),
  readLinkedInTasksOpen: vi.fn(),
  readTasksOpen: vi.fn(),
  readTriageUnread: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  slackClientApprovalEnabled: vi.fn(),
  triageInboxEnabled: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@provena/application", () => ({
  agentJobWatchLimits: { waitingJobsMaximum: 20 },
  listAgentWaitingJobs: mocks.listAgentWaitingJobs,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/components/product/shell-badge-reads.server", async () => {
  const actual = await vi.importActual<
    typeof import("@/components/product/shell-badge-reads.server")
  >("@/components/product/shell-badge-reads.server");
  return {
    combineTaskReads: actual.combineTaskReads,
    readLinkedInTasksOpen: mocks.readLinkedInTasksOpen,
    readTasksOpen: mocks.readTasksOpen,
    readTriageUnread: mocks.readTriageUnread,
  };
});
vi.mock("@/features/tasks/linkedin-tasks-runtime.server", () => ({
  linkedInTasksEnabled: mocks.linkedInTasksEnabled,
}));
vi.mock("@/features/triage/triage-runtime-availability.server", () => ({
  triageInboxEnabled: mocks.triageInboxEnabled,
}));
vi.mock("@/features/companies/company-slack-channel-data", () => ({
  slackClientApprovalEnabled: mocks.slackClientApprovalEnabled,
}));

import { loadChatWaitingData } from "./chat-waiting-data";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { authUserId: id(2), id: id(1) };
const pair = { actorAuthUserId: id(2), actorMemberId: id(1) };
const pack = {
  companyName: "Example Co",
  conversationId: id(3),
  conversationTitle: null,
  matchCount: 7,
  roleId: id(8),
  roleTitle: "Staff Engineer",
  runNumber: 2,
  settledAt: new Date("2026-11-13T10:00:00.000Z"),
  watchId: id(4),
};

describe("loadChatWaitingData", () => {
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
    mocks.triageInboxEnabled.mockReturnValue(true);
    mocks.slackClientApprovalEnabled.mockReturnValue(true);
    mocks.linkedInTasksEnabled.mockReturnValue(false);
    mocks.listAgentWaitingJobs.mockResolvedValue({
      outcome: "loaded",
      packs: [pack],
    });
    mocks.readTriageUnread.mockResolvedValue({ count: 4, status: "ready" });
    mocks.readTasksOpen.mockResolvedValue({ count: 2, status: "ready" });
  });

  it("reads the packs, the unread triage replies and the open tasks on one handle", async () => {
    await expect(loadChatWaitingData()).resolves.toEqual({
      packs: { items: [pack], status: "ready" },
      tasks: { count: 2, status: "ready" },
      triage: { count: 4, status: "ready" },
    });
    expect(mocks.createDatabase).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).toHaveBeenCalledWith("postgresql://x", {
      runtime: "web",
    });
    expect(mocks.listAgentWaitingJobs).toHaveBeenCalledWith(expect.anything(), {
      ...pair,
      limit: 20,
    });
    expect(mocks.readTriageUnread).toHaveBeenCalledWith(
      expect.anything(),
      pair,
    );
    expect(mocks.readTasksOpen).toHaveBeenCalledWith(expect.anything(), pair);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("makes no triage read and gives no triage group while the triage gate is closed", async () => {
    mocks.triageInboxEnabled.mockReturnValue(false);
    const data = await loadChatWaitingData();
    expect(data.triage).toEqual({ status: "closed" });
    expect(mocks.readTriageUnread).not.toHaveBeenCalled();
    expect(data.tasks).toEqual({ count: 2, status: "ready" });
    expect(data.packs.status).toBe("ready");
  });

  it("makes no tasks read and gives no tasks group while the Slack approval gate is closed", async () => {
    mocks.slackClientApprovalEnabled.mockReturnValue(false);
    const data = await loadChatWaitingData();
    expect(data.tasks).toEqual({ status: "closed" });
    expect(mocks.readTasksOpen).not.toHaveBeenCalled();
    expect(data.triage).toEqual({ count: 4, status: "ready" });
  });

  it("still reads the packs when both gates are closed", async () => {
    mocks.triageInboxEnabled.mockReturnValue(false);
    mocks.slackClientApprovalEnabled.mockReturnValue(false);
    await expect(loadChatWaitingData()).resolves.toEqual({
      packs: { items: [pack], status: "ready" },
      tasks: { status: "closed" },
      triage: { status: "closed" },
    });
    expect(mocks.readTriageUnread).not.toHaveBeenCalled();
    expect(mocks.readTasksOpen).not.toHaveBeenCalled();
  });

  it("hides only the group whose read failed", async () => {
    mocks.listAgentWaitingJobs.mockRejectedValueOnce(new Error("down"));
    mocks.readTriageUnread.mockResolvedValueOnce({ status: "unavailable" });
    await expect(loadChatWaitingData()).resolves.toEqual({
      packs: { status: "unavailable" },
      tasks: { count: 2, status: "ready" },
      triage: { status: "unavailable" },
    });

    mocks.listAgentWaitingJobs.mockResolvedValueOnce({
      outcome: "invalid_request",
    });
    mocks.readTasksOpen.mockResolvedValueOnce({ status: "unavailable" });
    await expect(loadChatWaitingData()).resolves.toMatchObject({
      packs: { status: "unavailable" },
      tasks: { status: "unavailable" },
      triage: { count: 4, status: "ready" },
    });
  });

  it("reports every open group unavailable when the database cannot be opened, and a closed one closed", async () => {
    mocks.triageInboxEnabled.mockReturnValue(false);
    mocks.loadWebServerConfig.mockImplementationOnce(() => {
      throw new Error("missing");
    });
    await expect(loadChatWaitingData()).resolves.toEqual({
      packs: { status: "unavailable" },
      tasks: { status: "unavailable" },
      triage: { status: "closed" },
    });
    expect(mocks.listAgentWaitingJobs).not.toHaveBeenCalled();
  });

  it("never reads LinkedIn tasks in a Slack-only configuration", async () => {
    await expect(loadChatWaitingData()).resolves.toEqual({
      packs: { items: [pack], status: "ready" },
      tasks: { count: 2, status: "ready" },
      triage: { count: 4, status: "ready" },
    });
    mocks.readTasksOpen.mockResolvedValueOnce({ status: "unavailable" });
    await expect(loadChatWaitingData()).resolves.toMatchObject({
      tasks: { status: "unavailable" },
    });
    expect(mocks.readLinkedInTasksOpen).not.toHaveBeenCalled();
  });

  it("adds open LinkedIn sender tasks to the tasks group on the same handle", async () => {
    mocks.linkedInTasksEnabled.mockReturnValue(true);
    mocks.readLinkedInTasksOpen.mockResolvedValue({
      count: 1,
      status: "ready",
    });
    await expect(loadChatWaitingData()).resolves.toMatchObject({
      tasks: { count: 3, status: "ready" },
    });
    expect(mocks.readLinkedInTasksOpen).toHaveBeenCalledWith(
      expect.anything(),
      pair,
    );
    expect(mocks.createDatabase).toHaveBeenCalledOnce();
  });

  it("opens the tasks group for LinkedIn alone and reads no Slack count", async () => {
    mocks.slackClientApprovalEnabled.mockReturnValue(false);
    mocks.linkedInTasksEnabled.mockReturnValue(true);
    mocks.readLinkedInTasksOpen.mockResolvedValue({
      count: 0,
      status: "ready",
    });
    await expect(loadChatWaitingData()).resolves.toMatchObject({
      tasks: { count: 0, status: "ready" },
    });
    expect(mocks.readTasksOpen).not.toHaveBeenCalled();
  });

  it("makes the tasks group unavailable, never partial, when either task read fails", async () => {
    mocks.linkedInTasksEnabled.mockReturnValue(true);
    mocks.readLinkedInTasksOpen.mockResolvedValueOnce({
      status: "unavailable",
    });
    await expect(loadChatWaitingData()).resolves.toMatchObject({
      tasks: { status: "unavailable" },
      triage: { count: 4, status: "ready" },
    });
    mocks.readLinkedInTasksOpen.mockResolvedValueOnce({
      count: 5,
      status: "ready",
    });
    mocks.readTasksOpen.mockResolvedValueOnce({ status: "unavailable" });
    await expect(loadChatWaitingData()).resolves.toMatchObject({
      tasks: { status: "unavailable" },
    });
  });

  it("reports the tasks group unavailable when only LinkedIn is open and the database cannot be opened", async () => {
    mocks.slackClientApprovalEnabled.mockReturnValue(false);
    mocks.linkedInTasksEnabled.mockReturnValue(true);
    mocks.loadWebServerConfig.mockImplementationOnce(() => {
      throw new Error("missing");
    });
    await expect(loadChatWaitingData()).resolves.toMatchObject({
      tasks: { status: "unavailable" },
    });
  });

  it("closes the handle after a failure too", async () => {
    mocks.listAgentWaitingJobs.mockRejectedValueOnce(new Error("down"));
    await loadChatWaitingData();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("sends a Member who is no longer allowed away, after closing the handle", async () => {
    mocks.listAgentWaitingJobs.mockResolvedValueOnce({
      outcome: "actor_forbidden",
    });
    await expect(loadChatWaitingData()).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
