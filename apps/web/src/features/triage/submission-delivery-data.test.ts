// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  loadThread: vi.fn(),
  loadDelivery: vi.fn(),
  loadHistoricalReplyReviews: vi.fn(),
  toView: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/features/companies/company-slack-channel-data", () => ({
  slackClientApprovalEnabled: mocks.gate,
}));
vi.mock("./triage-runtime-availability.server", () => ({
  triageReplySendEnabled: () => false,
}));
vi.mock("./triage-read", () => ({
  runTriageRead: (
    _region: string,
    work: (db: unknown, actor: unknown) => unknown,
  ) =>
    work(
      {
        loadTriageThread: mocks.loadThread,
        loadSubmissionDeliveryState: mocks.loadDelivery,
        loadHistoricalReplyReviews: mocks.loadHistoricalReplyReviews,
      },
      {
        actorAuthUserId: "11111111-1111-4111-8111-111111111111",
        actorMemberId: "22222222-2222-4222-8222-222222222222",
      },
    ),
  triageReadRefused: () => ({ status: "unavailable" }),
}));
vi.mock("./view-model", () => ({ toTriageThreadView: mocks.toView }));

import { loadTriageThreadData } from "./thread-data";

describe("Triage delivery read boundary", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.gate.mockReturnValue(true);
    mocks.loadThread.mockResolvedValue({
      outcome: "loaded",
      thread: { subject: "Synthetic thread" },
      generatedAt: "2026-09-23T10:00:00Z",
    });
    mocks.loadDelivery.mockResolvedValue({ outcome: "loaded", delivery: null });
    mocks.loadHistoricalReplyReviews.mockResolvedValue({
      outcome: "loaded",
      conversationId: "thread-id",
      triageLockVersion: 3,
      replies: [],
    });
    mocks.toView.mockImplementation((thread, generatedAt, options) => ({
      thread,
      generatedAt,
      ...options,
    }));
  });

  it("never queries Slack delivery when its gate is off", async () => {
    mocks.gate.mockReturnValue(false);
    expect(await loadTriageThreadData("thread-id")).toMatchObject({
      status: "ready",
      view: { clientDelivery: { status: "disabled" } },
    });
    expect(mocks.loadDelivery).not.toHaveBeenCalled();
  });

  it("reads with the active actor pair only after the protected thread loads", async () => {
    await loadTriageThreadData("thread-id");
    expect(mocks.loadDelivery).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: "11111111-1111-4111-8111-111111111111",
      actorMemberId: "22222222-2222-4222-8222-222222222222",
      conversationId: "thread-id",
    });
    mocks.loadDelivery.mockClear();
    mocks.loadThread.mockResolvedValue({ outcome: "not_found" });
    expect(await loadTriageThreadData("missing")).toEqual({
      status: "not_found",
    });
    expect(mocks.loadDelivery).not.toHaveBeenCalled();
  });

  it("keeps the email thread readable when delivery storage fails", async () => {
    mocks.loadDelivery.mockRejectedValue(new Error("private failure"));
    expect(await loadTriageThreadData("thread-id")).toMatchObject({
      status: "ready",
      view: {
        thread: { subject: "Synthetic thread" },
        clientDelivery: { status: "unavailable" },
      },
    });
  });
});

describe("historical reply ownership read", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.gate.mockReturnValue(false);
    mocks.loadThread.mockResolvedValue({
      outcome: "loaded",
      thread: { subject: "Synthetic thread" },
      generatedAt: "2026-09-23T10:00:00Z",
    });
    mocks.toView.mockImplementation((thread, generatedAt, options) => ({
      thread,
      generatedAt,
      ...options,
    }));
  });
  it("loads pending reviews independently of latest reply and handled state", async () => {
    mocks.loadHistoricalReplyReviews.mockResolvedValue({
      outcome: "loaded",
      conversationId: "thread-id",
      triageLockVersion: 9,
      replies: [{ replyMessageId: "older-message", candidates: [] }],
    });
    expect(await loadTriageThreadData("thread-id")).toMatchObject({
      status: "ready",
      view: {
        historicalReviews: {
          status: "ready",
          triageLockVersion: 9,
          replies: [{ replyMessageId: "older-message" }],
        },
      },
    });
    expect(mocks.loadHistoricalReplyReviews).toHaveBeenCalledWith({
      actor: {
        actorAuthUserId: "11111111-1111-4111-8111-111111111111",
        actorMemberId: "22222222-2222-4222-8222-222222222222",
      },
      conversationId: "thread-id",
    });
  });
  it("exposes review unavailability while preserving the protected email thread", async () => {
    mocks.loadHistoricalReplyReviews.mockRejectedValue(
      new Error("unavailable"),
    );
    expect(await loadTriageThreadData("thread-id")).toMatchObject({
      status: "ready",
      view: { historicalReviews: { status: "unavailable" } },
    });
  });
});
