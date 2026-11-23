// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  countOpenLinkedInSenderTasks: vi.fn(),
  countOpenOperatorTasks: vi.fn(),
  createDatabase: vi.fn(),
  linkedInTasksEnabled: vi.fn(),
  loadTriageBadge: vi.fn(),
  requireActiveMember: vi.fn(),
  slackClientApprovalEnabled: vi.fn(),
  triageInboxEnabled: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({ webLogger: { warn: mocks.warn } }));
vi.mock("@/features/triage/triage-runtime-availability.server", () => ({
  triageInboxEnabled: mocks.triageInboxEnabled,
}));
vi.mock("@/features/companies/company-slack-channel-data", () => ({
  slackClientApprovalEnabled: mocks.slackClientApprovalEnabled,
}));
vi.mock("@/features/tasks/linkedin-tasks-runtime.server", () => ({
  linkedInTasksEnabled: mocks.linkedInTasksEnabled,
}));

import { shellBadgesResponseSchema } from "@/components/product/shell-badges-contract";

import { GET, runtime } from "./route";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { authUserId: id(2), id: id(1) };
const pair = { actorAuthUserId: actor.authUserId, actorMemberId: actor.id };

async function read() {
  const response = await GET();
  const body: unknown = response.status === 200 ? await response.json() : null;
  return { body, response };
}

describe("shell badges route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.triageInboxEnabled.mockReturnValue(true);
    mocks.slackClientApprovalEnabled.mockReturnValue(true);
    mocks.linkedInTasksEnabled.mockReturnValue(false);
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      countOpenLinkedInSenderTasks: mocks.countOpenLinkedInSenderTasks,
      countOpenOperatorTasks: mocks.countOpenOperatorTasks,
      loadTriageBadge: mocks.loadTriageBadge,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.loadTriageBadge.mockResolvedValue({
      count: 4,
      generatedAt: "2026-10-14T12:00:00.000Z",
      linkedinReviewCount: 0,
      outcome: "loaded",
    });
    mocks.countOpenOperatorTasks.mockResolvedValue({
      count: 2,
      outcome: "loaded",
    });
  });

  it("runs on the Node.js runtime", () => {
    expect(runtime).toBe("nodejs");
  });

  it("verifies the Member once and reads both counts through one handle", async () => {
    const { body, response } = await read();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const parsed = shellBadgesResponseSchema.parse(body);
    expect(parsed).toMatchObject({ tasksOpen: 2, triageUnread: 4 });
    expect(parsed.readAt).toBeGreaterThan(0);
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.loadTriageBadge).toHaveBeenCalledWith(pair);
    expect(mocks.countOpenOperatorTasks).toHaveBeenCalledWith(pair);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("makes no database read at all while both gates are closed", async () => {
    mocks.triageInboxEnabled.mockReturnValue(false);
    mocks.slackClientApprovalEnabled.mockReturnValue(false);

    const { body, response } = await read();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ tasksOpen: null, triageUnread: null });
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reads only the Triage count while the Tasks gate is closed", async () => {
    mocks.slackClientApprovalEnabled.mockReturnValue(false);

    const { body } = await read();

    expect(body).toMatchObject({ tasksOpen: null, triageUnread: 4 });
    expect(mocks.countOpenOperatorTasks).not.toHaveBeenCalled();
  });

  it("reads only the Tasks count while the Triage gate is closed", async () => {
    mocks.triageInboxEnabled.mockReturnValue(false);

    const { body } = await read();

    expect(body).toMatchObject({ tasksOpen: 2, triageUnread: null });
    expect(mocks.loadTriageBadge).not.toHaveBeenCalled();
  });

  it("draws no badge for a zero count", async () => {
    mocks.loadTriageBadge.mockResolvedValue({
      count: 0,
      generatedAt: "2026-10-14T12:00:00.000Z",
      linkedinReviewCount: 0,
      outcome: "loaded",
    });
    mocks.countOpenOperatorTasks.mockResolvedValue({
      count: 0,
      outcome: "loaded",
    });

    const { body } = await read();

    expect(body).toMatchObject({ tasksOpen: null, triageUnread: null });
  });

  it("answers null, never zero, for a read that failed or was refused", async () => {
    mocks.loadTriageBadge.mockRejectedValue(new Error("connection reset"));
    mocks.countOpenOperatorTasks.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    const { body, response } = await read();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ tasksOpen: null, triageUnread: null });
    expect(mocks.warn).toHaveBeenCalledWith(
      { badge: "triage" },
      "shell_badge_read_failed",
    );
    expect(mocks.warn).toHaveBeenCalledWith(
      { badge: "tasks", outcome: "actor_forbidden" },
      "shell_badge_read_refused",
    );
  });

  it("keeps one count when the other read fails", async () => {
    mocks.countOpenOperatorTasks.mockRejectedValue(new Error("down"));

    const { body } = await read();

    expect(body).toMatchObject({ tasksOpen: null, triageUnread: 4 });
  });

  it("never reads LinkedIn tasks while their gate is closed", async () => {
    await read();
    expect(mocks.countOpenLinkedInSenderTasks).not.toHaveBeenCalled();
  });

  it("adds the LinkedIn sender count to the Tasks badge on the same handle", async () => {
    mocks.linkedInTasksEnabled.mockReturnValue(true);
    mocks.countOpenLinkedInSenderTasks.mockResolvedValue({
      count: 1,
      outcome: "loaded",
    });

    const { body } = await read();

    expect(body).toMatchObject({ tasksOpen: 3, triageUnread: 4 });
    expect(mocks.countOpenLinkedInSenderTasks).toHaveBeenCalledWith(pair);
    expect(mocks.createDatabase).toHaveBeenCalledOnce();
  });

  it("reads LinkedIn tasks alone when only their gate is open", async () => {
    mocks.triageInboxEnabled.mockReturnValue(false);
    mocks.slackClientApprovalEnabled.mockReturnValue(false);
    mocks.linkedInTasksEnabled.mockReturnValue(true);
    mocks.countOpenLinkedInSenderTasks.mockResolvedValue({
      count: 2,
      outcome: "loaded",
    });

    const { body } = await read();

    expect(body).toMatchObject({ tasksOpen: 2, triageUnread: null });
    expect(mocks.countOpenOperatorTasks).not.toHaveBeenCalled();
  });

  it("draws no Tasks number when either task read fails", async () => {
    mocks.linkedInTasksEnabled.mockReturnValue(true);
    mocks.countOpenLinkedInSenderTasks.mockRejectedValue(new Error("down"));

    const { body } = await read();

    expect(body).toMatchObject({ tasksOpen: null, triageUnread: 4 });
  });

  it("lets the guard's rejection stop everything before a gate or the database", async () => {
    mocks.requireActiveMember.mockRejectedValue(
      new Error("synthetic auth redirect"),
    );

    await expect(GET()).rejects.toThrow("synthetic auth redirect");
    expect(mocks.triageInboxEnabled).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("answers 503 when the database cannot be opened", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("missing url");
    });

    const { response } = await read();

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("does not fail the answer when closing the database fails", async () => {
    mocks.close.mockRejectedValue(new Error("close failed"));

    const { response } = await read();

    expect(response.status).toBe(200);
  });
});
