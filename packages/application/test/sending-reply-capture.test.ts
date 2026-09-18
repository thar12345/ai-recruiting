import { describe, expect, it } from "vitest";

import {
  captureReply,
  captureUnattributedInbound,
  type ConversationThreadBindingOutcome,
  type EnsureConversationResult,
  type ObservationApplicationOutcome,
  type RecordReplyResult,
  type ReplyCaptureStorePort,
  type ReplyFactContext,
} from "../src/index.ts";

const enrollmentId = "6d4f5f6a-1c7e-4f2a-9b3d-8e7c1a2b3c4d";
const conversationId = "7a1b2c3d-4e5f-4061-8273-849506172839";
const messageId = "9f8e7d6c-5b4a-4392-8172-635445362718";
const observationId = "1a2b3c4d-5e6f-4071-8293-a4b5c6d7e8f9";
const deliveryId = "2b3c4d5e-6f70-4182-93a4-b5c6d7e8f9a0";
const connectionId = "3c4d5e6f-7081-4293-a4b5-c6d7e8f9a0b1";
const noAlerts = { raise: async () => undefined };

type Call = Readonly<{ name: string; argument: unknown }>;

function store(
  overrides: Partial<{
    bindOutcome: ConversationThreadBindingOutcome;
    conversation: EnsureConversationResult;
    markOutcome: ObservationApplicationOutcome;
    recorded: RecordReplyResult;
  }> = {},
): Readonly<{ calls: Call[]; port: ReplyCaptureStorePort }> {
  const calls: Call[] = [];
  const port: ReplyCaptureStorePort = {
    bindConversationThread: async (command) => {
      calls.push({ argument: command, name: "bindConversationThread" });
      return overrides.bindOutcome ?? "bound";
    },
    ensureConversation: async (command) => {
      calls.push({ argument: command, name: "ensureConversation" });
      return (
        overrides.conversation ?? {
          conversationId,
          outcome: "created" as const,
        }
      );
    },
    markObservationApplied: async (observationId, appliedAt) => {
      calls.push({
        argument: { now: appliedAt, observationId },
        name: "markObservationApplied",
      });
      return overrides.markOutcome ?? "applied";
    },
    recordReply: async (command) => {
      calls.push({ argument: command, name: "recordReply" });
      return (
        overrides.recorded ?? {
          handoffState: "pending",
          messageId,
          outboxEventId: "4d5e6f70-8192-43a4-b5c6-d7e8f9a0b1c2",
          outcome: "recorded" as const,
          // A first delivery that stopped the replier and held one LinkedIn
          // enrollment it could queue no control for. The two are never equal
          // in this fixture on purpose: a reducer that summed or swapped them
          // would still look right against a pair of zeroes or a matching pair.
          stop: { heldWithoutControlCount: 1, queuedControlCount: 2 },
        }
      );
    },
  };
  return { calls, port };
}

function context(overrides: Partial<ReplyFactContext> = {}): ReplyFactContext {
  return {
    correlationId: "5e6f7081-92a3-44b5-86d7-e8f9a0b1c2d3",
    deliveryId,
    evidence: {
      fromAddress: null,
      leadEmail: "candidate@example.com",
      mailboxAddress: "sender@sending.example",
      providerCampaignId: "6f708192-a3b4-45c6-97e8-f9a0b1c2d3e4",
      providerLeadId: "lead-9",
      provenaEnrollmentId: null,
    },
    facts: {
      channel: "email",
      mailboxAddress: "sender@sending.example",
      providerCampaignInternalId: "7a8192a3-b4c5-46d7-88f9-a0b1c2d3e4f5",
      providerLeadId: "lead-9",
      sequenceEnrollmentId: enrollmentId,
    },
    now: new Date("2026-09-08T12:00:00.000Z"),
    observationId,
    observationState: "pending",
    occurredAt: new Date("2026-09-08T11:59:00.000Z"),
    providerConnectionId: connectionId,
    reply: {
      bodyText: null,
      externalMessageId: "email-77",
      externalThreadId: "thread-7",
      subject: "Re: Senior engineer",
    },
    ...overrides,
  };
}

function names(calls: readonly Call[]): readonly string[] {
  return calls.map(({ name }) => name);
}

describe("captureReply", () => {
  it("records the reply and binds the thread", async () => {
    const { calls, port } = store();

    await expect(
      captureReply({ alerts: noAlerts, store: port }, context()),
    ).resolves.toEqual({
      messageId,
      outcome: "recorded",
      threadBinding: "bound",
    });

    expect(names(calls)).toEqual([
      "recordReply",
      "ensureConversation",
      "bindConversationThread",
    ]);
  });

  it("records the reply before it claims the thread identity", async () => {
    // A conversation holding a message and no bound thread is incomplete. A
    // thread bound to a conversation holding no message is a claim on an
    // identity we have not earned, so the order is not arbitrary.
    const { calls, port } = store();
    await captureReply({ alerts: noAlerts, store: port }, context());

    expect(names(calls).indexOf("recordReply")).toBeLessThan(
      names(calls).indexOf("bindConversationThread"),
    );
  });

  it("passes the delivery link so an unfetched body is not a confident empty", async () => {
    const { calls, port } = store();
    await captureReply(
      { alerts: noAlerts, store: port },
      context({
        reply: {
          bodyText: null,
          externalMessageId: "email-77",
          externalThreadId: null,
          subject: null,
        },
      }),
    );

    const recordCall = calls.find(({ name }) => name === "recordReply");
    expect(recordCall?.argument).toMatchObject({
      bodyText: "",
      contentUnavailable: true,
      deliveryId,
      leadEmail: "candidate@example.com",
      mailboxAddress: "sender@sending.example",
      providerCampaignInternalId: "7a8192a3-b4c5-46d7-88f9-a0b1c2d3e4f5",
      providerConnectionId: connectionId,
      provenaEnrollmentId: null,
      subject: null,
    });
  });

  it("persists reconcile provenance without fabricating a webhook delivery", async () => {
    const { calls, port } = store();
    await captureReply(
      { alerts: noAlerts, store: port },
      context({ deliveryId: null }),
    );
    expect(
      calls.find(({ name }) => name === "recordReply")?.argument,
    ).toMatchObject({ deliveryId: null, observationId });
  });

  it("stores a body the provider did supply", async () => {
    const { calls, port } = store();
    await captureReply(
      { alerts: noAlerts, store: port },
      context({
        reply: {
          bodyText: "Thanks, not right now.",
          externalMessageId: "email-77",
          externalThreadId: "thread-7",
          subject: "Re: Senior engineer",
        },
      }),
    );

    expect(
      calls.find(({ name }) => name === "recordReply")?.argument,
    ).toMatchObject({ bodyText: "Thanks, not right now." });
  });

  describe("attribution refusals never reach a writer", () => {
    it.each([
      [
        "reply_mailbox_mismatch",
        context({
          evidence: {
            ...context().evidence,
            mailboxAddress: "other@elsewhere.example",
          },
        }),
      ],
      [
        "reply_provider_lead_mismatch",
        context({
          evidence: { ...context().evidence, providerLeadId: "lead-42" },
        }),
      ],
      [
        "reply_channel_mismatch",
        context({
          facts: {
            ...context().facts,
            channel: "linkedin" as const,
            mailboxAddress: null,
          },
        }),
      ],
      [
        "reply_identity_incomplete",
        context({ evidence: { ...context().evidence, leadEmail: null } }),
      ],
    ])("refuses %s without writing anything", async (reasonCode, given) => {
      const { calls, port } = store();

      await expect(
        captureReply({ alerts: noAlerts, store: port }, given),
      ).resolves.toEqual({
        outcome: "pending_consumer",
        reasonCode,
      });

      // The point of the refusal. A refused fact stays durable and unreduced;
      // if any of these ran, a reply would have been written into a Company on
      // evidence we just declared contradictory.
      expect(calls).toEqual([]);
    });
  });

  describe("a conflicting thread does not withdraw the reply", () => {
    it("keeps the recorded reply and reports the refused binding", async () => {
      const { calls, port } = store({ bindOutcome: "conflict" });
      const alerts: unknown[] = [];

      await expect(
        captureReply(
          {
            alerts: { raise: async (alert) => void alerts.push(alert) },
            store: port,
          },
          context(),
        ),
      ).resolves.toEqual({
        messageId,
        outcome: "recorded",
        threadBinding: "conflict",
      });

      // Recorded, and the merge refused. Losing the reply would leave the
      // sequence running against someone who answered it.
      expect(names(calls)).toContain("recordReply");
      expect(alerts).toEqual([
        expect.objectContaining({
          dedupeKey: `reply_thread_identity_conflict:${observationId}`,
          reasonCode: "reply_thread_identity_conflict",
        }),
      ]);
    });

    it("reports an already-bound thread as success", async () => {
      const { port } = store({ bindOutcome: "already_bound" });

      await expect(
        captureReply({ alerts: noAlerts, store: port }, context()),
      ).resolves.toEqual({
        messageId,
        outcome: "recorded",
        threadBinding: "already_bound",
      });
    });
  });

  describe("a null thread is not a dedupe key", () => {
    it.each([null, "", "   "])(
      "does not attempt to bind thread %p",
      async (externalThreadId) => {
        const { calls, port } = store();

        const result = await captureReply(
          { alerts: noAlerts, store: port },
          context({
            reply: {
              bodyText: null,
              externalMessageId: "email-77",
              externalThreadId,
              subject: null,
            },
          }),
        );

        expect(result).toEqual({
          messageId,
          outcome: "recorded",
          threadBinding: "skipped",
        });
        expect(names(calls)).not.toContain("bindConversationThread");
      },
    );
  });

  describe("duplicates", () => {
    it("marks the observation applied when the reply already exists", async () => {
      // A distinct delivery whose content hash differs but whose provider
      // message id we hold. record_reply returns before its own application
      // marker, so this observation would otherwise stay pending forever.
      const { calls, port } = store({
        recorded: { handoffState: "pending", messageId, outcome: "duplicate" },
      });

      await expect(
        captureReply({ alerts: noAlerts, store: port }, context()),
      ).resolves.toEqual({
        messageId,
        outcome: "duplicate",
        threadBinding: "bound",
      });

      expect(names(calls)).toContain("markObservationApplied");
      expect(
        calls.find(({ name }) => name === "markObservationApplied")?.argument,
      ).toMatchObject({ observationId });
    });

    it("does not mark the observation applied on a fresh record", async () => {
      // record_reply already did it inside its own transaction. A second call
      // would be a redundant writer for a marker that is already correct.
      const { calls, port } = store();
      await captureReply({ alerts: noAlerts, store: port }, context());

      expect(names(calls)).not.toContain("markObservationApplied");
    });

    it("still binds the thread on a duplicate", async () => {
      // The first delivery may have carried no thread. A later one that does
      // is the first chance to bind it.
      const { calls, port } = store({
        recorded: { handoffState: "pending", messageId, outcome: "duplicate" },
      });
      await captureReply({ alerts: noAlerts, store: port }, context());

      expect(names(calls)).toContain("bindConversationThread");
    });
  });

  describe("missing enrollment", () => {
    it("fails for retry when a successful writer cannot reload its conversation", async () => {
      const { calls, port } = store({ conversation: { outcome: "not_found" } });

      await expect(
        captureReply({ alerts: noAlerts, store: port }, context()),
      ).rejects.toThrow("reply_conversation_invariant");

      expect(names(calls)).toEqual(["recordReply", "ensureConversation"]);
    });

    it("rejects permanently when the writer cannot find the enrollment", async () => {
      const { port } = store({ recorded: { outcome: "not_found" } });

      await expect(
        captureReply({ alerts: noAlerts, store: port }, context()),
      ).resolves.toEqual({
        errorCode: "reply_enrollment_missing",
        outcome: "rejected",
        permanent: true,
      });
    });
  });

  it("keeps an observation mismatch pending and raises durable evidence", async () => {
    const { calls, port } = store({
      recorded: { outcome: "observation_mismatch" },
    });
    const alerts: unknown[] = [];
    await expect(
      captureReply(
        {
          alerts: { raise: async (alert) => void alerts.push(alert) },
          store: port,
        },
        context(),
      ),
    ).resolves.toEqual({
      outcome: "pending_consumer",
      reasonCode: "reply_observation_mismatch",
    });
    expect(alerts).toEqual([
      expect.objectContaining({
        dedupeKey: `reply_observation_mismatch:${observationId}`,
      }),
    ]);
    expect(names(calls)).toEqual(["recordReply"]);
  });

  it("raises a poll observation mismatch against the connection, which has no delivery row", async () => {
    const { port } = store({
      recorded: { outcome: "observation_mismatch" },
    });
    const alerts: unknown[] = [];
    await captureReply(
      {
        alerts: { raise: async (alert) => void alerts.push(alert) },
        store: port,
      },
      context({ deliveryId: null }),
    );
    expect(alerts).toEqual([
      {
        dedupeKey: `reply_observation_mismatch:${observationId}`,
        reasonCode: "reply_observation_mismatch",
        subjectId: context().providerConnectionId,
        subjectType: "provider_connection",
        type: "manual_triage",
      },
    ]);
  });

  it("reports an owner conflict apart from an observation mismatch", async () => {
    const { port } = store({ recorded: { outcome: "owner_conflict" } });
    const alerts: unknown[] = [];
    await expect(
      captureReply(
        {
          alerts: { raise: async (alert) => void alerts.push(alert) },
          store: port,
        },
        context(),
      ),
    ).resolves.toEqual({
      outcome: "pending_consumer",
      reasonCode: "reply_owner_conflict",
    });
    expect(alerts).toEqual([
      expect.objectContaining({
        dedupeKey: `reply_owner_conflict:${observationId}`,
        reasonCode: "reply_owner_conflict",
      }),
    ]);
  });

  it("reports an owner conflict apart from an observation mismatch", async () => {
    const { port } = store({ recorded: { outcome: "owner_conflict" } });
    const alerts: unknown[] = [];
    await expect(
      captureReply(
        {
          alerts: { raise: async (alert) => void alerts.push(alert) },
          store: port,
        },
        context(),
      ),
    ).resolves.toEqual({
      outcome: "pending_consumer",
      reasonCode: "reply_owner_conflict",
    });
    expect(alerts).toEqual([
      expect.objectContaining({
        dedupeKey: `reply_owner_conflict:${observationId}`,
        reasonCode: "reply_owner_conflict",
      }),
    ]);
  });

  it("carries the observed differing address through to the writer", async () => {
    const { calls, port } = store();
    await captureReply(
      { alerts: noAlerts, store: port },
      context({
        evidence: {
          ...context().evidence,
          fromAddress: "personal@gmail.example",
        },
      }),
    );

    expect(
      calls.find(({ name }) => name === "recordReply")?.argument,
    ).toMatchObject({
      addressDiffers: true,
      replySenderAddress: "personal@gmail.example",
    });
  });

  it("reuses an existing conversation rather than creating a second", async () => {
    const { calls, port } = store({
      conversation: { conversationId, outcome: "existing" },
    });

    await captureReply({ alerts: noAlerts, store: port }, context());

    expect(
      calls.find(({ name }) => name === "bindConversationThread")?.argument,
    ).toMatchObject({ conversationId });
  });
});

describe("captureUnattributedInbound", () => {
  it("leaves an unmatched inbound pending with no owner invented", () => {
    expect(captureUnattributedInbound({ state: "unmatched" })).toEqual({
      outcome: "pending_consumer",
      reasonCode: "reply_unattributed",
    });
  });

  it("distinguishes contradictory evidence from no evidence", () => {
    expect(captureUnattributedInbound({ state: "conflict" })).toEqual({
      outcome: "pending_consumer",
      reasonCode: "reply_identity_conflict",
    });
  });

  it("returns synchronously, so it holds no path to a writer", () => {
    // Not a shape assertion for its own sake. An app.replies row requires a
    // message, which requires a conversation, company, role and candidacy;
    // choosing any of them for an unmatched inbound is the address-only
    // cross-Company merge by another door. A synchronous return is the
    // structural proof that this function cannot await a store call at all,
    // which is a stronger guarantee than asserting that it did not make one.
    const result = captureUnattributedInbound({ state: "unmatched" });
    expect(result).not.toBeInstanceOf(Promise);
    expect(result).toHaveProperty("outcome", "pending_consumer");
  });
});
