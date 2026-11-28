// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { linkedInTaskFixture, taskFixture } from "./tasks-test-fixture";
const mocks = vi.hoisted(() => ({
  slackEnabled: vi.fn(),
  linkedInEnabled: vi.fn(),
  member: vi.fn(),
  create: vi.fn(),
  close: vi.fn(),
  loadSlack: vi.fn(),
  countSlack: vi.fn(),
  loadLinkedIn: vi.fn(),
  countLinkedIn: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
vi.mock("@/features/companies/company-slack-channel-data", () => ({
  slackClientApprovalEnabled: mocks.slackEnabled,
}));
vi.mock("./linkedin-tasks-runtime.server", () => ({
  linkedInTasksEnabled: mocks.linkedInEnabled,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.member,
}));
import { loadTasksBadgeData, loadTasksPageData } from "./tasks-data";

const id = "00000000-0000-4000-8000-000000000001";
const authId = "00000000-0000-4000-8000-000000000002";
const pair = { actorMemberId: id, actorAuthUserId: authId };
const slackTask = taskFixture({ createdAt: "2026-09-23T11:00:00Z" });
const olderSlack = taskFixture({
  id: "00000000-0000-4000-8000-000000000009",
  createdAt: "2026-09-23T09:00:00Z",
});
const linkedInTask = linkedInTaskFixture({
  createdAt: "2026-09-23T10:30:00Z",
});
function slackLoaded(rows = [slackTask, olderSlack], truncated = false) {
  return {
    schemaVersion: 1,
    outcome: "loaded",
    generatedAt: "2026-09-23T12:00:00Z",
    rows,
    truncated,
  };
}
function linkedInLoaded(rows = [linkedInTask], truncated = false) {
  return {
    outcome: "loaded",
    generatedAt: "2026-09-23T12:00:01Z",
    rows,
    truncated,
  };
}

describe("Tasks page and badge data across sources", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.slackEnabled.mockReturnValue(true);
    mocks.linkedInEnabled.mockReturnValue(true);
    mocks.member.mockResolvedValue({ id, authUserId: authId });
    mocks.close.mockResolvedValue(undefined);
    mocks.create.mockReturnValue({
      loadOperatorTasks: mocks.loadSlack,
      countOpenOperatorTasks: mocks.countSlack,
      loadLinkedInSenderTasks: mocks.loadLinkedIn,
      countOpenLinkedInSenderTasks: mocks.countLinkedIn,
      close: mocks.close,
    });
    mocks.loadSlack.mockResolvedValue(slackLoaded());
    mocks.loadLinkedIn.mockResolvedValue(linkedInLoaded());
  });

  it("keeps a Slack-only configuration exactly as before and never reads LinkedIn", async () => {
    mocks.linkedInEnabled.mockReturnValue(false);
    expect(await loadTasksPageData()).toEqual({
      status: "ready",
      generatedAt: "2026-09-23T12:00:00Z",
      rows: [
        { source: "slack", task: slackTask },
        { source: "slack", task: olderSlack },
      ],
      truncated: false,
      sources: { slack: "ready", linkedin: "closed" },
    });
    expect(mocks.loadSlack).toHaveBeenCalledWith({ ...pair, limit: 100 });
    expect(mocks.loadLinkedIn).not.toHaveBeenCalled();
    mocks.loadSlack.mockResolvedValueOnce({ outcome: "actor_forbidden" });
    expect(await loadTasksPageData()).toEqual({ status: "unavailable" });
    expect(mocks.loadLinkedIn).not.toHaveBeenCalled();
  });

  it("makes no read and no auth call with both gates closed", async () => {
    mocks.slackEnabled.mockReturnValue(false);
    mocks.linkedInEnabled.mockReturnValue(false);
    expect(await loadTasksPageData()).toEqual({ status: "unavailable" });
    expect(await loadTasksBadgeData()).toBeNull();
    expect(mocks.member).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("merges both sources open first and newest first on one handle", async () => {
    const dismissedLinkedIn = linkedInTaskFixture({
      id: "00000000-0000-4000-8000-000000000111",
      status: "dismissed",
      dismissedAt: "2026-09-23T11:30:00Z",
      createdAt: "2026-09-23T11:45:00Z",
    });
    mocks.loadLinkedIn.mockResolvedValue(
      linkedInLoaded([linkedInTask, dismissedLinkedIn], true),
    );
    const state = await loadTasksPageData();
    expect(state).toMatchObject({
      status: "ready",
      generatedAt: "2026-09-23T12:00:00Z",
      truncated: true,
      sources: { slack: "ready", linkedin: "ready" },
    });
    expect(
      state.status === "ready"
        ? state.rows.map((row) => [row.source, row.task.id])
        : null,
    ).toEqual([
      ["slack", slackTask.id],
      ["linkedin", linkedInTask.id],
      ["slack", olderSlack.id],
      ["linkedin", dismissedLinkedIn.id],
    ]);
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.loadLinkedIn).toHaveBeenCalledWith({ ...pair, limit: 100 });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("never blanks Slack tasks when the LinkedIn read fails or is refused", async () => {
    mocks.loadLinkedIn
      .mockRejectedValueOnce(new Error("private detail"))
      .mockResolvedValueOnce({ outcome: "actor_forbidden" });
    for (let attempt = 0; attempt < 2; attempt += 1)
      expect(await loadTasksPageData()).toEqual({
        status: "ready",
        generatedAt: "2026-09-23T12:00:00Z",
        rows: [
          { source: "slack", task: slackTask },
          { source: "slack", task: olderSlack },
        ],
        truncated: false,
        sources: { slack: "ready", linkedin: "unavailable" },
      });
  });

  it("shows LinkedIn tasks when the Slack read fails, and is unavailable only when both fail", async () => {
    mocks.loadSlack.mockRejectedValueOnce(new Error("down"));
    expect(await loadTasksPageData()).toEqual({
      status: "ready",
      generatedAt: "2026-09-23T12:00:01Z",
      rows: [{ source: "linkedin", task: linkedInTask }],
      truncated: false,
      sources: { slack: "unavailable", linkedin: "ready" },
    });
    mocks.loadSlack.mockResolvedValueOnce({ outcome: "actor_forbidden" });
    mocks.loadLinkedIn.mockResolvedValueOnce({ outcome: "actor_forbidden" });
    expect(await loadTasksPageData()).toEqual({ status: "unavailable" });
    mocks.slackEnabled.mockReturnValue(false);
    mocks.loadLinkedIn.mockResolvedValueOnce({ outcome: "actor_forbidden" });
    expect(await loadTasksPageData()).toEqual({ status: "unavailable" });
  });

  it("is unavailable when the database cannot be opened", async () => {
    mocks.create.mockImplementationOnce(() => {
      throw new Error("missing url");
    });
    expect(await loadTasksPageData()).toEqual({ status: "unavailable" });
  });

  it("counts a Slack-only badge exactly as before", async () => {
    mocks.linkedInEnabled.mockReturnValue(false);
    mocks.countSlack
      .mockResolvedValueOnce({ outcome: "loaded", count: 3 })
      .mockResolvedValueOnce({ outcome: "loaded", count: 0 })
      .mockResolvedValueOnce({ outcome: "actor_forbidden" });
    expect(await loadTasksBadgeData()).toBe(3);
    expect(await loadTasksBadgeData()).toBeNull();
    expect(await loadTasksBadgeData()).toBeNull();
    expect(mocks.countLinkedIn).not.toHaveBeenCalled();
  });

  it("sums both counts and draws no number when either read fails", async () => {
    mocks.countSlack.mockResolvedValue({ outcome: "loaded", count: 2 });
    mocks.countLinkedIn
      .mockResolvedValueOnce({ outcome: "loaded", count: 1 })
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce({ outcome: "actor_forbidden" });
    expect(await loadTasksBadgeData()).toBe(3);
    expect(mocks.countLinkedIn).toHaveBeenCalledWith(pair);
    expect(await loadTasksBadgeData()).toBeNull();
    expect(await loadTasksBadgeData()).toBeNull();
    mocks.slackEnabled.mockReturnValue(false);
    mocks.countLinkedIn.mockResolvedValueOnce({ outcome: "loaded", count: 4 });
    expect(await loadTasksBadgeData()).toBe(4);
  });
});
