// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  replyEnabled: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/observability", () => ({
  webLogger: { error: mocks.logError, warn: mocks.logWarn },
}));
vi.mock("./triage-runtime-availability.server", () => ({
  linkedInManualReplyEnabled: mocks.replyEnabled,
}));

import type { Database } from "@provena/database";

import { loadLinkedInReplyPanel } from "./linkedin-reply-data";

const actor = Object.freeze({
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
});
const conversationId = "33333333-3333-4333-8333-333333333333";
const database = {
  loadLinkedInTriageReplyState: mocks.load,
} as unknown as Database;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.replyEnabled.mockReturnValue(true);
});

describe("loadLinkedInReplyPanel", () => {
  it("projects the loaded state under the web gate", async () => {
    mocks.load.mockResolvedValue({
      composer: { available: false, refusalCode: "authority_unavailable" },
      conversationId,
      latestMessageId: null,
      lockVersion: 3,
      originalSenderName: "Hana Manager",
      outcome: "loaded",
      sends: [],
    });

    await expect(
      loadLinkedInReplyPanel(database, actor, conversationId),
    ).resolves.toEqual({
      block: "authority_unavailable",
      latestMessageId: null,
      lockVersion: 3,
      originalSenderDisplayName: "Hana Manager",
      sends: [],
      status: "ready",
    });
    expect(mocks.load).toHaveBeenCalledWith({ actor, conversationId });
  });

  it("reads the gate off as reply_disabled", async () => {
    mocks.replyEnabled.mockReturnValue(false);
    mocks.load.mockResolvedValue({
      composer: { available: true, refusalCode: null },
      conversationId,
      latestMessageId: null,
      lockVersion: 3,
      originalSenderName: null,
      outcome: "loaded",
      sends: [],
    });

    await expect(
      loadLinkedInReplyPanel(database, actor, conversationId),
    ).resolves.toMatchObject({ block: "reply_disabled" });
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "not_found",
    "channel_unsupported",
  ])(
    "keeps the thread readable with Reply off when the read answers %s",
    async (outcome) => {
      mocks.load.mockResolvedValue({ outcome });

      await expect(
        loadLinkedInReplyPanel(database, actor, conversationId),
      ).resolves.toEqual({ status: "unavailable" });
      expect(mocks.logWarn).toHaveBeenCalledOnce();
    },
  );

  it("never fails the thread when the read throws", async () => {
    mocks.load.mockRejectedValue(new Error("boom"));

    await expect(
      loadLinkedInReplyPanel(database, actor, conversationId),
    ).resolves.toEqual({ status: "unavailable" });
    expect(mocks.logError).toHaveBeenCalledWith(
      { operation: "linkedin_reply_state" },
      "triage_read_failed",
    );
  });
});
