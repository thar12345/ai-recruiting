import type { SendingWebhookEnvelope } from "@provena/contracts";
import type {
  SendEnrollmentSnapshot,
  SendExecutionCandidate,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  createSendConfirmationHandler,
  createSequenceCompletionHandler,
  outboundOccurrenceToleranceMs,
  settleOutboundAttribution,
  type MatchedSendingFactContext,
  type ProvisionalSendObservation,
  type SendConfirmationOutcome,
  type SendingFactStore,
  type SequenceCompletionOutcome,
  type SequenceCompletionSnapshot,
} from "../../src/index.ts";

const now = new Date("2026-09-15T04:00:00Z");
const occurredAt = new Date("2026-09-15T03:30:00Z");
const correlationId = "11111111-1111-4111-8111-111111111111";
const policyDay = "2026-09-14";

const envelope = (
  overrides: Partial<SendingWebhookEnvelope> = {},
): SendingWebhookEnvelope => ({
  eventType: "email_sent",
  evidenceSha256: "sha-1",
  leadEmail: "lead@example.com",
  mailboxAddress: null,
  occurredAt,
  providerCampaignId: "campaign-1",
  providerLeadId: null,
  provenaEnrollmentId: null,
  resourceCreatedAt: null,
  resourceId: null,
  resourceType: null,
  stepOrdinal: 1,
  ...overrides,
});

const context = (
  overrides: Partial<MatchedSendingFactContext> = {},
): MatchedSendingFactContext => ({
  correlationId,
  delivery: {
    attemptCount: 1,
    claimToken: "claim-1",
    eventType: "email_sent",
    id: "inbox-1",
    payload: {},
    provider: "instantly",
    providerConnectionId: "connection-1",
  },
  envelope: envelope(),
  match: {
    campaignMembershipId: "membership-1",
    companyId: "company-1",
    personId: "person-1",
    sendingInboxId: "mailbox-1",
    sequenceEnrollmentId: "enrollment-1",
  },
  now,
  observationId: "observation-1",
  observationState: "pending",
  payload: {},
  ...overrides,
});

const enrollment = (
  overrides: Partial<SendEnrollmentSnapshot> = {},
): SendEnrollmentSnapshot => ({
  contactedAt: null,
  firstSentAt: null,
  mailboxAddress: "ada@warp-talent.com",
  status: "active",
  timeZone: "America/New_York",
  ...overrides,
});

const candidate = (
  overrides: Partial<SendExecutionCandidate> = {},
): SendExecutionCandidate => ({
  campaignVersionId: "version-1",
  claimedByObservationId: null,
  position: 1,
  sequenceStepExecutionId: "execution-1",
  status: "scheduled",
  ...overrides,
});

type StoreCalls = Readonly<{
  sends: Parameters<SendingFactStore["recordSendConfirmed"]>[0][];
  completions: Parameters<SendingFactStore["recordSequenceCompleted"]>[0][];
  settlements: Parameters<SendingFactStore["settleAttribution"]>[0][];
}>;

function store(
  options: Readonly<{
    candidates?: readonly SendExecutionCandidate[];
    completionOutcome?: SequenceCompletionOutcome;
    completionSnapshot?: SequenceCompletionSnapshot | null;
    enrollment?: SendEnrollmentSnapshot;
    sendOutcome?: SendConfirmationOutcome;
    sendSnapshotMissing?: boolean;
    /** The day the command says it counted against. `undefined` means agreeing. */
    sendingDay?: string | null;
    settleOutcome?: Awaited<
      ReturnType<SendingFactStore["settleAttribution"]>
    >["outcome"];
  }> = {},
): Readonly<{ calls: StoreCalls; port: SendingFactStore }> {
  const calls: StoreCalls = {
    completions: [],
    sends: [],
    settlements: [],
  };
  return {
    calls,
    port: {
      loadCompletionSnapshot: async () =>
        options.completionSnapshot === undefined
          ? {
              enrollmentStatus: "active",
              finalStepSent: true,
              hasRecordedReply: false,
            }
          : options.completionSnapshot,
      loadSendSnapshot: async () =>
        options.sendSnapshotMissing === true
          ? null
          : {
              candidates: options.candidates ?? [candidate()],
              enrollment: options.enrollment ?? enrollment(),
            },
      recordSendConfirmed: async (request) => {
        calls.sends.push(request);
        return {
          outcome: options.sendOutcome ?? "recorded",
          sendingDay:
            options.sendingDay === undefined ? policyDay : options.sendingDay,
        };
      },
      recordSequenceCompleted: async (request) => {
        calls.completions.push(request);
        return { outcome: options.completionOutcome ?? "completed" };
      },
      settleAttribution: async (request) => {
        calls.settlements.push(request);
        return { outcome: options.settleOutcome ?? "settled" };
      },
    },
  };
}

describe("the send handler", () => {
  it("records the send through the protected command", async () => {
    const fake = store();
    const result = await createSendConfirmationHandler({
      store: fake.port,
    }).applyMatched(context());
    expect(result).toEqual({ outcome: "applied" });
    expect(fake.calls.sends).toHaveLength(1);
    expect(fake.calls.sends[0]).toMatchObject({
      correlationId,
      observationId: "observation-1",
      occurredAt,
      sequenceEnrollmentId: "enrollment-1",
    });
  });

  it("passes the provider's occurrence time, never the processing time", async () => {
    const fake = store();
    await createSendConfirmationHandler({ store: fake.port }).applyMatched(
      context(),
    );
    expect(fake.calls.sends[0]?.occurredAt).toEqual(occurredAt);
    expect(fake.calls.sends[0]?.occurredAt).not.toEqual(now);
  });

  it("writes nothing when this exact content already reduced", async () => {
    const fake = store();
    const result = await createSendConfirmationHandler({
      store: fake.port,
    }).applyMatched(context({ observationState: "applied" }));
    expect(result).toEqual({ outcome: "applied" });
    expect(fake.calls.sends).toEqual([]);
  });

  it("records a provisional send with no version and no execution", async () => {
    // The observed email_sent payload has no message id, so this is the normal
    // path rather than an edge case.
    const fake = store();
    await createSendConfirmationHandler({ store: fake.port }).applyMatched(
      context(),
    );
    expect(fake.calls.sends[0]).toMatchObject({
      campaignVersionId: null,
      externalMessageId: null,
      sequenceStepExecutionId: null,
      sentBodyText: null,
    });
  });

  it("passes the provider's own step through for the command to corroborate", async () => {
    // The command resolves an execution only where this agrees with its own
    // release history. If this field never arrived the agreement rule would be
    // unreachable in production while still looking implemented in the command.
    const fake = store();
    await createSendConfirmationHandler({ store: fake.port }).applyMatched(
      context({ envelope: envelope({ stepOrdinal: 2 }) }),
    );
    expect(fake.calls.sends[0]?.providerStep).toBe(2);
  });

  it("sends no step rather than a default when the provider omits one", async () => {
    // A defaulted step would be corroborated against the earliest unclaimed
    // execution and could agree with it by coincidence, resolving an execution
    // on a value the provider never sent.
    const fake = store();
    await createSendConfirmationHandler({ store: fake.port }).applyMatched(
      context({ envelope: envelope({ stepOrdinal: null }) }),
    );
    expect(fake.calls.sends[0]?.providerStep).toBeNull();
  });

  it("attributes a send that does carry a message id", async () => {
    // The positive half: proves the null above comes from the absent id rather
    // than from the handler never attributing at all.
    const fake = store();
    await createSendConfirmationHandler({ store: fake.port }).applyMatched(
      context({
        envelope: envelope({ resourceId: "provider-message-1" }),
      }),
    );
    expect(fake.calls.sends[0]).toMatchObject({
      campaignVersionId: "version-1",
      externalMessageId: "provider-message-1",
      sequenceStepExecutionId: "execution-1",
    });
  });

  it.each(["replied", "stopped", "bounced", "completed"] as const)(
    "records a send that arrived after the enrollment %s",
    async (status) => {
      const fake = store({ enrollment: enrollment({ status }) });
      const result = await createSendConfirmationHandler({
        store: fake.port,
      }).applyMatched(context());
      expect(result).toEqual({ outcome: "applied" });
      expect(fake.calls.sends).toHaveLength(1);
    },
  );

  it("freezes first-send and contacted on the first send only", async () => {
    const first = store();
    await createSendConfirmationHandler({ store: first.port }).applyMatched(
      context(),
    );
    expect(first.calls.sends[0]).toMatchObject({
      freezeContactedAt: occurredAt,
      freezeFirstSentAt: occurredAt,
    });

    const second = store({
      enrollment: enrollment({
        contactedAt: new Date("2026-09-01T00:00:00Z"),
        firstSentAt: new Date("2026-09-01T00:00:00Z"),
      }),
    });
    await createSendConfirmationHandler({ store: second.port }).applyMatched(
      context(),
    );
    expect(second.calls.sends[0]).toMatchObject({
      freezeContactedAt: null,
      freezeFirstSentAt: null,
    });
  });

  it("refuses when the command counted the send against a different day", async () => {
    // The two days are computed under different locks. Disagreement means the
    // send was counted against an allowance the plan did not assume, which is
    // silent unless the returned day is actually read.
    const fake = store({ sendingDay: "2026-09-20" });
    const result = await createSendConfirmationHandler({
      store: fake.port,
    }).applyMatched(context());
    expect(result).toEqual({
      errorCode: "sending_send_day_disagreement",
      outcome: "rejected",
      permanent: true,
    });
    // The write already happened and stays durable; it is the delivery that
    // fails, so replay must still find the fact recorded.
    expect(fake.calls.sends).toHaveLength(1);
  });

  it("applies when both computations of the day agree", async () => {
    // The positive half: proves the comparison is a real gate rather than the
    // handler ignoring the returned day, which is how it read before.
    const fake = store({ sendingDay: policyDay });
    expect(
      await createSendConfirmationHandler({ store: fake.port }).applyMatched(
        context(),
      ),
    ).toEqual({ outcome: "applied" });
  });

  it("applies when the command reports no day to compare", async () => {
    // A null day is the no-ledger-row case, not a disagreement.
    const fake = store({ sendingDay: null });
    expect(
      await createSendConfirmationHandler({ store: fake.port }).applyMatched(
        context(),
      ),
    ).toEqual({ outcome: "applied" });
  });

  it("refuses permanently when the plan cannot resolve the policy zone", async () => {
    const fake = store({
      enrollment: enrollment({ timeZone: "Mars/Olympus" }),
    });
    const result = await createSendConfirmationHandler({
      store: fake.port,
    }).applyMatched(context());
    expect(result).toEqual({
      errorCode: "sending_send_plan_invalid_policy",
      outcome: "rejected",
      permanent: true,
    });
    expect(fake.calls.sends).toEqual([]);
  });

  it("retries when the enrollment snapshot is unavailable", async () => {
    const fake = store({ sendSnapshotMissing: true });
    const result = await createSendConfirmationHandler({
      store: fake.port,
    }).applyMatched(context());
    expect(result).toEqual({
      errorCode: "sending_enrollment_unavailable",
      outcome: "rejected",
      permanent: false,
    });
  });

  it("treats the command's duplicate answer as applied", async () => {
    const fake = store({ sendOutcome: "duplicate" });
    expect(
      await createSendConfirmationHandler({ store: fake.port }).applyMatched(
        context(),
      ),
    ).toEqual({ outcome: "applied" });
  });

  it.each(["attribution_conflict", "observation_mismatch"] as const)(
    "dead-letters on %s rather than retrying into the same disagreement",
    async (sendOutcome) => {
      const fake = store({ sendOutcome });
      expect(
        await createSendConfirmationHandler({ store: fake.port }).applyMatched(
          context(),
        ),
      ).toEqual({
        errorCode: `sending_send_${sendOutcome}`,
        outcome: "rejected",
        permanent: true,
      });
    },
  );

  it("declares no unresolved kind, so an unmatched send stays a send", async () => {
    expect(
      createSendConfirmationHandler({ store: store().port }).unresolvedFactKind,
    ).toBeNull();
  });
});

describe("the completion handler", () => {
  it("completes when the evidence supports it", async () => {
    const fake = store();
    const result = await createSequenceCompletionHandler({
      store: fake.port,
    }).applyMatched(context());
    expect(result).toEqual({ outcome: "applied" });
    expect(fake.calls.completions[0]).toMatchObject({
      observationId: "observation-1",
      occurredAt,
      sequenceEnrollmentId: "enrollment-1",
    });
  });

  it("does not complete without final-step send evidence", async () => {
    const fake = store({
      completionSnapshot: {
        enrollmentStatus: "active",
        finalStepSent: false,
        hasRecordedReply: false,
      },
    });
    const result = await createSequenceCompletionHandler({
      store: fake.port,
    }).applyMatched(context());
    expect(result).toEqual({
      outcome: "pending_consumer",
      reasonCode: "sending_completion_final_step_evidence_unsupported",
    });
    expect(fake.calls.completions).toEqual([]);
  });

  it("does not complete a member who replied", async () => {
    const fake = store({
      completionSnapshot: {
        enrollmentStatus: "active",
        finalStepSent: true,
        hasRecordedReply: true,
      },
    });
    const result = await createSequenceCompletionHandler({
      store: fake.port,
    }).applyMatched(context());
    expect(result).toEqual({
      outcome: "pending_consumer",
      reasonCode: "sending_completion_reply_recorded",
    });
    expect(fake.calls.completions).toEqual([]);
  });

  it("does not complete a stopped member", async () => {
    const fake = store({
      completionSnapshot: {
        enrollmentStatus: "stopped",
        finalStepSent: true,
        hasRecordedReply: false,
      },
    });
    expect(
      await createSequenceCompletionHandler({ store: fake.port }).applyMatched(
        context(),
      ),
    ).toEqual({
      outcome: "pending_consumer",
      reasonCode: "sending_completion_enrollment_not_active",
    });
  });

  it("keeps the fact pending when the command refuses under its own lock", async () => {
    // The snapshot said complete; the command re-read and disagreed. The
    // command wins and its reason is what is reported.
    const fake = store({
      completionOutcome: "refused_reply_recorded",
    });
    expect(
      await createSequenceCompletionHandler({ store: fake.port }).applyMatched(
        context(),
      ),
    ).toEqual({
      outcome: "pending_consumer",
      reasonCode: "sending_completion_refused_reply_recorded",
    });
  });

  it("treats an already-completed member as applied", async () => {
    const fake = store({ completionOutcome: "already_completed" });
    expect(
      await createSequenceCompletionHandler({ store: fake.port }).applyMatched(
        context(),
      ),
    ).toEqual({ outcome: "applied" });
  });

  it("writes nothing when this exact content already reduced", async () => {
    const fake = store();
    await createSequenceCompletionHandler({ store: fake.port }).applyMatched(
      context({ observationState: "applied" }),
    );
    expect(fake.calls.completions).toEqual([]);
  });
});

describe("settling a provisional send from outbound history", () => {
  const historyRecord = {
    createdAt: new Date("2026-09-16T09:00:00Z"),
    externalMessageId: "provider-message-1",
    mailboxAddress: "ada@warp-talent.com",
    occurredAt,
    providerCampaignId: "campaign-1",
    recipientAddress: "lead@example.com",
  };

  const provisionalSend: ProvisionalSendObservation = {
    boundExternalMessageId: null,
    campaignVersionId: "version-1",
    mailboxAddress: "ada@warp-talent.com",
    observationId: "observation-1",
    occurredAt,
    providerCampaignId: "campaign-1",
    recipientAddress: "lead@example.com",
    sequenceStepExecutionId: "execution-1",
  };

  const settle = (
    options: Readonly<{
      history?: readonly (typeof historyRecord)[];
      provisional?: readonly (typeof provisionalSend)[];
      store?: ReturnType<typeof store>;
    }> = {},
  ) => {
    const fake = options.store ?? store();
    return {
      fake,
      run: () =>
        settleOutboundAttribution(
          {
            history: {
              listOutbound: async () => options.history ?? [historyRecord],
            },
            provisional: {
              listProvisional: async () =>
                options.provisional ?? [provisionalSend],
            },
            store: fake.port,
          },
          {
            createdAfter: null,
            pageSize: 50,
            providerConnectionId: "connection-1",
          },
        ),
    };
  };

  it("binds the message id the send webhook never carried", async () => {
    const { fake, run } = settle();
    const result = await run();
    expect(result.settlements).toEqual([
      { observationId: "observation-1", outcome: "bound", reasonCode: null },
    ]);
    expect(fake.calls.settlements[0]).toEqual({
      campaignVersionId: "version-1",
      externalMessageId: "provider-message-1",
      observationId: "observation-1",
      sequenceStepExecutionId: "execution-1",
    });
  });

  it("refuses rather than binding when two messages match inside the tolerance", async () => {
    const { fake, run } = settle({
      history: [
        historyRecord,
        {
          ...historyRecord,
          externalMessageId: "provider-message-2",
          occurredAt: new Date(occurredAt.getTime() + 30_000),
        },
      ],
    });
    const result = await run();
    expect(result.settlements[0]).toMatchObject({
      outcome: "refused",
      reasonCode: "evidence_ambiguous",
    });
    expect(fake.calls.settlements).toEqual([]);
  });

  it("refuses when the recipient disagrees", async () => {
    const { run } = settle({
      history: [{ ...historyRecord, recipientAddress: "other@example.com" }],
    });
    expect((await run()).settlements[0]).toMatchObject({
      outcome: "refused",
      reasonCode: "evidence_not_found",
    });
  });

  it("refuses to bind an id onto a send whose execution is still unresolved", async () => {
    const { fake, run } = settle({
      provisional: [
        {
          ...provisionalSend,
          campaignVersionId: null,
          sequenceStepExecutionId: null,
        },
      ],
    });
    expect((await run()).settlements[0]).toMatchObject({
      outcome: "refused",
      reasonCode: "execution_attribution_unresolved",
    });
    expect(fake.calls.settlements).toEqual([]);
  });

  it("keeps one refusal from stopping the rest of the page", async () => {
    const { fake, run } = settle({
      provisional: [
        {
          ...provisionalSend,
          observationId: "observation-refused",
          recipientAddress: "nobody@example.com",
        },
        provisionalSend,
      ],
    });
    const result = await run();
    expect(result.settlements.map((entry) => entry.outcome)).toEqual([
      "refused",
      "bound",
    ]);
    expect(fake.calls.settlements).toHaveLength(1);
  });

  it("advances the cursor by creation time, not by occurrence", async () => {
    const result = await settle({
      history: [
        {
          ...historyRecord,
          createdAt: new Date("2026-09-16T09:00:00Z"),
          occurredAt: new Date("2026-09-30T09:00:00Z"),
        },
        {
          ...historyRecord,
          createdAt: new Date("2026-09-18T09:00:00Z"),
          externalMessageId: "provider-message-2",
          occurredAt: new Date("2026-09-01T09:00:00Z"),
        },
      ],
    }).run();
    expect(result.nextCreatedAfter).toEqual(new Date("2026-09-18T09:00:00Z"));
  });

  it("reads every outbound message rather than only the ones with a gap", async () => {
    // A lead's lastStep detects that a gap exists; it cannot reconstruct
    // several missed messages. The page request carries no gap filter.
    const listOutbound = vi.fn(async () => [historyRecord]);
    await settleOutboundAttribution(
      {
        history: { listOutbound },
        provisional: { listProvisional: async () => [provisionalSend] },
        store: store().port,
      },
      {
        createdAfter: null,
        pageSize: 50,
        providerConnectionId: "connection-1",
      },
    );
    expect(listOutbound).toHaveBeenCalledWith({
      createdAfter: null,
      limit: 50,
      providerConnectionId: "connection-1",
    });
  });

  it("reports a settle conflict without claiming it bound", async () => {
    const { run } = settle({ store: store({ settleOutcome: "conflict" }) });
    expect((await run()).settlements[0]).toMatchObject({
      outcome: "conflict",
      reasonCode: "conflict",
    });
  });

  it("has an occurrence tolerance far narrower than the provider's send pacing", async () => {
    // Observed minimum gap between two sends from one campaign is nine minutes.
    expect(outboundOccurrenceToleranceMs).toBeLessThan(9 * 60_000);
  });
});
