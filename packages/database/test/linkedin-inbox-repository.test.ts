import { describe, expect, it, vi } from "vitest";
import type {
  HeyReachMessageFact,
  LinkedInInboxClaim,
} from "@provena/application";
import { createLinkedInInboxRepository } from "../src/linkedin-inbox-repository.ts";

const id = "00000000-0000-4000-8000-000000000001";
const timestamp = "2026-11-22T12:00:00Z";
const fence = { pollId: id, claimToken: id, generation: 1 };
const conversation = {
  conversationId: "thread",
  senderAccountId: "456",
  profileUrl: "https://www.linkedin.com/in/synthetic-fixture/",
  lastMessageAt: timestamp,
  reportedTotalMessages: 1,
};
const message: HeyReachMessageFact = {
  messageId: "provider-message",
  occurredAt: "2026-11-22T12:00:01Z",
  direction: "outbound",
  senderMarker: "ME",
  body: "Synthetic recruiting text 😀",
  subject: null,
  postLink: null,
  isInMail: false,
  kind: "text",
  providerType: null,
};
const claim: LinkedInInboxClaim = {
  outcome: "claimed",
  ...fence,
  enrollmentId: id,
  companyId: id,
  roleId: id,
  candidacyId: id,
  providerConnectionId: id,
  workspaceId: "123",
  senderAccountId: id,
  physicalSenderId: id,
  providerAccountId: "456",
  profileUrl: conversation.profileUrl,
  firstManagedActionId: id,
  historyStartAt: timestamp,
  leaseExpiresAt: "2026-11-22T12:01:30Z",
  mode: "discovery",
  externalThreadId: null,
  discoveryTo: timestamp,
  pageSize: 100,
  cursor: null,
};
const persisted = {
  outcome: "persisted",
  observationsCreated: 1,
  messagesCreated: 1,
};
const thread = {
  ...fence,
  conversation,
  messages: [message],
  sourceMessageCount: 1,
  excludedBeforeBoundaryCount: 0,
  boundaryAmbiguousCount: 0,
  historyCoverage: "reported_count_matches" as const,
};
const discovery = {
  outcome: "observed" as const,
  conversations: [conversation],
  nextCursor: null,
  reportedTotalCount: 1,
  timeBounds: "advisory" as const,
  absenceProof: false as const,
};
function setup(result: unknown) {
  const execute = vi.fn<
    (
      query: TemplateStringsArray,
      ...values: readonly unknown[]
    ) => Promise<unknown>
  >(async () => [{ result }]);
  return {
    execute,
    port: createLinkedInInboxRepository(
      execute,
      () => new Error("opaque inbox unavailable"),
    ),
  };
}

describe("LinkedIn inbox persistence boundary", () => {
  it("maps the complete scoped claim without dropping its immutable boundary", async () => {
    const s = setup(claim);
    expect(
      await s.port.claimLinkedInInboxPoll({ providerWorkspaceId: "123" }),
    ).toEqual(claim);
    expect(s.execute.mock.calls[0]?.[1]).toBe("123");
  });
  it("maps closed unavailable without inventing a claim", async () => {
    const s = setup({ outcome: "unavailable" });
    expect(
      await s.port.claimLinkedInInboxPoll({ providerWorkspaceId: "123" }),
    ).toEqual({ outcome: "unavailable" });
  });
  it.each([
    { ...claim, privateBody: "unexpected" },
    { ...claim, workspaceId: "999" },
    { ...claim, providerAccountId: "9007199254740992" },
    { ...claim, profileUrl: "http://linkedin.com/in/synthetic-fixture" },
    { ...claim, historyStartAt: "yesterday" },
    { ...claim, historyStartAt: "2026-02-30T12:00:00Z" },
    { ...claim, discoveryTo: "2026-11-21T12:00:00Z" },
    { ...claim, mode: "thread" },
    { ...claim, pageSize: 101 },
    { ...claim, generation: 0 },
    { ...claim, cursor: { value: "next", scopeHash: "wrong" } },
    { outcome: "unavailable", pollId: id },
    { outcome: "sent" },
  ])("rejects malformed or contradictory claim output", async (result) => {
    const s = setup(result);
    await expect(
      s.port.claimLinkedInInboxPoll({ providerWorkspaceId: "123" }),
    ).rejects.toThrow(/^opaque inbox unavailable$/u);
  });
  it("rejects invalid workspace before database access", async () => {
    const s = setup(claim);
    await expect(
      s.port.claimLinkedInInboxPoll({ providerWorkspaceId: "01" }),
    ).rejects.toThrow("opaque inbox unavailable");
    expect(s.execute).not.toHaveBeenCalled();
  });
  it("passes one exact discovery page under its fence", async () => {
    const s = setup({
      ...persisted,
      observationsCreated: 0,
      messagesCreated: 0,
    });
    await s.port.settleLinkedInInboxDiscovery({ ...fence, result: discovery });
    expect(s.execute.mock.calls[0]?.slice(1, 4)).toEqual([id, id, 1]);
    expect(JSON.parse(String(s.execute.mock.calls[0]?.[4]))).toEqual(discovery);
  });
  it("passes only normalized thread content and exact coverage counts", async () => {
    const s = setup(persisted);
    expect(await s.port.settleLinkedInInboxThread(thread)).toEqual(persisted);
    expect(JSON.parse(String(s.execute.mock.calls[0]?.[4]))).toEqual({
      conversation,
      messages: [message],
      sourceMessageCount: 1,
      excludedBeforeBoundaryCount: 0,
      boundaryAmbiguousCount: 0,
      historyCoverage: "reported_count_matches",
    });
  });
  it.each(["stale", "invalid_request", "held"] as const)(
    "maps %s without success claims",
    async (outcome) => {
      const s = setup({ outcome, observationsCreated: 0, messagesCreated: 0 });
      expect(await s.port.settleLinkedInInboxThread(thread)).toEqual({
        outcome,
        observationsCreated: 0,
        messagesCreated: 0,
      });
    },
  );
  it.each([
    { ...persisted, outcome: "sent" },
    { ...persisted, messagesCreated: 2 },
    { ...persisted, observationsCreated: -1 },
    { ...persisted, outcome: "stale" },
    { ...persisted, body: "private" },
  ])("rejects invalid settlement output", async (result) => {
    const s = setup(result);
    await expect(s.port.settleLinkedInInboxThread(thread)).rejects.toThrow(
      /^opaque inbox unavailable$/u,
    );
  });
  it("rejects invalid fence, extra fields and inconsistent coverage before SQL", async () => {
    const s = setup(persisted);
    await expect(
      s.port.settleLinkedInInboxThread({ ...thread, generation: 0 }),
    ).rejects.toThrow("opaque inbox unavailable");
    await expect(
      s.port.settleLinkedInInboxThread({ ...thread, sourceMessageCount: 2 }),
    ).rejects.toThrow("opaque inbox unavailable");
    await expect(
      s.port.settleLinkedInInboxThread({
        ...thread,
        historyCoverage: "reported_count_gap",
      }),
    ).rejects.toThrow("opaque inbox unavailable");
    const extra = { ...thread, secret: "private" };
    await expect(s.port.settleLinkedInInboxThread(extra)).rejects.toThrow(
      "opaque inbox unavailable",
    );
    expect(s.execute).not.toHaveBeenCalled();
  });
  it("rejects NUL and malformed UTF16 before JSONB serialization", async () => {
    for (const body of ["bad\u0000text", "bad\uD800text", "bad\uDC00text"]) {
      const s = setup(persisted);
      await expect(
        s.port.settleLinkedInInboxThread({
          ...thread,
          messages: [{ ...message, body }],
        }),
      ).rejects.toThrow("opaque inbox unavailable");
      expect(s.execute).not.toHaveBeenCalled();
    }
  });
  it("cannot reinterpret an unproven marker or unsupported kind", async () => {
    for (const input of [
      { ...message, senderMarker: "THEM" },
      { ...message, direction: "inbound" as const },
      { ...message, kind: "voice" as const },
    ]) {
      const s = setup(persisted);
      await expect(
        s.port.settleLinkedInInboxThread({ ...thread, messages: [input] }),
      ).rejects.toThrow("opaque inbox unavailable");
      expect(s.execute).not.toHaveBeenCalled();
    }
  });
  it("preserves unknown direction as transport evidence", async () => {
    const s = setup({
      outcome: "held",
      observationsCreated: 1,
      messagesCreated: 0,
    });
    const unknown = {
      ...message,
      direction: "unknown" as const,
      senderMarker: "UNPROVEN",
    };
    await s.port.settleLinkedInInboxThread({ ...thread, messages: [unknown] });
    expect(JSON.parse(String(s.execute.mock.calls[0]?.[4])).messages).toEqual([
      unknown,
    ]);
  });
  it("bounds a combined page before sending a JSON parameter", async () => {
    const s = setup(persisted);
    const messages = Array.from({ length: 40 }, (_, index) => ({
      ...message,
      messageId: String(index),
      body: "x".repeat(32000),
    }));
    await expect(
      s.port.settleLinkedInInboxThread({
        ...thread,
        conversation: { ...conversation, reportedTotalMessages: 40 },
        messages,
        sourceMessageCount: 40,
      }),
    ).rejects.toThrow("opaque inbox unavailable");
    expect(s.execute).not.toHaveBeenCalled();
  });
  it("settles only typed failure codes and bounded retention work", async () => {
    const s = setup("settled");
    expect(
      await s.port.failLinkedInInboxPoll({
        ...fence,
        errorCode: "rate_limited",
      }),
    ).toBe("settled");
    expect(s.execute.mock.calls[0]?.slice(1)).toEqual([
      id,
      id,
      1,
      "rate_limited",
    ]);
    const r = setup(10);
    expect(await r.port.redactLinkedInInboxObservations({ limit: 100 })).toBe(
      10,
    );
    await expect(
      r.port.redactLinkedInInboxObservations({ limit: 101 }),
    ).rejects.toThrow("opaque inbox unavailable");
  });
  it("never exposes database or parsing details", async () => {
    const s = setup(null);
    s.execute.mockRejectedValue(new Error("private upstream body and token"));
    await expect(s.port.settleLinkedInInboxThread(thread)).rejects.toThrow(
      /^opaque inbox unavailable$/u,
    );
  });
});
