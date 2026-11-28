// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadHistoricalReplyReviews: vi.fn(),
  loadLinkedInReplyPanel: vi.fn(),
  loadTriageThread: vi.fn(),
  toTriageThreadView: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/features/companies/company-slack-channel-data", () => ({
  slackClientApprovalEnabled: () => false,
}));
vi.mock("./triage-read", () => ({
  runTriageRead: async (
    _operation: string,
    read: (database: unknown, actor: unknown) => Promise<unknown>,
  ) =>
    read(
      {
        loadHistoricalReplyReviews: mocks.loadHistoricalReplyReviews,
        loadTriageThread: mocks.loadTriageThread,
      },
      actor,
    ),
  triageReadRefused: () => ({ correlationId: "x", status: "unavailable" }),
}));
vi.mock("./triage-runtime-availability.server", () => ({
  triageReplySendEnabled: () => true,
}));
vi.mock("./linkedin-reply-data", () => ({
  loadLinkedInReplyPanel: mocks.loadLinkedInReplyPanel,
}));
vi.mock("./message-body-data", () => ({ toTriageMessageBodies: () => ({}) }));
vi.mock("./view-model", () => ({
  toTriageThreadView: mocks.toTriageThreadView,
}));

import { loadTriageThreadData } from "./thread-data";

const actor = Object.freeze({
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
});
const conversationId = "33333333-3333-4333-8333-333333333333";
const generatedAt = "2026-11-23T10:00:00.000Z";
const panel = Object.freeze({
  block: "authority_unavailable",
  latestMessageId: null,
  lockVersion: 2,
  originalSenderDisplayName: "Hana Manager",
  sends: [],
  status: "ready",
});

function loaded(channel: "email" | "linkedin") {
  return {
    generatedAt,
    outcome: "loaded",
    thread: { channel, conversationId, messages: [] },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadHistoricalReplyReviews.mockResolvedValue({ outcome: "not_found" });
  mocks.loadLinkedInReplyPanel.mockResolvedValue(panel);
  mocks.toTriageThreadView.mockReturnValue({});
});

describe("loadTriageThreadData and the LinkedIn reply state (PRO-619)", () => {
  it("reads the LinkedIn reply state beside a LinkedIn thread", async () => {
    mocks.loadTriageThread.mockResolvedValue(loaded("linkedin"));

    await expect(loadTriageThreadData(conversationId)).resolves.toMatchObject({
      status: "ready",
    });
    expect(mocks.loadLinkedInReplyPanel).toHaveBeenCalledWith(
      expect.anything(),
      actor,
      conversationId,
    );
    expect(mocks.toTriageThreadView).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "linkedin" }),
      generatedAt,
      expect.objectContaining({ linkedInReply: panel }),
    );
  });

  it("leaves an email thread's read exactly as before: no LinkedIn read, no LinkedIn state", async () => {
    mocks.loadTriageThread.mockResolvedValue(loaded("email"));

    await loadTriageThreadData(conversationId);
    expect(mocks.loadLinkedInReplyPanel).not.toHaveBeenCalled();
    expect(mocks.toTriageThreadView).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "email" }),
      generatedAt,
      expect.objectContaining({ linkedInReply: null, replySendEnabled: true }),
    );
  });
});
