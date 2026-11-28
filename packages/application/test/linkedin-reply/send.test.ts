import { describe, expect, it, vi } from "vitest";

import {
  LinkedInTriageReplyRetryableError,
  linkedInTriageReplyLeaseSeconds,
  sendLinkedInTriageReply,
  type HeyReachReplyRequest,
  type HeyReachReplyResult,
  type LinkedInTriageReplyClaim,
  type LinkedInTriageReplyClaimResult,
  type LinkedInTriageReplyDispatchMark,
  type LinkedInTriageReplyRecordOutcome,
  type LinkedInTriageReplyResult,
  type ProviderCallContext,
  type ProviderIdempotencyClaim,
  type ProviderIdempotencyPort,
  type SendLinkedInTriageReplyPorts,
} from "../../src/index.ts";

const ids = {
  send: "77777777-7777-4777-8777-777777777777",
  token: "22222222-2222-4222-8222-222222222222",
  connection: "33333333-3333-4333-8333-333333333333",
  correlation: "44444444-4444-4444-8444-444444444444",
} as const;
const now = new Date("2026-11-23T12:00:00.000Z");
const credentialDigest = "a".repeat(64);
const claim: LinkedInTriageReplyClaim = Object.freeze({
  sendId: ids.send,
  claimToken: ids.token,
  claimGeneration: 3,
  providerConnectionId: ids.connection,
  workspaceId: "123",
  senderAccountId: "456",
  conversationId: "synthetic-conversation",
  bodyText: "Synthetic reply",
  correlationId: ids.correlation,
});
const fence = {
  sendId: ids.send,
  claimToken: ids.token,
  claimGeneration: 3,
};

function harness(
  options: Readonly<{
    enabled?: boolean | (() => boolean);
    claim?: LinkedInTriageReplyClaimResult;
    mark?: LinkedInTriageReplyDispatchMark;
    answer?: HeyReachReplyResult;
    effectClaim?: ProviderIdempotencyClaim;
    recorded?: LinkedInTriageReplyRecordOutcome;
    workspaceId?: string;
  }> = {},
) {
  const sent: {
    request: HeyReachReplyRequest;
    context: ProviderCallContext;
  }[] = [];
  const recordedResults: LinkedInTriageReplyResult[] = [];
  const idempotency = {
    claim: vi.fn<ProviderIdempotencyPort["claim"]>(
      async () => options.effectClaim ?? { outcome: "claimed" },
    ),
    complete: vi.fn<ProviderIdempotencyPort["complete"]>(async () => {}),
    fail: vi.fn<ProviderIdempotencyPort["fail"]>(async () => {}),
    markAmbiguous: vi.fn<ProviderIdempotencyPort["markAmbiguous"]>(
      async () => {},
    ),
    release: vi.fn<ProviderIdempotencyPort["release"]>(async () => {}),
  };
  const store = {
    claimLinkedInTriageReply: vi.fn(
      async (): Promise<LinkedInTriageReplyClaimResult> =>
        options.claim ?? { outcome: "claimed", claim },
    ),
    markLinkedInTriageReplyDispatching: vi.fn(
      async (): Promise<LinkedInTriageReplyDispatchMark> =>
        options.mark ?? { outcome: "dispatching" },
    ),
    recordLinkedInTriageReplyResult: vi.fn(
      async (
        _fence: unknown,
        result: LinkedInTriageReplyResult,
      ): Promise<LinkedInTriageReplyRecordOutcome> => {
        recordedResults.push(result);
        return (
          options.recorded ?? {
            outcome: "recorded",
            state:
              result.kind === "accepted"
                ? "accepted"
                : result.kind === "rejected"
                  ? "failed"
                  : "unknown",
          }
        );
      },
    ),
    expediteLinkedInReplyPoll: vi.fn(async () => ({
      outcome: "expedited" as const,
    })),
  };
  const enabled = options.enabled ?? true;
  const ports: SendLinkedInTriageReplyPorts = {
    canDispatch: typeof enabled === "function" ? enabled : () => enabled,
    credentialSha256: credentialDigest,
    idempotency,
    now: () => now,
    provider: {
      sendMessage: async (request, context) => {
        sent.push({ request, context });
        return (
          options.answer ?? { outcome: "acknowledged", contactProof: false }
        );
      },
    },
    store,
    workspaceId: options.workspaceId ?? "123",
  };
  return { ports, store, sent, recordedResults, idempotency };
}
const command = { sendId: ids.send, claimToken: ids.token };

describe("sendLinkedInTriageReply", () => {
  it("claims, marks, sends once, records accepted and expedites the poll", async () => {
    const h = harness();
    await expect(sendLinkedInTriageReply(h.ports, command)).resolves.toEqual({
      outcome: "recorded",
      state: "accepted",
    });
    expect(h.store.claimLinkedInTriageReply).toHaveBeenCalledWith({
      sendId: ids.send,
      claimToken: ids.token,
      leaseSeconds: linkedInTriageReplyLeaseSeconds,
    });
    expect(h.store.markLinkedInTriageReplyDispatching).toHaveBeenCalledWith(
      fence,
      credentialDigest,
    );
    expect(
      h.store.markLinkedInTriageReplyDispatching.mock.invocationCallOrder[0],
    ).toBeLessThan(h.idempotency.claim.mock.invocationCallOrder[0] ?? 0);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.request).toEqual({
      workspaceId: "123",
      senderAccountId: "456",
      conversationId: "synthetic-conversation",
      message: "Synthetic reply",
    });
    expect(h.sent[0]?.context.idempotencyKey).toBe(
      `v1|heyreach_linkedin_reply|${ids.send}`,
    );
    expect(h.idempotency.claim).toHaveBeenCalledWith(
      expect.objectContaining({ scope: "provider_effect:heyreach" }),
    );
    expect(h.recordedResults).toEqual([{ kind: "accepted" }]);
    expect(h.store.expediteLinkedInReplyPoll).toHaveBeenCalledWith({
      sendId: ids.send,
    });
  });

  it("claims nothing and sends nothing while the gate is off", async () => {
    const h = harness({ enabled: false });
    await expect(sendLinkedInTriageReply(h.ports, command)).resolves.toEqual({
      outcome: "not_enabled",
    });
    expect(h.store.claimLinkedInTriageReply).not.toHaveBeenCalled();
    expect(h.sent).toHaveLength(0);
  });

  it("stops before the dispatch mark when the gate turns off after the claim", async () => {
    let calls = 0;
    const h = harness({ enabled: () => ++calls === 1 });
    await expect(sendLinkedInTriageReply(h.ports, command)).resolves.toEqual({
      outcome: "not_enabled",
    });
    expect(h.store.markLinkedInTriageReplyDispatching).not.toHaveBeenCalled();
    expect(h.sent).toHaveLength(0);
  });

  it("never sends a claim for another workspace", async () => {
    const h = harness({ workspaceId: "999" });
    await expect(sendLinkedInTriageReply(h.ports, command)).resolves.toEqual({
      outcome: "workspace_mismatch",
    });
    expect(h.store.markLinkedInTriageReplyDispatching).not.toHaveBeenCalled();
    expect(h.sent).toHaveLength(0);
  });

  it.each([
    [{ outcome: "busy", retryAt: "2026-11-23T12:02:00.000Z" }],
    [{ outcome: "refused", code: "send_expired" }],
    [{ outcome: "stale" }],
    [{ outcome: "not_found" }],
    [{ outcome: "invalid_request" }],
  ] as const)("returns claim outcome %o without sending", async (claimed) => {
    const h = harness({ claim: claimed });
    await expect(sendLinkedInTriageReply(h.ports, command)).resolves.toEqual(
      claimed,
    );
    expect(h.store.markLinkedInTriageReplyDispatching).not.toHaveBeenCalled();
    expect(h.sent).toHaveLength(0);
  });

  it.each([
    [{ outcome: "refused", code: "authority_unavailable" }],
    [{ outcome: "refused", code: "person_suppressed" }],
    [{ outcome: "refused", code: "sender_incident_open" }],
    [{ outcome: "refused", code: "thread_changed" }],
    [{ outcome: "stale" }],
    [{ outcome: "deferred_budget", retryAt: "2026-11-24T05:00:00.000Z" }],
  ] as const)(
    "sends nothing when the dispatch mark refuses or defers: %o",
    async (mark) => {
      const h = harness({ mark });
      await expect(sendLinkedInTriageReply(h.ports, command)).resolves.toEqual(
        mark,
      );
      expect(h.idempotency.claim).not.toHaveBeenCalled();
      expect(h.sent).toHaveLength(0);
    },
  );

  it("records a definite refusal as failed and does not expedite", async () => {
    const h = harness({
      answer: {
        outcome: "rejected",
        errorCode: "provider_rate_limited",
        kind: "rate_limited",
        retryable: false,
      },
    });
    await expect(sendLinkedInTriageReply(h.ports, command)).resolves.toEqual({
      outcome: "recorded",
      state: "failed",
    });
    expect(h.recordedResults).toEqual([
      { kind: "rejected", failureCode: "provider_rate_limited" },
    ]);
    expect(h.idempotency.fail).toHaveBeenCalledTimes(1);
    expect(h.idempotency.release).not.toHaveBeenCalled();
    expect(h.store.expediteLinkedInReplyPoll).not.toHaveBeenCalled();
  });

  it("records an ambiguous answer as unknown, holds the effect and never resends", async () => {
    const h = harness({
      answer: { outcome: "ambiguous", reasonCode: "provider_timeout" },
    });
    await expect(sendLinkedInTriageReply(h.ports, command)).resolves.toEqual({
      outcome: "recorded",
      state: "unknown",
    });
    expect(h.sent).toHaveLength(1);
    expect(h.recordedResults).toEqual([
      { kind: "ambiguous", unknownCode: "provider_timeout" },
    ]);
    expect(h.idempotency.markAmbiguous).toHaveBeenCalledWith(
      expect.objectContaining({ reasonCode: "linkedin_reply_settled_by_echo" }),
    );
    expect(h.idempotency.release).not.toHaveBeenCalled();
    expect(h.store.expediteLinkedInReplyPoll).toHaveBeenCalledTimes(1);
  });

  it("settles a taken-over effect unknown without calling the provider", async () => {
    const h = harness({ effectClaim: { outcome: "expired_claim" } });
    await expect(sendLinkedInTriageReply(h.ports, command)).resolves.toEqual({
      outcome: "recorded",
      state: "unknown",
    });
    expect(h.sent).toHaveLength(0);
    expect(h.recordedResults).toEqual([
      { kind: "ambiguous", unknownCode: "provider_unavailable" },
    ]);
  });

  it("records a stored completion as accepted without calling again", async () => {
    const h = harness({
      effectClaim: { outcome: "completed", externalId: null },
    });
    await sendLinkedInTriageReply(h.ports, command);
    expect(h.sent).toHaveLength(0);
    expect(h.recordedResults).toEqual([{ kind: "accepted" }]);
  });

  it("keeps a stored failure it did not write as unknown unless it is a known refusal", async () => {
    const stored = harness({
      effectClaim: {
        outcome: "failed_permanently",
        errorCode: "provider_conflict",
      },
    });
    await sendLinkedInTriageReply(stored.ports, command);
    expect(stored.recordedResults).toEqual([
      { kind: "rejected", failureCode: "provider_conflict" },
    ]);
    const foreign = harness({
      effectClaim: { outcome: "failed_permanently", errorCode: "other" },
    });
    await sendLinkedInTriageReply(foreign.ports, command);
    expect(foreign.recordedResults).toEqual([
      { kind: "ambiguous", unknownCode: "provider_unavailable" },
    ]);
    expect(stored.sent).toHaveLength(0);
    expect(foreign.sent).toHaveLength(0);
  });

  it("throws for retry while another holder has the effect, leaving it dispatching", async () => {
    const h = harness({ effectClaim: { outcome: "in_flight" } });
    await expect(sendLinkedInTriageReply(h.ports, command)).rejects.toThrow(
      LinkedInTriageReplyRetryableError,
    );
    expect(h.sent).toHaveLength(0);
    expect(h.store.recordLinkedInTriageReplyResult).not.toHaveBeenCalled();
  });

  it("reports an echo-confirmed send and a stale fence truthfully", async () => {
    const confirmed = harness({
      recorded: { outcome: "recorded", state: "confirmed" },
    });
    await expect(
      sendLinkedInTriageReply(confirmed.ports, command),
    ).resolves.toEqual({ outcome: "recorded", state: "confirmed" });
    const stale = harness({ recorded: { outcome: "stale" } });
    await expect(
      sendLinkedInTriageReply(stale.ports, command),
    ).resolves.toEqual({ outcome: "stale" });
    expect(stale.store.expediteLinkedInReplyPoll).not.toHaveBeenCalled();
  });

  it("throws when the send vanished after dispatch", async () => {
    const h = harness({ recorded: { outcome: "not_found" } });
    await expect(sendLinkedInTriageReply(h.ports, command)).rejects.toThrow(
      "linkedin_reply_vanished",
    );
  });

  it("tolerates an expedite failure", async () => {
    const h = harness();
    h.store.expediteLinkedInReplyPoll.mockRejectedValueOnce(new Error("db"));
    await expect(sendLinkedInTriageReply(h.ports, command)).resolves.toEqual({
      outcome: "recorded",
      state: "accepted",
    });
  });

  it("keeps message text out of the result", async () => {
    const h = harness();
    const result = await sendLinkedInTriageReply(h.ports, command);
    expect(JSON.stringify(result)).not.toContain("Synthetic reply");
    expect(JSON.stringify(result)).not.toContain("synthetic-conversation");
  });
});
