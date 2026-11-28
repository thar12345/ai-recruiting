import { describe, expect, it, vi } from "vitest";
import type {
  HeyReachConversationDiscovery,
  ProviderCallContext,
} from "@provena/application";
vi.mock("server-only", () => ({}));
import {
  createHeyReachInbox,
  unavailableHeyReachInbox,
} from "../src/heyreach/inbox.ts";
const profileUrl = "https://www.linkedin.com/in/synthetic-candidate/";
const query: HeyReachConversationDiscovery = {
  workspaceId: "123",
  senderAccountId: "456",
  profileUrl,
  from: "2026-11-01T00:00:00Z",
  to: "2026-11-02T00:00:00Z",
  limit: 10,
  cursor: null,
};
const scope = {
  workspaceId: query.workspaceId,
  senderAccountId: query.senderAccountId,
  profileUrl,
};
function context(): ProviderCallContext {
  return {
    correlationId: "synthetic-correlation",
    deadline: new Date(Date.now() + 30000),
    idempotencyKey: "synthetic-key",
    providerConnectionId: "synthetic-connection",
    reconciliationTag: "synthetic-read",
  };
}
function conversation() {
  return {
    id: "synthetic-thread",
    linkedInAccountId: 456,
    groupChat: false,
    lastMessageAt: "2026-11-03T01:00:00Z",
    totalMessages: 2,
    correspondentProfile: { profileUrl },
    linkedInAccount: { id: 456 },
  };
}
function message(
  messageId: string,
  body: string | null = "Synthetic reply",
  sender = "UNVERIFIED_INCOMING_MARKER",
) {
  return {
    messageId,
    createdAt: "2026-11-03T01:00:00Z",
    body,
    sender,
    isInMail: false,
  };
}
function page() {
  return {
    items: [conversation()],
    totalCount: 1,
    nextCursor: null,
    hasNextPage: false,
  };
}
function setup(responses: Response[]) {
  const fetchApi = vi.fn<typeof fetch>();
  for (const response of responses) fetchApi.mockResolvedValueOnce(response);
  return {
    port: createHeyReachInbox({
      apiKey: "synthetic-key",
      workspaceId: "123",
      fetchApi,
    }),
    fetchApi,
  };
}
describe("HeyReach scoped inbox discovery", () => {
  it("requires exact workspace, account and candidate profile before a read", async () => {
    const { port, fetchApi } = setup([]);
    expect(
      await port.discover({ ...query, workspaceId: "999" }, context()),
    ).toEqual({ outcome: "unavailable", errorCode: "invalid_request" });
    expect(
      await port.discover(
        { ...query, profileUrl: "https://example.test/anything" },
        context(),
      ),
    ).toEqual({ outcome: "unavailable", errorCode: "invalid_request" });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("uses explicit sender/profile filters and preserves out-of-clock rows as advisory facts", async () => {
    const { port, fetchApi } = setup([Response.json(page())]);
    const result = await port.discover(query, context());
    expect(result).toMatchObject({
      outcome: "observed",
      timeBounds: "advisory",
      absenceProof: false,
      conversations: [
        {
          conversationId: "synthetic-thread",
          lastMessageAt: "2026-11-03T01:00:00Z",
        },
      ],
    });
    const request = JSON.parse(String(fetchApi.mock.calls[0]![1]?.body));
    expect(request.filters).toEqual({
      linkedInAccountIds: [456],
      leadProfileUrl: profileUrl,
    });
    expect(request).not.toHaveProperty("offset");
    expect(request.filters).not.toHaveProperty("campaignIds");
  });
  it("does not expose private discovery bodies or infer campaign attribution", async () => {
    const { port } = setup([
      Response.json({
        ...page(),
        items: [
          {
            ...conversation(),
            campaignId: 999,
            lastMessageText: "Private preceding exchange",
            messages: [{ body: "Unrelated preview" }],
          },
        ],
      }),
    ]);
    const result = await port.discover(query, context());
    expect(JSON.stringify(result)).not.toContain("Private preceding exchange");
    expect(JSON.stringify(result)).not.toContain("Unrelated preview");
    expect(JSON.stringify(result)).not.toContain("campaignId");
  });
  it("rejects mismatched sender, correspondent or group without emitting rows", async () => {
    for (const wrong of [
      { ...conversation(), linkedInAccountId: 999 },
      {
        ...conversation(),
        correspondentProfile: {
          profileUrl: "https://www.linkedin.com/in/another-synthetic/",
        },
      },
      { ...conversation(), groupChat: true },
      { ...conversation(), linkedInAccount: { id: 999 } },
    ]) {
      const { port } = setup([Response.json({ ...page(), items: [wrong] })]);
      expect(await port.discover(query, context())).toEqual({
        outcome: "unavailable",
        errorCode: "scope_mismatch",
      });
    }
  });
  it("binds the opaque cursor to the original scope and frozen bounds", async () => {
    const { port, fetchApi } = setup([
      Response.json({
        ...page(),
        hasNextPage: true,
        nextCursor: "opaque-next",
        totalCount: 2,
      }),
      Response.json(page()),
    ]);
    const first = await port.discover(query, context());
    expect(first.outcome).toBe("observed");
    if (first.outcome !== "observed")
      throw new Error("synthetic fixture failed");
    expect(first.nextCursor).toMatchObject({ value: "opaque-next" });
    expect(
      await port.discover(
        {
          ...query,
          profileUrl: "https://www.linkedin.com/in/other-synthetic/",
          cursor: first.nextCursor,
        },
        context(),
      ),
    ).toEqual({ outcome: "unavailable", errorCode: "invalid_request" });
    expect(fetchApi).toHaveBeenCalledTimes(1);
    await port.discover({ ...query, cursor: first.nextCursor }, context());
    expect(JSON.parse(String(fetchApi.mock.calls[1]![1]?.body)).cursor).toBe(
      "opaque-next",
    );
  });
  it("rejects inconsistent terminal paging rather than implying completion", async () => {
    const { port } = setup([
      Response.json({ ...page(), hasNextPage: true, nextCursor: null }),
    ]);
    expect(await port.discover(query, context())).toEqual({
      outcome: "unavailable",
      errorCode: "pagination_inconsistent",
    });
  });
  it("never treats an empty page as proof a conversation is absent", async () => {
    const { port } = setup([
      Response.json({
        items: [],
        totalCount: 0,
        nextCursor: null,
        hasNextPage: false,
      }),
    ]);
    expect(await port.discover(query, context())).toMatchObject({
      outcome: "observed",
      conversations: [],
      absenceProof: false,
    });
  });
});
describe("HeyReach exact conversation read", () => {
  it("preserves distinct stable IDs for identical messages and keeps unproven sender markers unknown", async () => {
    const { port } = setup([
      Response.json({
        ...conversation(),
        messages: [message("one"), message("two")],
      }),
    ]);
    const result = await port.readThread(
      { ...scope, conversationId: "synthetic-thread" },
      context(),
    );
    expect(result).toMatchObject({
      outcome: "observed",
      messages: [
        {
          messageId: "one",
          body: "Synthetic reply",
          direction: "unknown",
          senderMarker: "UNVERIFIED_INCOMING_MARKER",
        },
        { messageId: "two", body: "Synthetic reply", direction: "unknown" },
      ],
      historyCoverage: "reported_count_matches",
      messagePagination: "not_documented",
      absenceProof: false,
    });
  });
  it("recognizes the verified own-sender marker and retains nontext activity", async () => {
    const { port } = setup([
      Response.json({
        ...conversation(),
        messages: [
          message("outbound", "Synthetic sent message", "ME"),
          {
            messageId: "voice",
            createdAt: "2026-11-03T01:01:00Z",
            sender: "UNVERIFIED_INCOMING_MARKER",
            type: "voice_note",
            isInMail: false,
          },
        ],
      }),
    ]);
    expect(
      await port.readThread(
        { ...scope, conversationId: "synthetic-thread" },
        context(),
      ),
    ).toMatchObject({
      outcome: "observed",
      messages: [
        { direction: "outbound" },
        { messageId: "voice", kind: "voice", body: null, direction: "unknown" },
      ],
    });
  });
  it("exposes a history gap without inventing message pagination", async () => {
    const { port, fetchApi } = setup([
      Response.json({
        ...conversation(),
        totalMessages: 100,
        messages: [message("one")],
      }),
    ]);
    expect(
      await port.readThread(
        { ...scope, conversationId: "synthetic-thread" },
        context(),
      ),
    ).toMatchObject({
      outcome: "observed",
      historyCoverage: "reported_count_gap",
      messagePagination: "not_documented",
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });
  it("encodes opaque thread IDs and reads completed threads independently from campaigns", async () => {
    const id = "synthetic/thread==";
    const { port, fetchApi } = setup([
      Response.json({ ...conversation(), id, messages: [message("one")] }),
    ]);
    await port.readThread({ ...scope, conversationId: id }, context());
    expect(fetchApi.mock.calls[0]![0]).toBe(
      "https://api.heyreach.io/api/public/inbox/GetChatroom/456/synthetic%2Fthread%3D%3D",
    );
    expect(fetchApi.mock.calls[0]![1]).toMatchObject({
      method: "GET",
      cache: "no-store",
      redirect: "error",
    });
  });
  it("holds missing stable message identity and wrong returned conversation", async () => {
    const { port } = setup([
      Response.json({
        ...conversation(),
        messages: [
          {
            createdAt: "2026-11-03T01:01:00Z",
            body: "Synthetic",
            sender: "ME",
            isInMail: false,
          },
        ],
      }),
    ]);
    expect(
      await port.readThread(
        { ...scope, conversationId: "synthetic-thread" },
        context(),
      ),
    ).toEqual({ outcome: "unavailable", errorCode: "response_invalid" });
    const wrong = setup([
      Response.json({ ...conversation(), id: "different", messages: [] }),
    ]);
    expect(
      await wrong.port.readThread(
        { ...scope, conversationId: "synthetic-thread" },
        context(),
      ),
    ).toEqual({ outcome: "unavailable", errorCode: "scope_mismatch" });
  });
  it("rejects unknown sender objects and preserves unknown message types with stable identity", async () => {
    const unknown = setup([
      Response.json({
        ...conversation(),
        messages: [{ ...message("one"), type: "FUTURE_NON_TEXT" }],
      }),
    ]);
    expect(
      await unknown.port.readThread(
        { ...scope, conversationId: "synthetic-thread" },
        context(),
      ),
    ).toMatchObject({
      outcome: "observed",
      messages: [
        { messageId: "one", kind: "unknown", providerType: "FUTURE_NON_TEXT" },
      ],
    });
    const malformed = setup([
      Response.json({
        ...conversation(),
        messages: [{ ...message("one"), sender: { person: "Unverified" } }],
      }),
    ]);
    expect(
      await malformed.port.readThread(
        { ...scope, conversationId: "synthetic-thread" },
        context(),
      ),
    ).toEqual({ outcome: "unavailable", errorCode: "response_invalid" });
  });
});
describe("HeyReach inbox failure containment", () => {
  it("bounds bytes and redacts network or parse failures", async () => {
    const huge = setup([new Response("x".repeat(1048577))]);
    expect(await huge.port.discover(query, context())).toEqual({
      outcome: "unavailable",
      errorCode: "response_too_large",
    });
    const lost = setup([]);
    lost.fetchApi.mockRejectedValue(new Error("sensitive upstream body"));
    expect(await lost.port.discover(query, context())).toEqual({
      outcome: "unavailable",
      errorCode: "read_failed",
    });
    expect(lost.fetchApi).toHaveBeenCalledTimes(1);
  });
  it.each([
    [401, "unauthorized"],
    [429, "rate_limited"],
    [404, "not_found"],
    [503, "http_rejected"],
  ])(
    "returns a bounded code for HTTP%s without a false absence",
    async (status, errorCode) => {
      const { port } = setup([
        new Response("private error details", { status: Number(status) }),
      ]);
      expect(await port.discover(query, context())).toEqual({
        outcome: "unavailable",
        errorCode,
      });
    },
  );
  it("fails closed without key or after deadline before reading", async () => {
    const { port, fetchApi } = setup([]);
    expect(
      await port.discover(query, { ...context(), deadline: new Date(0) }),
    ).toEqual({ outcome: "unavailable", errorCode: "deadline_expired" });
    expect(fetchApi).not.toHaveBeenCalled();
    expect(
      createHeyReachInbox({ apiKey: "", workspaceId: "123", fetchApi }),
    ).toBe(unavailableHeyReachInbox);
  });
});
