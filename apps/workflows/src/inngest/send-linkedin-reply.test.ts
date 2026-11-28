// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  LinkedInTriageReplyClaim,
  LinkedInTriageReplyClaimResult,
  LinkedInTriageReplyDispatchMark,
  LinkedInTriageReplyStorePort,
  ProviderIdempotencyPort,
} from "@provena/application";
import { FakeHeyReachReplySender } from "@provena/testkit";

import {
  createSendLinkedInReply,
  createSweepLinkedInReplies,
  runSendLinkedInReply,
  type LinkedInReplyRuntime,
} from "./send-linkedin-reply";

const ids = {
  candidacy: "00000000-0000-4000-8000-000000000c01",
  company: "00000000-0000-4000-8000-000000000c02",
  connection: "00000000-0000-4000-8000-000000000c03",
  correlation: "00000000-0000-4000-8000-000000000c04",
  outbox: "00000000-0000-4000-8000-000000000c05",
  role: "00000000-0000-4000-8000-000000000c06",
  send: "00000000-0000-4000-8000-000000000c07",
} as const;
const memberWords = "Synthetic manual reply about the hiring timeline.";
const conversation = "synthetic-provider-conversation";

function claimFor(token: string): LinkedInTriageReplyClaim {
  return {
    sendId: ids.send,
    claimToken: token,
    claimGeneration: 1,
    providerConnectionId: ids.connection,
    workspaceId: "123",
    senderAccountId: "456",
    conversationId: conversation,
    bodyText: memberWords,
    correlationId: ids.correlation,
  };
}

/** Mirrors the frozen door semantics: one claim before the dispatch mark; a
 * marked send never hands its intent to a later claim. */
function store(
  mark: LinkedInTriageReplyDispatchMark = { outcome: "dispatching" },
) {
  let marked = false;
  return {
    claimLinkedInTriageReply: vi.fn<
      LinkedInTriageReplyStorePort["claimLinkedInTriageReply"]
    >(async ({ claimToken }): Promise<LinkedInTriageReplyClaimResult> =>
      marked
        ? { outcome: "stale" }
        : { outcome: "claimed", claim: claimFor(claimToken) },
    ),
    markLinkedInTriageReplyDispatching: vi.fn<
      LinkedInTriageReplyStorePort["markLinkedInTriageReplyDispatching"]
    >(async () => {
      if (mark.outcome === "dispatching") marked = true;
      return mark;
    }),
    recordLinkedInTriageReplyResult: vi.fn<
      LinkedInTriageReplyStorePort["recordLinkedInTriageReplyResult"]
    >(async (_fence, result) => ({
      outcome: "recorded",
      state:
        result.kind === "accepted"
          ? "accepted"
          : result.kind === "rejected"
            ? "failed"
            : "unknown",
    })),
    expediteLinkedInReplyPoll: vi.fn<
      LinkedInTriageReplyStorePort["expediteLinkedInReplyPoll"]
    >(async () => ({ outcome: "expedited" })),
    sweepLinkedInTriageReplies: vi.fn<
      LinkedInTriageReplyStorePort["sweepLinkedInTriageReplies"]
    >(async () => ({
      outcome: "swept",
      counts: { requeued: 1, lapsedUnknown: 0, unresolved: 0, echoOverdue: 0 },
    })),
    listLinkedInTriageRepliesDue: vi.fn<
      LinkedInTriageReplyStorePort["listLinkedInTriageRepliesDue"]
    >(async () => ({
      outcome: "listed",
      sends: [
        {
          sendId: ids.send,
          outboxEventId: ids.outbox,
          companyId: ids.company,
          roleId: ids.role,
          candidacyId: ids.candidacy,
          correlationId: ids.correlation,
        },
      ],
    })),
  };
}

function idempotency(): ProviderIdempotencyPort {
  const held = new Set<string>();
  return {
    claim: async ({ idempotencyKey }) => {
      if (held.has(idempotencyKey)) return { outcome: "in_flight" };
      held.add(idempotencyKey);
      return { outcome: "claimed" };
    },
    complete: async () => {},
    fail: async () => {},
    markAmbiguous: async () => {},
    release: async ({ idempotencyKey }) => {
      held.delete(idempotencyKey);
    },
  };
}

let database: ReturnType<typeof store>;
let provider: FakeHeyReachReplySender;

function runtime(enabled = true): LinkedInReplyRuntime {
  return {
    store: database,
    idempotency: idempotency(),
    provider: enabled ? provider : null,
    workspaceId: enabled ? "123" : null,
    credentialSha256: enabled ? "c".repeat(64) : null,
  };
}
function event() {
  return {
    name: "provena/linkedin-reply.send.requested.v1",
    data: {
      schemaVersion: 1,
      correlationId: ids.correlation,
      causationId: null,
      outboxEventId: ids.outbox,
      companyId: ids.company,
      roleId: ids.role,
      candidacyId: ids.candidacy,
      recordId: ids.send,
    },
  };
}
const inngest = () =>
  new Inngest({ id: "send-linkedin-reply-test", isDev: true });
const timer = {
  name: "inngest/scheduled.timer",
  data: { cron: "*/5 * * * *" },
};

beforeEach(() => {
  database = store();
  provider = new FakeHeyReachReplySender();
  provider.result = { outcome: "acknowledged", contactProof: false };
});

describe("send-linkedin-reply-v1", () => {
  it("declares its id, retries, concurrency and outbox trigger", () => {
    const options = (
      createSendLinkedInReply(inngest(), runtime()) as unknown as {
        opts: {
          id: string;
          retries: number;
          concurrency: unknown;
          triggers: { event: string }[];
        };
      }
    ).opts;
    expect(options.id).toBe("send-linkedin-reply-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([
      { limit: 2 },
      { key: "event.data.recordId", limit: 1 },
    ]);
    expect(options.triggers.map((trigger) => trigger.event)).toEqual([
      "provena/linkedin-reply.send.requested.v1",
    ]);
  });

  it("sends once across duplicate deliveries and keeps text and profile data out of run history", async () => {
    const delivery = runtime();
    const first = await new InngestTestEngine({
      function: createSendLinkedInReply(inngest(), delivery),
    }).execute({ events: [event()] });
    const second = await new InngestTestEngine({
      function: createSendLinkedInReply(inngest(), delivery),
    }).execute({ events: [event()] });
    expect(first.error).toBeUndefined();
    expect(first.result).toEqual({ outcome: "recorded", state: "accepted" });
    expect(second.result).toEqual({ outcome: "stale" });
    expect(provider.requests).toHaveLength(1);
    const serialized = JSON.stringify([first.result, second.result]);
    expect(serialized).not.toContain("hiring timeline");
    expect(serialized).not.toContain(conversation);
    expect(serialized).not.toContain("456");
  });

  it("claims nothing and sends nothing while the gate is off", async () => {
    const result = await new InngestTestEngine({
      function: createSendLinkedInReply(inngest(), runtime(false)),
    }).execute({ events: [event()] });
    expect(result.result).toEqual({ outcome: "not_enabled" });
    expect(database.claimLinkedInTriageReply).not.toHaveBeenCalled();
    expect(provider.requests).toHaveLength(0);
  });

  it("sends nothing with the gate on while the mark refuses missing authority", async () => {
    database = store({ outcome: "refused", code: "authority_unavailable" });
    const result = await new InngestTestEngine({
      function: createSendLinkedInReply(inngest(), runtime()),
    }).execute({ events: [event()] });
    expect(result.result).toEqual({
      outcome: "refused",
      code: "authority_unavailable",
    });
    expect(provider.requests).toHaveLength(0);
    expect(database.recordLinkedInTriageReplyResult).not.toHaveBeenCalled();
  });

  it("sends nothing when new thread activity refuses the dispatch mark", async () => {
    database = store({ outcome: "refused", code: "thread_changed" });
    const result = await new InngestTestEngine({
      function: createSendLinkedInReply(inngest(), runtime()),
    }).execute({ events: [event()] });
    expect(result.result).toEqual({
      outcome: "refused",
      code: "thread_changed",
    });
    expect(provider.requests).toHaveLength(0);
    expect(database.recordLinkedInTriageReplyResult).not.toHaveBeenCalled();
  });

  it("records a timeout unknown and never resends on the next delivery", async () => {
    provider.result = { outcome: "ambiguous", reasonCode: "provider_timeout" };
    const delivery = runtime();
    await expect(runSendLinkedInReply(delivery, ids.send)).resolves.toEqual({
      outcome: "recorded",
      state: "unknown",
    });
    await expect(runSendLinkedInReply(delivery, ids.send)).resolves.toEqual({
      outcome: "stale",
    });
    expect(provider.requests).toHaveLength(1);
  });

  it("retries a busy claim after the lease without calling HeyReach", async () => {
    database.claimLinkedInTriageReply.mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-11-23T12:02:00.000Z",
    });
    const result = await new InngestTestEngine({
      function: createSendLinkedInReply(inngest(), runtime()),
    }).execute({ events: [event()] });
    expect(result.error).toMatchObject({
      message: "linkedin_reply_claim_busy",
      name: "RetryAfterError",
    });
    expect(provider.requests).toHaveLength(0);
  });

  it("replaces a thrown store error with a content-free code", async () => {
    database.claimLinkedInTriageReply.mockRejectedValue(
      new Error(`database said ${memberWords}`),
    );
    await expect(runSendLinkedInReply(runtime(), ids.send)).rejects.toThrow(
      /^linkedin_reply_send_failed$/u,
    );
  });

  it("settles a crash after the dispatch mark through the claim, never a second call", async () => {
    const delivery = runtime();
    database.recordLinkedInTriageReplyResult.mockRejectedValueOnce(
      new Error("connection lost"),
    );
    await expect(runSendLinkedInReply(delivery, ids.send)).rejects.toThrow(
      "linkedin_reply_send_failed",
    );
    await expect(runSendLinkedInReply(delivery, ids.send)).resolves.toEqual({
      outcome: "stale",
    });
    expect(provider.requests).toHaveLength(1);
  });
});

describe("sweep-linkedin-replies-v1", () => {
  it("declares its id, retries, concurrency and five-minute cron", () => {
    const options = (
      createSweepLinkedInReplies(inngest(), runtime()) as unknown as {
        opts: {
          id: string;
          retries: number;
          concurrency: unknown;
          triggers: { cron: string }[];
        };
      }
    ).opts;
    expect(options.id).toBe("sweep-linkedin-replies-v1");
    expect(options.retries).toBe(0);
    expect(options.concurrency).toBe(1);
    expect(options.triggers).toEqual([{ cron: "*/5 * * * *" }]);
  });

  it("always sweeps but redelivers nothing while the gate is off", async () => {
    const result = await new InngestTestEngine({
      function: createSweepLinkedInReplies(inngest(), runtime(false)),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      swept: {
        outcome: "swept",
        counts: {
          requeued: 1,
          lapsedUnknown: 0,
          unresolved: 0,
          echoOverdue: 0,
        },
      },
      redelivered: null,
    });
    expect(database.sweepLinkedInTriageReplies).toHaveBeenCalledWith({
      limit: 50,
    });
    expect(database.listLinkedInTriageRepliesDue).not.toHaveBeenCalled();
    expect(provider.requests).toHaveLength(0);
  });

  it("redelivers due queued sends through the claim fence with counts only", async () => {
    const result = await new InngestTestEngine({
      function: createSweepLinkedInReplies(inngest(), runtime()),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      redelivered: { outcome: "listed", counts: { recorded: 1 } },
    });
    expect(database.listLinkedInTriageRepliesDue).toHaveBeenCalledWith({
      limit: 10,
    });
    expect(provider.requests).toHaveLength(1);
    expect(JSON.stringify(result.result)).not.toContain(ids.send);
  });

  it("counts a failing redelivery without aborting the sweep", async () => {
    database.claimLinkedInTriageReply.mockRejectedValue(new Error("db"));
    const result = await new InngestTestEngine({
      function: createSweepLinkedInReplies(inngest(), runtime()),
    }).execute({ events: [timer] });
    expect(result.result).toMatchObject({
      redelivered: { outcome: "listed", counts: { errored: 1 } },
    });
  });

  it("throws a content-free code when the sweep fails", async () => {
    database.sweepLinkedInTriageReplies.mockRejectedValue(
      new Error("secret detail"),
    );
    const result = await new InngestTestEngine({
      function: createSweepLinkedInReplies(inngest(), runtime(false)),
    }).execute({ events: [timer] });
    expect(result.error).toMatchObject({
      message: "linkedin_reply_sweep_failed",
    });
  });
});
