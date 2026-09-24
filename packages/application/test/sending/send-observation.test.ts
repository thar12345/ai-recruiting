import type {
  OutboundEvidenceRecord,
  SendEnrollmentSnapshot,
  SendExecutionCandidate,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  createSendConfirmationHandler,
  createSequenceCompletionHandler,
  maxAttributionCandidatesPerObservation,
  maxProvisionalCandidatesPerEvidence,
  outboundOccurrenceToleranceMs,
  settleOutboundAttribution,
  type MatchedSendingFactContext,
  type OutboundEvidenceAcknowledgementPort,
  type ProvisionalEvidenceLookup,
  type ProvisionalSendObservation,
  type ProvisionalSendPort,
  type SendConfirmationOutcome,
  type SendingFactStore,
  type SendingObservationEnvelope,
  type SequenceCompletionOutcome,
  type SequenceCompletionSnapshot,
} from "../../src/index.ts";

const now = new Date("2026-09-15T04:00:00Z");
const occurredAt = new Date("2026-09-15T03:30:00Z");
const createdFrom = new Date("2026-09-01T00:00:00Z");
const createdThrough = new Date("2026-09-30T00:00:00Z");
const correlationId = "11111111-1111-4111-8111-111111111111";
const policyDay = "2026-09-14";

const envelope = (
  overrides: Partial<SendingObservationEnvelope> = {},
): SendingObservationEnvelope => ({
  eventType: "email_sent",
  leadEmail: "lead@example.com",
  mailboxAddress: null,
  occurredAt,
  providerCampaignId: "campaign-1",
  providerEmailId: null,
  provenaEnrollmentId: null,
  replyHtml: null,
  replySenderEmail: null,
  replySubject: null,
  replyText: null,
  stepOrdinal: 1,
  workspaceId: null,
  ...overrides,
});

const context = (
  overrides: Partial<MatchedSendingFactContext> = {},
): MatchedSendingFactContext => ({
  correlationId,
  envelope: envelope(),
  match: {
    campaignMembershipId: "membership-1",
    channel: "email",
    companyId: "company-1",
    leadEmail: "lead@example.com",
    mailboxAddress: "ada@warp-talent.com",
    personId: "person-1",
    providerCampaignId: "campaign-1",
    providerCampaignInternalId: "provider-campaign-1",
    providerConnectionId: "connection-1",
    providerLeadId: null,
    sendingInboxId: "mailbox-1",
    sequenceEnrollmentId: "enrollment-1",
  },
  observationId: "observation-1",
  observationState: "pending",
  processedAt: now,
  ...overrides,
});

const enrollment = (
  overrides: Partial<SendEnrollmentSnapshot> = {},
): SendEnrollmentSnapshot => ({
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
  marked: Parameters<SendingFactStore["markObservationApplied"]>[];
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
    settleErrorObservationId?: string;
    settleOutcome?: Awaited<
      ReturnType<SendingFactStore["settleAttribution"]>
    >["outcome"];
  }> = {},
): Readonly<{ calls: StoreCalls; port: SendingFactStore }> {
  const calls: StoreCalls = {
    completions: [],
    marked: [],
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
              allStepsSent: true,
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
      markObservationApplied: async (...request) => {
        calls.marked.push(request);
        return "applied";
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
        if (request.observationId === options.settleErrorObservationId) {
          throw new Error("private store detail");
        }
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
      externalMessageId: null,
      sentBodyText: null,
    });
  });

  it("sends no step, because no execution is resolved from a webhook", async () => {
    // The provider does supply `step`, and it is deliberately not forwarded: it
    // is a current-position field, and resolving an execution on it is the
    // collapse this slice must prevent. A port field for it would be a value
    // the command cannot receive.
    const fake = store();
    await createSendConfirmationHandler({ store: fake.port }).applyMatched(
      context({ envelope: envelope({ stepOrdinal: 2 }) }),
    );
    expect(Object.keys(fake.calls.sends[0] ?? {})).not.toContain(
      "providerStep",
    );
  });

  it("attributes a send that does carry a message id", async () => {
    // The positive half: proves the null above comes from the absent id rather
    // than from the handler never attributing at all.
    const fake = store();
    await createSendConfirmationHandler({ store: fake.port }).applyMatched(
      context({
        envelope: envelope({ providerEmailId: "provider-message-1" }),
      }),
    );
    expect(fake.calls.sends[0]).toMatchObject({
      externalMessageId: "provider-message-1",
    });
  });

  it.each(["replied", "stopped", "bounced", "completed_no_response"] as const)(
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

  it("freezes the first send only once", async () => {
    const first = store();
    await createSendConfirmationHandler({ store: first.port }).applyMatched(
      context(),
    );
    expect(first.calls.sends[0]).toMatchObject({
      freezeFirstSentAt: occurredAt,
    });

    const second = store({
      enrollment: enrollment({ firstSentAt: new Date("2026-09-01T00:00:00Z") }),
    });
    await createSendConfirmationHandler({ store: second.port }).applyMatched(
      context(),
    );
    expect(second.calls.sends[0]).toMatchObject({ freezeFirstSentAt: null });
  });

  it("sends no separate contacted freeze, because the column does not exist", async () => {
    const fake = store();
    await createSendConfirmationHandler({ store: fake.port }).applyMatched(
      context(),
    );
    expect(Object.keys(fake.calls.sends[0] ?? {})).not.toContain(
      "freezeContactedAt",
    );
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

  it("retries a stable-ID send while its Triage reply receipt is unresolved", async () => {
    const fake = store({ sendOutcome: "triage_reply_pending" });
    expect(
      await createSendConfirmationHandler({ store: fake.port }).applyMatched(
        context(),
      ),
    ).toEqual({
      errorCode: "sending_triage_reply_pending",
      outcome: "rejected",
      permanent: false,
    });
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
        allStepsSent: false,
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

  it("finalizes completion as an irreversible no-op when the member replied", async () => {
    const fake = store({
      completionSnapshot: {
        enrollmentStatus: "active",
        allStepsSent: true,
        hasRecordedReply: true,
      },
    });
    const result = await createSequenceCompletionHandler({
      store: fake.port,
    }).applyMatched(context());
    expect(result).toEqual({ outcome: "applied" });
    expect(fake.calls.completions).toEqual([]);
    expect(fake.calls.marked).toEqual([["observation-1", now]]);
  });

  it("finalizes completion as an irreversible no-op for a stopped member", async () => {
    const fake = store({
      completionSnapshot: {
        enrollmentStatus: "stopped",
        allStepsSent: true,
        hasRecordedReply: false,
      },
    });
    expect(
      await createSequenceCompletionHandler({ store: fake.port }).applyMatched(
        context(),
      ),
    ).toEqual({ outcome: "applied" });
    expect(fake.calls.marked).toEqual([["observation-1", now]]);
  });

  it("keeps a paused member pending because Resume can make it active", async () => {
    const fake = store({
      completionSnapshot: {
        enrollmentStatus: "paused",
        allStepsSent: true,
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
    expect(fake.calls.marked).toEqual([]);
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
  const historyRecord: OutboundEvidenceRecord = {
    bodyText: "Hello Ada",
    createdAt: new Date("2026-09-16T09:00:00Z"),
    externalMessageId: "provider-message-1",
    mailboxAddress: "ada@warp-talent.com",
    occurredAt,
    providerCampaignId: "campaign-1",
    providerResourceId: "provider-resource-1",
    providerStep: "0_0_0",
    recipientAddress: "lead@example.com",
    subject: "A role",
  };

  const provisionalSend: ProvisionalSendObservation = {
    attributionCandidates: [
      {
        bodyText: "Hello Ada",
        campaignVersionId: "version-1",
        messageId: "message-1",
        providerStep: "0_0_0",
        sequenceStepExecutionId: "execution-1",
        subject: "A role",
      },
    ],
    boundExternalMessageId: null,
    mailboxAddress: "ada@warp-talent.com",
    observationId: "observation-1",
    occurredAt,
    providerCampaignId: "campaign-1",
    recipientAddress: "lead@example.com",
  };

  const settle = (
    options: Readonly<{
      acknowledge?: OutboundEvidenceAcknowledgementPort["acknowledgeEvidence"];
      history?: readonly (typeof historyRecord)[];
      provisional?: readonly (typeof provisionalSend)[];
      lookups?: readonly ProvisionalEvidenceLookup[];
      relevant?: ProvisionalSendPort["listRelevant"];
      store?: ReturnType<typeof store>;
    }> = {},
  ) => {
    const fake = options.store ?? store();
    const acknowledgementCalls: Parameters<
      OutboundEvidenceAcknowledgementPort["acknowledgeEvidence"]
    >[0][] = [];
    return {
      acknowledgementCalls,
      fake,
      run: () =>
        settleOutboundAttribution(
          {
            evidence: {
              acknowledgeEvidence: async (request) => {
                acknowledgementCalls.push(request);
                return (
                  (await options.acknowledge?.(request)) ??
                  (request.disposition === "attributed"
                    ? { outcome: "acknowledged" as const }
                    : { outcome: "failed" as const })
                );
              },
            },
            history: {
              listOutbound: async () => ({
                items: options.history ?? [historyRecord],
                nextCursor: "next-page",
                pagination: "more" as const,
              }),
            },
            provisional: {
              listRelevant: async (request) =>
                (await options.relevant?.(request)) ??
                options.lookups ??
                request.evidence.map((evidence) => {
                  const observation = (
                    options.provisional ?? [provisionalSend]
                  ).find(
                    (candidate) =>
                      candidate.providerCampaignId ===
                        evidence.providerCampaignId &&
                      candidate.mailboxAddress === evidence.mailboxAddress &&
                      candidate.recipientAddress ===
                        evidence.recipientAddress &&
                      Math.abs(
                        candidate.occurredAt.getTime() -
                          evidence.occurredAt.getTime(),
                      ) <= request.occurrenceToleranceMs,
                  );
                  return observation === undefined
                    ? {
                        providerResourceId: evidence.providerResourceId,
                        state: "unobserved" as const,
                      }
                    : {
                        observation,
                        providerResourceId: evidence.providerResourceId,
                        state: "candidate" as const,
                      };
                }),
            },
            store: fake.port,
          },
          {
            createdFrom,
            createdThrough,
            cursor: null,
            pageSize: 50,
            previousCursors: [],
            providerConnectionId: "connection-1",
            settledAt: now,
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
    expect(result.pageReadyToCommit).toBe(true);
    expect(result.unobservedEvidence).toEqual([]);
    expect(fake.calls.settlements[0]).toEqual({
      campaignVersionId: "version-1",
      externalMessageId: "provider-message-1",
      messageId: "message-1",
      now,
      observationId: "observation-1",
      providerStep: "0_0_0",
      sentBodyText: "Hello Ada",
      sequenceStepExecutionId: "execution-1",
      subject: "A role",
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
          providerResourceId: "provider-resource-2",
        },
      ],
    });
    const result = await run();
    expect(result.settlements).toEqual([]);
    expect(result.acknowledgements).toHaveLength(2);
    expect(
      result.acknowledgements.every(
        (entry) => entry.reasonCode === "provisional_lookup_ambiguous",
      ),
    ).toBe(true);
    expect(result.pageReadyToCommit).toBe(false);
    expect(result.unobservedEvidence).toHaveLength(2);
    expect(fake.calls.settlements).toEqual([]);
  });

  it("refuses when the recipient disagrees", async () => {
    const { run } = settle({
      history: [{ ...historyRecord, recipientAddress: "other@example.com" }],
    });
    const result = await run();
    expect(result.settlements).toEqual([]);
    expect(result.acknowledgements[0]?.reasonCode).toBe(
      "send_callback_unobserved",
    );
    expect(result.pageReadyToCommit).toBe(false);
    expect(result.unobservedEvidence).toEqual([
      { ...historyRecord, recipientAddress: "other@example.com" },
    ]);
  });

  it("does not treat a nullable provider campaign as positive attribution evidence", async () => {
    const { fake, run } = settle({
      history: [{ ...historyRecord, providerCampaignId: null }],
    });
    const result = await run();
    expect(result.settlements).toEqual([]);
    expect(result.acknowledgements[0]?.reasonCode).toBe(
      "send_callback_unobserved",
    );
    expect(result.unobservedEvidence).toHaveLength(1);
    expect(result.pageReadyToCommit).toBe(false);
    expect(fake.calls.settlements).toEqual([]);
  });

  it("does not consume page evidence from an externally bound but unsettled observation", async () => {
    const { run } = settle({
      provisional: [
        {
          ...provisionalSend,
          boundExternalMessageId: historyRecord.externalMessageId,
        },
      ],
    });
    const result = await run();
    expect(result.settlements[0]).toEqual({
      observationId: "observation-1",
      outcome: "refused",
      reasonCode: "observation_already_bound",
    });
    expect(result.pageReadyToCommit).toBe(false);
    expect(result.unobservedEvidence).toEqual([historyRecord]);
  });

  it("refuses when outbound content matches no immutable execution", async () => {
    const { fake, run } = settle({
      provisional: [
        {
          ...provisionalSend,
          attributionCandidates: [],
        },
      ],
    });
    const result = await run();
    expect(result.settlements[0]).toMatchObject({
      outcome: "refused",
      reasonCode: "execution_evidence_not_found",
    });
    expect(result.pageReadyToCommit).toBe(false);
    expect(result.unobservedEvidence).toEqual([historyRecord]);
    expect(fake.calls.settlements).toEqual([]);
  });

  it.each([{ bodyText: null }, { providerStep: null }])(
    "keeps incomplete provider evidence unresolved: %j",
    async (evidence) => {
      const { fake, run } = settle({
        history: [{ ...historyRecord, ...evidence }],
      });
      const result = await run();
      expect(result.settlements[0]).toMatchObject({
        outcome: "refused",
        reasonCode: "execution_evidence_not_found",
      });
      expect(result.pageReadyToCommit).toBe(false);
      expect(result.unobservedEvidence).toEqual([
        { ...historyRecord, ...evidence },
      ]);
      expect(fake.calls.settlements).toEqual([]);
    },
  );

  it("retains evidence that matches more than one immutable execution", async () => {
    const { run } = settle({
      provisional: [
        {
          ...provisionalSend,
          attributionCandidates: [
            ...provisionalSend.attributionCandidates,
            {
              ...provisionalSend.attributionCandidates[0]!,
              messageId: "message-2",
              sequenceStepExecutionId: "execution-2",
            },
          ],
        },
      ],
    });
    const result = await run();
    expect(result.settlements[0]).toMatchObject({
      outcome: "refused",
      reasonCode: "execution_evidence_ambiguous",
    });
    expect(result.pageReadyToCommit).toBe(false);
    expect(result.unobservedEvidence).toEqual([historyRecord]);
  });

  it("keeps one refusal from stopping the rest of the page", async () => {
    const secondEvidence = {
      ...historyRecord,
      externalMessageId: "provider-message-2",
      occurredAt: new Date(occurredAt.getTime() - 120_000),
      providerResourceId: "provider-resource-2",
      recipientAddress: "second@example.com",
    };
    const { acknowledgementCalls, fake, run } = settle({
      history: [historyRecord, secondEvidence],
      lookups: [
        {
          observation: {
            ...provisionalSend,
            attributionCandidates: [],
            observationId: "observation-refused",
          },
          providerResourceId: historyRecord.providerResourceId,
          state: "candidate",
        },
        {
          observation: {
            ...provisionalSend,
            observationId: "observation-2",
            occurredAt: secondEvidence.occurredAt,
            recipientAddress: "second@example.com",
          },
          providerResourceId: secondEvidence.providerResourceId,
          state: "candidate",
        },
      ],
    });
    const result = await run();
    expect(result.settlements.map((entry) => entry.outcome)).toEqual([
      "refused",
      "bound",
    ]);
    expect(result.pageReadyToCommit).toBe(false);
    expect(fake.calls.settlements).toHaveLength(1);
    expect(acknowledgementCalls).toHaveLength(2);
  });

  it("isolates one settlement store failure and blocks page commit", async () => {
    const secondOccurredAt = new Date(occurredAt.getTime() + 120_000);
    const secondEvidence = {
      ...historyRecord,
      externalMessageId: "provider-message-2",
      occurredAt: secondOccurredAt,
      providerResourceId: "provider-resource-2",
      recipientAddress: "second@example.com",
    };
    const secondObservation = {
      ...provisionalSend,
      observationId: "observation-2",
      occurredAt: secondOccurredAt,
      recipientAddress: "second@example.com",
    };
    const failingStore = store({
      settleErrorObservationId: "observation-1",
    });
    const { fake, run } = settle({
      history: [historyRecord, secondEvidence],
      provisional: [provisionalSend, secondObservation],
      store: failingStore,
    });

    const result = await run();

    expect(result.settlements).toEqual([
      {
        observationId: "observation-1",
        outcome: "failed",
        reasonCode: "settlement_store_unavailable",
      },
      { observationId: "observation-2", outcome: "bound", reasonCode: null },
    ]);
    expect(result.pageReadyToCommit).toBe(false);
    expect(result.unobservedEvidence).toEqual([historyRecord]);
    expect(fake.calls.settlements).toHaveLength(2);
  });

  it("surfaces multiple fully lost callbacks without advancing the page", async () => {
    const lost = {
      ...historyRecord,
      externalMessageId: "provider-message-lost-2",
      occurredAt: new Date(occurredAt.getTime() + 120_000),
      providerResourceId: "provider-resource-lost-2",
    };
    const result = await settle({
      history: [historyRecord, lost],
      provisional: [],
    }).run();

    expect(result.unobservedEvidence).toEqual([historyRecord, lost]);
    expect(result.pageReadyToCommit).toBe(false);
    expect(result.settlements).toEqual([]);
  });

  it("preserves an opaque cursor when rows share a creation timestamp", async () => {
    const result = await settle({
      history: [
        {
          ...historyRecord,
          createdAt: new Date("2026-09-16T09:00:00Z"),
          occurredAt: new Date("2026-09-30T09:00:00Z"),
        },
        {
          ...historyRecord,
          createdAt: new Date("2026-09-16T09:00:00Z"),
          externalMessageId: "provider-message-2",
          occurredAt: new Date("2026-09-01T09:00:00Z"),
          providerResourceId: "provider-resource-2",
        },
      ],
    }).run();
    expect(result.nextCursor).toBe("next-page");
    expect(result.pagination).toBe("more");
  });

  it("reads every outbound message rather than only the ones with a gap", async () => {
    // A lead's lastStep detects that a gap exists; it cannot reconstruct
    // several missed messages. The page request carries no gap filter.
    const listOutbound = vi.fn(async () => ({
      items: [historyRecord],
      nextCursor: null,
      pagination: "exhausted" as const,
    }));
    await settleOutboundAttribution(
      {
        evidence: {
          acknowledgeEvidence: async () => ({ outcome: "acknowledged" }),
        },
        history: { listOutbound },
        provisional: {
          listRelevant: async () => [
            {
              observation: provisionalSend,
              providerResourceId: historyRecord.providerResourceId,
              state: "candidate",
            },
          ],
        },
        store: store().port,
      },
      {
        createdFrom,
        createdThrough,
        cursor: "opaque-page-token",
        pageSize: 50,
        previousCursors: ["older-token"],
        providerConnectionId: "connection-1",
        settledAt: now,
      },
    );
    expect(listOutbound).toHaveBeenCalledWith({
      createdFrom,
      createdThrough,
      cursor: "opaque-page-token",
      limit: 50,
      previousCursors: ["older-token"],
      providerConnectionId: "connection-1",
    });
  });

  it("reports a settle conflict without claiming it bound", async () => {
    const { run } = settle({ store: store({ settleOutcome: "conflict" }) });
    const result = await run();
    expect(result.settlements[0]).toMatchObject({
      outcome: "conflict",
      reasonCode: "conflict",
    });
    expect(result.pageReadyToCommit).toBe(false);
    expect(result.unobservedEvidence).toEqual([historyRecord]);
  });

  it.each(["not_attributed", "not_found"] as const)(
    "retains exact evidence when settlement returns %s",
    async (settleOutcome) => {
      const { run } = settle({ store: store({ settleOutcome }) });
      const result = await run();
      expect(result.settlements[0]).toEqual({
        observationId: "observation-1",
        outcome: settleOutcome,
        reasonCode: settleOutcome,
      });
      expect(result.pageReadyToCommit).toBe(false);
      expect(result.unobservedEvidence).toEqual([historyRecord]);
    },
  );

  it("treats an already-settled attribution as durably consumed", async () => {
    const { run } = settle({
      store: store({ settleOutcome: "already_settled" }),
    });
    const result = await run();
    expect(result.settlements[0]).toMatchObject({
      outcome: "already_settled",
    });
    expect(result.pageReadyToCommit).toBe(true);
    expect(result.unobservedEvidence).toEqual([]);
  });

  it("queries exact page identities without truncating behind pageSize", async () => {
    const listRelevant = vi.fn(async () => [
      {
        observation: provisionalSend,
        providerResourceId: historyRecord.providerResourceId,
        state: "candidate" as const,
      },
    ]);
    const result = await settle({ relevant: listRelevant }).run();
    expect(listRelevant).toHaveBeenCalledWith({
      evidence: [historyRecord],
      maxAttributionCandidatesPerObservation,
      maxCandidatesPerEvidence: maxProvisionalCandidatesPerEvidence,
      occurrenceToleranceMs: outboundOccurrenceToleranceMs,
      providerConnectionId: "connection-1",
    });
    expect(result.observationsExamined).toBe(1);
    expect(result.pageReadyToCommit).toBe(true);
  });

  it("has an occurrence tolerance far narrower than the provider's send pacing", async () => {
    // Observed minimum gap between two sends from one campaign is nine minutes.
    expect(outboundOccurrenceToleranceMs).toBeLessThan(9 * 60_000);
  });
});
