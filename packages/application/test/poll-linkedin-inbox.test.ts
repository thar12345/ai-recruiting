import { describe, expect, it, vi } from "vitest";
import type {
  HeyReachInboxPort,
  HeyReachMessageFact,
} from "../src/heyreach-inbox-port.ts";
import type {
  LinkedInInboxClaim,
  LinkedInInboxStore,
} from "../src/linkedin-inbox.ts";
import { pollLinkedInInboxOnce } from "../src/poll-linkedin-inbox.ts";

const timestamp = "2026-11-22T12:00:00Z";
const now = () => new Date(timestamp);
function setup(mode: "discovery" | "thread" = "thread") {
  const claim: LinkedInInboxClaim = {
    outcome: "claimed",
    pollId: "poll",
    claimToken: "claim",
    generation: 1,
    enrollmentId: "enrollment",
    companyId: "company",
    roleId: "role",
    candidacyId: "candidate",
    providerConnectionId: "connection",
    workspaceId: "123",
    senderAccountId: "sender",
    physicalSenderId: "physical",
    providerAccountId: "456",
    profileUrl: "https://www.linkedin.com/in/synthetic-fixture/",
    firstManagedActionId: "action",
    historyStartAt: timestamp,
    leaseExpiresAt: "2026-11-22T12:01:30Z",
    mode,
    externalThreadId: "thread",
    discoveryTo: timestamp,
    pageSize: 20,
    cursor: null,
  };
  const conversation = {
    conversationId: "thread",
    senderAccountId: "456",
    profileUrl: claim.profileUrl,
    lastMessageAt: timestamp,
    reportedTotalMessages: 1,
  };
  const settled = {
    outcome: "persisted" as const,
    observationsCreated: 1,
    messagesCreated: 0,
  };
  const store: LinkedInInboxStore = {
    claimLinkedInInboxPoll: vi.fn().mockResolvedValue(claim),
    settleLinkedInInboxDiscovery: vi.fn().mockResolvedValue(settled),
    settleLinkedInInboxThread: vi.fn().mockResolvedValue(settled),
    failLinkedInInboxPoll: vi.fn().mockResolvedValue("settled"),
    redactLinkedInInboxObservations: vi.fn().mockResolvedValue(0),
  };
  const provider: HeyReachInboxPort = {
    discover: vi.fn().mockResolvedValue({
      outcome: "observed",
      conversations: [conversation],
      nextCursor: null,
      reportedTotalCount: 1,
      timeBounds: "advisory",
      absenceProof: false,
    }),
    readThread: vi.fn().mockResolvedValue({
      outcome: "observed",
      conversation,
      messages: [],
      historyCoverage: "reported_count_matches",
      messagePagination: "not_documented",
      absenceProof: false,
    }),
  };
  const run = () =>
    pollLinkedInInboxOnce(
      { store, provider },
      { workspaceId: "123", correlationId: "correlation" },
      { now, deadline: new Date("2026-11-22T12:03:00Z") },
    );
  return { claim, conversation, store, provider, run };
}
function message(messageId: string, occurredAt: string): HeyReachMessageFact {
  return {
    messageId,
    occurredAt,
    direction: "unknown",
    senderMarker: "UNKNOWN",
    body: "synthetic content",
    subject: null,
    postLink: null,
    isInMail: false,
    kind: "text",
    providerType: null,
  };
}

describe("durably admitted LinkedIn inbox reads", () => {
  it("makes no provider call without a durable claim", async () => {
    const { store, provider, run } = setup();
    vi.mocked(store.claimLinkedInInboxPoll).mockResolvedValue({
      outcome: "unavailable",
    });
    expect(await run()).toMatchObject({ outcome: "idle" });
    expect(provider.readThread).not.toHaveBeenCalled();
    expect(provider.discover).not.toHaveBeenCalled();
  });
  it("uses frozen discovery scope and a twenty-second deadline", async () => {
    const { store, provider, claim, run } = setup("discovery");
    await run();
    expect(provider.discover).toHaveBeenCalledExactlyOnceWith(
      {
        workspaceId: "123",
        senderAccountId: "456",
        profileUrl: claim.profileUrl,
        from: null,
        to: timestamp,
        limit: 20,
        cursor: null,
      },
      expect.objectContaining({
        deadline: new Date("2026-11-22T12:00:20Z"),
        idempotencyKey: "claim",
      }),
    );
    expect(store.settleLinkedInInboxDiscovery).toHaveBeenCalledOnce();
  });
  it("discards earlier and exact-boundary content while retaining distinct post-boundary identities", async () => {
    const { store, provider, conversation, run } = setup();
    const after = [
      message("one", "2026-11-22T12:00:01Z"),
      message("two", "2026-11-22T12:00:01Z"),
    ];
    vi.mocked(provider.readThread).mockResolvedValue({
      outcome: "observed",
      conversation,
      messages: [
        message("before", "2026-11-22T11:59:59Z"),
        message("same", timestamp),
        ...after,
      ],
      historyCoverage: "reported_count_gap",
      messagePagination: "not_documented",
      absenceProof: false,
    });
    const result = await run();
    expect(result).toEqual({
      outcome: "persisted",
      observationsCreated: 1,
      messagesCreated: 0,
    });
    expect(store.settleLinkedInInboxThread).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        messages: after,
        sourceMessageCount: 4,
        excludedBeforeBoundaryCount: 1,
        boundaryAmbiguousCount: 1,
        historyCoverage: "reported_count_gap",
      }),
    );
    expect(JSON.stringify(result)).not.toContain("synthetic content");
  });
  it("rejects a contradictory thread scope before persisting content", async () => {
    const { store, provider, conversation, run } = setup();
    vi.mocked(provider.readThread).mockResolvedValue({
      outcome: "observed",
      conversation: { ...conversation, senderAccountId: "wrong" },
      messages: [message("one", "2026-11-22T12:00:01Z")],
      historyCoverage: "reported_count_matches",
      messagePagination: "not_documented",
      absenceProof: false,
    });
    expect(await run()).toMatchObject({ outcome: "unavailable" });
    expect(store.settleLinkedInInboxThread).not.toHaveBeenCalled();
    expect(store.failLinkedInInboxPoll).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "scope_mismatch" }),
    );
  });
  it("settles provider exceptions using an opaque code", async () => {
    const { store, provider, run } = setup();
    vi.mocked(provider.readThread).mockRejectedValue(
      new Error("private provider details"),
    );
    expect(await run()).toMatchObject({ outcome: "unavailable" });
    expect(store.failLinkedInInboxPoll).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "read_failed" }),
    );
  });
  it("does not read after lease expiry or a workspace mismatch", async () => {
    for (const override of [
      { leaseExpiresAt: timestamp },
      { workspaceId: "999" },
    ]) {
      const { claim, store, provider, run } = setup();
      vi.mocked(store.claimLinkedInInboxPoll).mockResolvedValue({
        ...claim,
        ...override,
      });
      await run();
      expect(provider.readThread).not.toHaveBeenCalled();
    }
  });
  it("does not hide failed durable settlement as a successful poll", async () => {
    const { store, run } = setup();
    vi.mocked(store.settleLinkedInInboxThread).mockRejectedValue(
      new Error("database unavailable"),
    );
    await expect(run()).rejects.toThrow("database unavailable");
  });
});
