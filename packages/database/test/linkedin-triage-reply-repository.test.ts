import { describe, expect, it, vi } from "vitest";
import {
  createLinkedInTriageReplyStoreRepository,
  createLinkedInTriageReplyWebRepository,
} from "../src/linkedin-triage-reply-repository.ts";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const actor = { actorAuthUserId: id, actorMemberId: other };
const credential = "a".repeat(64);
const fence = { sendId: id, claimToken: other, claimGeneration: 2 };
class SyntheticDatabaseError extends Error {}

function execute(result: unknown) {
  return vi.fn<
    (
      query: TemplateStringsArray,
      ...values: readonly unknown[]
    ) => Promise<unknown>
  >(async () => [{ result }]);
}
function web(result: unknown) {
  const run = execute(result);
  return {
    run,
    repository: createLinkedInTriageReplyWebRepository(
      run,
      () => new SyntheticDatabaseError(),
    ),
  };
}
function store(result: unknown) {
  const run = execute(result);
  return {
    run,
    repository: createLinkedInTriageReplyStoreRepository(
      run,
      () => new SyntheticDatabaseError(),
    ),
  };
}

const request = {
  actor,
  bodyText: "  Thanks, Ada \r\n",
  conversationId: id,
  correlationId: other,
  expectedLatestMessageId: null,
  expectedLockVersion: 3,
  idempotencyKey: id,
  replyEnabled: true,
};
const sendRow = {
  sendId: id,
  state: "unknown",
  bodyText: "Thanks, Ada",
  authorMemberId: other,
  authorName: "Synthetic CPL",
  createdAt: "2026-11-23T10:00:00.123456+00:00",
  possibleDispatchAt: "2026-11-23T10:00:01+00:00",
  acceptedAt: null,
  confirmedAt: null,
  completedAt: null,
  refusalCode: null,
  failureCode: null,
  unknownCode: "provider_timeout",
  sentMessageId: null,
};

describe("LinkedIn Triage reply web repository", () => {
  it("passes the raw body and every frozen argument to the request door", async () => {
    const { run, repository } = web({
      outcome: "queued",
      sendId: id,
      outboxEventId: other,
      lockVersion: 4,
      replayed: false,
    });
    await expect(
      repository.requestLinkedInTriageReply(request),
    ).resolves.toEqual({
      outcome: "queued",
      sendId: id,
      outboxEventId: other,
      lockVersion: 4,
      replayed: false,
    });
    expect(run.mock.calls[0]?.[0].join("?")).toBe(
      "select private.request_linkedin_triage_reply(?::uuid,?::uuid,?::uuid,?::bigint,?::uuid,?::text,?::uuid,?::uuid,?::boolean) as result",
    );
    expect(run.mock.calls[0]?.slice(1)).toEqual([
      other,
      id,
      id,
      3,
      null,
      "  Thanks, Ada \r\n",
      id,
      other,
      true,
    ]);
  });
  it.each([
    [{ outcome: "lock_conflict", lockVersion: 5 }],
    [{ outcome: "thread_changed", latestMessageId: id }],
    [{ outcome: "thread_changed", latestMessageId: null }],
    [{ outcome: "send_in_flight", sendId: id }],
    [{ outcome: "refused", refusalCode: "authority_unavailable" }],
    [{ outcome: "reply_disabled" }],
    [{ outcome: "channel_unsupported" }],
    [{ outcome: "invalid_body" }],
  ])("parses request outcome %j", async (result) => {
    const { repository } = web(result);
    await expect(
      repository.requestLinkedInTriageReply(request),
    ).resolves.toEqual(result);
  });
  it.each([
    ["unknown outcome", { outcome: "sent" }],
    ["extra field", { outcome: "reply_disabled", sendId: id }],
    [
      "refusal outside the admission codes",
      { outcome: "refused", refusalCode: "send_expired" },
    ],
    [
      "non-boolean replay",
      {
        outcome: "queued",
        sendId: id,
        outboxEventId: id,
        lockVersion: 1,
        replayed: "no",
      },
    ],
  ])("rejects %s", async (_name, result) => {
    const { repository } = web(result);
    await expect(
      repository.requestLinkedInTriageReply(request),
    ).rejects.toBeInstanceOf(SyntheticDatabaseError);
  });
  it("refuses a malformed command before SQL", async () => {
    const { run, repository } = web({ outcome: "reply_disabled" });
    await expect(
      repository.requestLinkedInTriageReply({
        ...request,
        conversationId: "x",
      }),
    ).rejects.toBeInstanceOf(SyntheticDatabaseError);
    expect(run).not.toHaveBeenCalled();
  });
  it("parses the loaded state with its sends and composer", async () => {
    const { run, repository } = web({
      outcome: "loaded",
      conversationId: id,
      lockVersion: 2,
      latestMessageId: other,
      composer: { available: false, refusalCode: "send_in_flight" },
      originalSenderName: "Taylor Example",
      sends: [sendRow],
    });
    await expect(
      repository.loadLinkedInTriageReplyState({ actor, conversationId: id }),
    ).resolves.toEqual({
      outcome: "loaded",
      conversationId: id,
      lockVersion: 2,
      latestMessageId: other,
      composer: { available: false, refusalCode: "send_in_flight" },
      originalSenderName: "Taylor Example",
      sends: [
        {
          ...sendRow,
          createdAt: "2026-11-23T10:00:00.123Z",
          possibleDispatchAt: "2026-11-23T10:00:01.000Z",
        },
      ],
    });
    expect(run.mock.calls[0]?.[0].join("?")).toBe(
      "select private.load_linkedin_triage_reply_state(?::uuid,?::uuid,?::uuid) as result",
    );
    expect(run.mock.calls[0]?.slice(1)).toEqual([other, id, id]);
  });
  it.each([
    [
      "available with a code",
      { available: true, refusalCode: "send_in_flight" },
    ],
    ["closed without a code", { available: false, refusalCode: null }],
    ["unknown code", { available: false, refusalCode: "calendar_closed" }],
  ])("rejects a composer %s", async (_name, composer) => {
    const { repository } = web({
      outcome: "loaded",
      conversationId: id,
      lockVersion: 0,
      latestMessageId: null,
      composer,
      originalSenderName: null,
      sends: [],
    });
    await expect(
      repository.loadLinkedInTriageReplyState({ actor, conversationId: id }),
    ).rejects.toBeInstanceOf(SyntheticDatabaseError);
  });
  it("rejects a send whose codes contradict its state", async () => {
    const { repository } = web({
      outcome: "loaded",
      conversationId: id,
      lockVersion: 0,
      latestMessageId: null,
      composer: { available: true, refusalCode: null },
      originalSenderName: null,
      sends: [{ ...sendRow, state: "refused" }],
    });
    await expect(
      repository.loadLinkedInTriageReplyState({ actor, conversationId: id }),
    ).rejects.toBeInstanceOf(SyntheticDatabaseError);
  });
});

describe("LinkedIn Triage reply worker repository", () => {
  it("returns the frozen claim inside the port's claim envelope", async () => {
    const { run, repository } = store({
      outcome: "claimed",
      sendId: id,
      claimToken: other,
      claimGeneration: 1,
      providerConnectionId: id,
      workspaceId: "123",
      senderAccountId: "501",
      conversationId: "2-thread",
      bodyText: "Thanks, Ada",
      correlationId: other,
    });
    await expect(
      repository.claimLinkedInTriageReply({
        sendId: id,
        claimToken: other,
        leaseSeconds: 120,
      }),
    ).resolves.toEqual({
      outcome: "claimed",
      claim: {
        sendId: id,
        claimToken: other,
        claimGeneration: 1,
        providerConnectionId: id,
        workspaceId: "123",
        senderAccountId: "501",
        conversationId: "2-thread",
        bodyText: "Thanks, Ada",
        correlationId: other,
      },
    });
    expect(run.mock.calls[0]?.[0].join("?")).toBe(
      "select private.claim_linkedin_triage_reply(?::uuid,?::uuid,?::integer) as result",
    );
    expect(run.mock.calls[0]?.slice(1)).toEqual([id, other, 120]);
  });
  it.each([
    [
      { outcome: "busy", retryAt: "2026-11-23T10:00:00+00:00" },
      { outcome: "busy", retryAt: "2026-11-23T10:00:00.000Z" },
    ],
    [
      { outcome: "refused", code: "send_expired" },
      { outcome: "refused", code: "send_expired" },
    ],
    [{ outcome: "stale" }, { outcome: "stale" }],
  ])("parses claim outcome %j", async (result, expected) => {
    const { repository } = store(result);
    await expect(
      repository.claimLinkedInTriageReply({
        sendId: id,
        claimToken: other,
        leaseSeconds: 30,
      }),
    ).resolves.toEqual(expected);
  });
  it("refuses a lease outside 30..300 seconds before SQL", async () => {
    const { run, repository } = store({ outcome: "stale" });
    await expect(
      repository.claimLinkedInTriageReply({
        sendId: id,
        claimToken: other,
        leaseSeconds: 301,
      }),
    ).rejects.toBeInstanceOf(SyntheticDatabaseError);
    expect(run).not.toHaveBeenCalled();
  });
  it("marks dispatching under the fence and parses an admission refusal", async () => {
    const { run, repository } = store({
      outcome: "refused",
      code: "person_suppressed",
    });
    await expect(
      repository.markLinkedInTriageReplyDispatching(fence, credential),
    ).resolves.toEqual({
      outcome: "refused",
      code: "person_suppressed",
    });
    expect(run.mock.calls[0]?.[0].join("?")).toBe(
      "select private.mark_linkedin_triage_reply_dispatching(?::uuid,?::uuid,?::bigint,?::text) as result",
    );
    expect(run.mock.calls[0]?.slice(1)).toEqual([id, other, 2, credential]);
  });
  it("parses a budget deferral from the dispatch mark", async () => {
    const { repository } = store({
      outcome: "deferred_budget",
      retryAt: "2026-11-24T05:00:00+00:00",
    });
    await expect(
      repository.markLinkedInTriageReplyDispatching(fence, credential),
    ).resolves.toEqual({
      outcome: "deferred_budget",
      retryAt: "2026-11-24T05:00:00+00:00",
    });
  });
  it("parses the fence-only thread_changed refusal", async () => {
    const { repository } = store({
      outcome: "refused",
      code: "thread_changed",
    });
    await expect(
      repository.markLinkedInTriageReplyDispatching(fence, credential),
    ).resolves.toEqual({ outcome: "refused", code: "thread_changed" });
  });
  it("refuses a malformed credential digest before any query", async () => {
    const { run, repository } = store({ outcome: "dispatching" });
    await expect(
      repository.markLinkedInTriageReplyDispatching(fence, "sha256:abc"),
    ).rejects.toBeInstanceOf(SyntheticDatabaseError);
    expect(run).not.toHaveBeenCalled();
  });
  it("never accepts send_expired from the dispatch mark", async () => {
    const { repository } = store({ outcome: "refused", code: "send_expired" });
    await expect(
      repository.markLinkedInTriageReplyDispatching(fence, credential),
    ).rejects.toBeInstanceOf(SyntheticDatabaseError);
  });
  it.each([
    [{ kind: "accepted" }, "accepted"],
    [{ kind: "rejected", failureCode: "provider_rate_limited" }, "failed"],
    [{ kind: "ambiguous", unknownCode: "provider_timeout" }, "unknown"],
  ] as const)("records %j as the exact JSON result", async (outcome, state) => {
    const { run, repository } = store({ outcome: "recorded", state });
    await expect(
      repository.recordLinkedInTriageReplyResult(fence, outcome),
    ).resolves.toEqual({
      outcome: "recorded",
      state,
    });
    expect(run.mock.calls[0]?.[0].join("?")).toBe(
      "select private.record_linkedin_triage_reply_result(?::uuid,?::uuid,?::bigint,?::jsonb) as result",
    );
    expect(JSON.parse(String(run.mock.calls[0]?.[4]))).toEqual(outcome);
  });
  it("parses the sweep counts and the due list", async () => {
    const swept = store({
      outcome: "swept",
      counts: { requeued: 1, lapsedUnknown: 2, unresolved: 0, echoOverdue: 3 },
    });
    await expect(
      swept.repository.sweepLinkedInTriageReplies({ limit: 50 }),
    ).resolves.toEqual({
      outcome: "swept",
      counts: { requeued: 1, lapsedUnknown: 2, unresolved: 0, echoOverdue: 3 },
    });
    const due = {
      sendId: id,
      outboxEventId: other,
      companyId: id,
      roleId: other,
      candidacyId: id,
      correlationId: other,
    };
    const listed = store({ outcome: "listed", sends: [due] });
    await expect(
      listed.repository.listLinkedInTriageRepliesDue({ limit: 1 }),
    ).resolves.toEqual({
      outcome: "listed",
      sends: [due],
    });
    const overfull = store({ outcome: "listed", sends: [due, due] });
    await expect(
      overfull.repository.listLinkedInTriageRepliesDue({ limit: 1 }),
    ).rejects.toBeInstanceOf(SyntheticDatabaseError);
  });
  it("expedites the bound poll only by send id", async () => {
    const { run, repository } = store({ outcome: "expedited" });
    await expect(
      repository.expediteLinkedInReplyPoll({ sendId: id }),
    ).resolves.toEqual({
      outcome: "expedited",
    });
    expect(run.mock.calls[0]?.[0].join("?")).toBe(
      "select private.expedite_linkedin_reply_poll(?::uuid) as result",
    );
  });
});
