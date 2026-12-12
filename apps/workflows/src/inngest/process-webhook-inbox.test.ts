// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  ContactInvalidationResult,
  OperatorAlert,
  SendingFactHandler,
  SendingFactStore,
  TelemetryRecord,
} from "@provena/application";
import type {
  ClaimedSendingWebhook,
  SendingWebhookStore,
} from "@provena/database";
import { testUuid } from "@provena/testkit";

import {
  createProcessWebhookInbox,
  processWebhookInboxConcurrency,
  processWebhookInboxRetries,
  type ProcessWebhookInboxDatabase,
} from "./process-webhook-inbox";

const connectionId = testUuid(0x5101);
const campaignId = testUuid(0x5102);
const enrollmentId = testUuid(0x5103);
const inboxId = testUuid(0x5104);
const correlationId = testUuid(0x5105);
const claimToken = testUuid(0x5106);
const outboxEventId = testUuid(0x5107);
const observationId = testUuid(0x5114);
const deliveryEventId = testUuid(0x5115);
const contactMethodId = testUuid(0x5116);
const membershipId = testUuid(0x5110);
const applicationId = testUuid(0x5117);
const occurredAt = "2026-09-09T08:00:00Z";
const now = new Date("2026-09-09T08:00:01Z");

function payload(eventType = "email_sent") {
  return {
    campaign_id: campaignId,
    email_account: "sender@example.com",
    event_type: eventType,
    lead_email: "candidate@example.com",
    provena_enrollment_id: enrollmentId,
    step: 1,
    timestamp: occurredAt,
    workspace: "workspace-1",
  };
}

function claimed(overrides: Partial<ClaimedSendingWebhook> = {}) {
  return Object.freeze({
    attemptCount: 1,
    claimToken,
    correlationId,
    eventType: "email_sent",
    id: inboxId,
    payload: payload(),
    provider: "instantly",
    providerConnectionId: connectionId,
    providerWorkspaceId: "workspace-1",
    receivedAt: now,
    ...overrides,
  }) satisfies ClaimedSendingWebhook;
}

class FakeDatabase implements ProcessWebhookInboxDatabase {
  readonly accepted: Parameters<
    SendingWebhookStore["acceptInstantlyWebhook"]
  >[0][] = [];
  readonly alerts: OperatorAlert[] = [];
  readonly finalized: Parameters<
    SendingWebhookStore["finalizeSendingWebhook"]
  >[0][] = [];
  readonly failures: Parameters<
    SendingWebhookStore["recordSendingWebhookFailure"]
  >[0][] = [];
  readonly observations: Parameters<
    SendingWebhookStore["recordSendingObservation"]
  >[0][] = [];
  readonly replies: Parameters<
    ProcessWebhookInboxDatabase["recordReply"]
  >[0][] = [];
  readonly unattributed: Array<{
    correlationId: string;
    observationId: string;
  }> = [];
  readonly contentAttachments: Parameters<
    ProcessWebhookInboxDatabase["recordReplyContent"]
  >[0][] = [];
  observationRecord: {
    applicationState: "applied" | "pending";
    outcome: "duplicate" | "recorded";
  } = { applicationState: "pending", outcome: "recorded" };
  readonly bounceEvidence: Parameters<
    SendingWebhookStore["recordHardBounceEvidence"]
  >[0][] = [];
  readonly invalidations: Parameters<
    ProcessWebhookInboxDatabase["invalidateContactMethodForBounce"]
  >[0][] = [];
  readonly markers: Parameters<
    SendingWebhookStore["markSendingObservationApplied"]
  >[0][] = [];
  readonly markedObservationIds: string[] = [];
  recordStopEcho = vi.fn<SendingWebhookStore["recordStopEcho"]>(
    async () => "stale_control",
  );
  readonly sends: Parameters<SendingFactStore["recordSendConfirmed"]>[0][] = [];
  readonly completions: Parameters<
    SendingFactStore["recordSequenceCompleted"]
  >[0][] = [];
  deliveries: readonly ClaimedSendingWebhook[] = [claimed()];
  allStepsSent = true;
  completionHasReply = false;
  completionStatus: NonNullable<
    Awaited<ReturnType<SendingFactStore["loadCompletionSnapshot"]>>
  >["enrollmentStatus"] = "active";
  throwOnObservation = false;
  ignoreObservation = false;
  hardBounceAnswer: unknown = {
    campaignMembershipId: membershipId,
    contactMethodId,
    deliveryEventId,
    observedAt: "2026-09-09T08:00:00.000Z",
    outcome: "recorded",
    sequenceEnrollmentId: enrollmentId,
  };
  invalidationAnswer: ContactInvalidationResult = {
    appliedAt: "2026-09-09T08:00:01.000Z",
    applicationId,
    blockedOtherEligibleCount: 0,
    campaignMembershipId: membershipId,
    contactMethodId,
    deliveryEventId,
    invalidatedAt: "2026-09-09T08:00:00.000Z",
    observedAt: "2026-09-09T08:00:00.000Z",
    outcome: "invalidated",
    replayed: false,
    untouchedEnrolledCount: 0,
  };
  replyAnswer: Awaited<ReturnType<ProcessWebhookInboxDatabase["recordReply"]>> =
    {
      handoffState: "pending",
      messageId: testUuid(0x5116),
      outboxEventId: testUuid(0x5117),
      outcome: "recorded",
      stop: { heldWithoutControlCount: 0, queuedControlCount: 1 },
    };
  unattributedAnswer: Awaited<
    ReturnType<ProcessWebhookInboxDatabase["recordUnattributedInbound"]>
  > = "recorded";
  resolution: Awaited<
    ReturnType<SendingWebhookStore["findSendingEnrollment"]>
  > = {
    match: {
      campaignMembershipId: membershipId,
      channel: "email",
      companyId: testUuid(0x5111),
      leadEmail: "candidate@example.com",
      mailboxAddress: "sender@example.com",
      personId: testUuid(0x5112),
      providerCampaignId: campaignId,
      providerCampaignInternalId: testUuid(0x5118),
      providerConnectionId: connectionId,
      providerLeadId: "lead-1",
      sendingInboxId: testUuid(0x5113),
      sequenceEnrollmentId: enrollmentId,
    },
    state: "matched",
  };

  acceptInstantlyWebhook = async (
    request: Parameters<SendingWebhookStore["acceptInstantlyWebhook"]>[0],
  ) => {
    this.accepted.push(request);
    return {
      outcome: "accepted" as const,
      outboxEventId,
      webhookInboxId: inboxId,
    };
  };
  claimSendingWebhooks = async () => this.deliveries;
  finalizeSendingWebhook = async (
    request: Parameters<SendingWebhookStore["finalizeSendingWebhook"]>[0],
  ) => {
    this.finalized.push(request);
    return "finalized" as const;
  };
  findSendingEnrollment = async () => this.resolution;
  hasInstantlyWebhookConnection = async () => true;
  recordSendingObservation = async (
    request: Parameters<SendingWebhookStore["recordSendingObservation"]>[0],
  ) => {
    if (this.throwOnObservation) throw new Error("private database detail");
    if (this.ignoreObservation) return { outcome: "ignored" as const };
    this.observations.push(request);
    return {
      ...this.observationRecord,
      kind: request.kind,
      observationId,
      sequenceEnrollmentId: request.sequenceEnrollmentId,
    };
  };
  recordHardBounceEvidence = async (
    request: Parameters<SendingWebhookStore["recordHardBounceEvidence"]>[0],
  ) => {
    this.bounceEvidence.push(request);
    return this.hardBounceAnswer;
  };
  invalidateContactMethodForBounce = async (
    request: Parameters<
      ProcessWebhookInboxDatabase["invalidateContactMethodForBounce"]
    >[0],
  ) => {
    this.invalidations.push(request);
    return this.invalidationAnswer;
  };
  markSendingObservationApplied = async (
    request: Parameters<
      SendingWebhookStore["markSendingObservationApplied"]
    >[0],
  ) => {
    this.markers.push(request);
    return { outcome: "applied" };
  };
  recordSendingWebhookFailure = async (
    request: Parameters<SendingWebhookStore["recordSendingWebhookFailure"]>[0],
  ) => {
    this.failures.push(request);
    return "recorded" as const;
  };
  loadSendSnapshot = async () => ({
    candidates: [],
    enrollment: {
      firstSentAt: null,
      mailboxAddress: "sender@example.com",
      status: "active" as const,
      timeZone: "UTC",
    },
  });
  loadCompletionSnapshot = async () => ({
    allStepsSent: this.allStepsSent,
    enrollmentStatus: this.completionStatus,
    hasRecordedReply: this.completionHasReply,
  });
  markObservationApplied = async (observationId: string, _appliedAt: Date) => {
    void _appliedAt;
    this.markedObservationIds.push(observationId);
    return "applied" as const;
  };
  recordSendConfirmed = async (
    request: Parameters<SendingFactStore["recordSendConfirmed"]>[0],
  ) => {
    this.sends.push(request);
    return { outcome: "recorded" as const, sendingDay: "2026-09-09" };
  };
  recordSequenceCompleted = async (
    request: Parameters<SendingFactStore["recordSequenceCompleted"]>[0],
  ) => {
    this.completions.push(request);
    return { outcome: "completed" as const };
  };
  settleAttribution = async () => ({ outcome: "settled" as const });
  raise = async (alert: OperatorAlert) => {
    this.alerts.push(alert);
  };
  acknowledge = async () => "accepted" as const;
  bindConversationThread = async () => "bound" as const;
  claimDue = async () => [];
  ensureConversation = async () => ({
    conversationId: testUuid(0x5115),
    outcome: "created" as const,
  });
  recordReply = async (
    request: Parameters<ProcessWebhookInboxDatabase["recordReply"]>[0],
  ) => {
    this.replies.push(request);
    return this.replyAnswer;
  };
  recordReplyContent = async (
    request: Parameters<ProcessWebhookInboxDatabase["recordReplyContent"]>[0],
  ) => {
    this.contentAttachments.push(request);
    return "attached" as const;
  };
  recordUnattributedInbound = async (request: {
    correlationId: string;
    observationId: string;
  }) => {
    this.unattributed.push(request);
    return this.unattributedAnswer;
  };
  settle = async () => undefined;
}

function event(data: unknown = {}) {
  return {
    data,
    name: "provena/webhook.process.requested.v1",
  };
}

function envelope() {
  return {
    candidacyId: null,
    causationId: null,
    companyId: null,
    correlationId,
    outboxEventId,
    providerConnectionId: connectionId,
    recordId: inboxId,
    roleId: null,
    schemaVersion: 1,
  };
}

describe("process webhook inbox", () => {
  let database: FakeDatabase;
  let fn: ReturnType<typeof createProcessWebhookInbox>;
  let telemetry: TelemetryRecord[];

  beforeEach(() => {
    database = new FakeDatabase();
    telemetry = [];
    fn = createProcessWebhookInbox(
      new Inngest({ id: "process-webhook-test", isDev: true }),
      database,
      { claimToken: () => claimToken, now: () => now },
      { record: (fields) => telemetry.push(fields) },
    );
  });

  async function run(targetEvent = event(envelope())) {
    return new InngestTestEngine({ function: fn }).execute({
      events: [targetEvent],
    });
  }

  it("declares global concurrency four, eight retries and minute recovery", () => {
    expect(fn.opts).toMatchObject({
      concurrency: 4,
      id: "process-webhook-inbox-v1",
      retries: 8,
      triggers: [
        { event: "provena/webhook.process.requested.v1" },
        { cron: "*/1 * * * *" },
      ],
    });
    expect(processWebhookInboxConcurrency).toBe(4);
    expect(processWebhookInboxRetries).toBe(8);
  });

  it("records a known fact as pending and finalizes the transport once", async () => {
    const result = await run();
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      applied: 1,
      claimLost: 0,
      deadLettered: 0,
      informational: 0,
      pendingConsumer: 0,
      retried: 0,
      unknown: 0,
      unmatched: 0,
    });
    expect(database.observations).toHaveLength(1);
    expect(database.sends).toHaveLength(1);
    expect(database.observations[0]).toMatchObject({
      kind: "send",
      observedLeadEmail: "candidate@example.com",
      observedMailboxAddress: "sender@example.com",
      observedProviderCampaignId: campaignId,
      observedProvenaEnrollmentId: enrollmentId,
      sequenceEnrollmentId: enrollmentId,
      stepOrdinal: 1,
      webhookInboxId: inboxId,
    });
    expect(database.finalized).toEqual([
      { claimToken, id: inboxId, now, outcome: "applied" },
    ]);
    expect(database.alerts).toEqual([]);
    expect(telemetry).toEqual([
      {
        attempt: 1,
        event_type: "email_sent",
        outcome: "applied",
        provider: "instantly",
        provider_connection_id: connectionId,
        reason_code: null,
        webhook_inbox_id: inboxId,
      },
    ]);
  });

  it.each(["sender@example.com", null])(
    "applies an exact per-lead completion through the production reducer seam (mailbox %s)",
    async (mailbox) => {
      database.deliveries = [
        claimed({
          eventType: "campaign_completed_for_lead_without_reply",
          payload: {
            ...payload("campaign_completed_for_lead_without_reply"),
            email_account: mailbox,
          },
        }),
      ];

      const result = await run();

      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({ applied: 1, pendingConsumer: 0 });
      expect(database.completions).toEqual([
        {
          correlationId,
          observationId: testUuid(0x5114),
          occurredAt: new Date(occurredAt),
          sequenceEnrollmentId: enrollmentId,
        },
      ]);
      expect(database.finalized).toEqual([
        { claimToken, id: inboxId, now, outcome: "applied" },
      ]);
    },
  );

  it.each(["sender@example.com", null])(
    "keeps an early completion claimable until exact send evidence arrives (mailbox %s)",
    async (mailbox) => {
      database.allStepsSent = false;
      database.deliveries = [
        claimed({
          eventType: "campaign_completed_for_lead_without_reply",
          payload: {
            ...payload("campaign_completed_for_lead_without_reply"),
            email_account: mailbox,
          },
        }),
      ];

      const result = await run();

      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({ applied: 0, pendingConsumer: 1 });
      expect(database.completions).toEqual([]);
      expect(database.finalized).toEqual([]);
      expect(database.failures).toEqual([]);
      expect(telemetry[0]).toMatchObject({
        outcome: "accepted_without_state_change",
        reason_code: "sending_completion_final_step_evidence_unsupported",
      });
    },
  );

  it("tells an operator once a completion has waited a day for send evidence", async () => {
    database.allStepsSent = false;
    database.deliveries = [
      claimed({
        attemptCount: 12,
        eventType: "campaign_completed_for_lead_without_reply",
        payload: payload("campaign_completed_for_lead_without_reply"),
        receivedAt: new Date(now.valueOf() - 24 * 60 * 60_000),
      }),
    ];

    const result = await run();

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ applied: 0, pendingConsumer: 1 });
    expect(database.finalized).toEqual([]);
    expect(database.alerts).toEqual([
      {
        dedupeKey: `sending_completion_evidence_stalled:${inboxId}`,
        reasonCode: "sending_completion_evidence_stalled",
        subjectId: inboxId,
        subjectType: "webhook_inbox",
        type: "sending_attention",
      },
    ]);
  });

  it.each([
    ["still within a day of arriving", 12, 24 * 60 * 60_000 - 1],
    ["claimed for the first time after an outage", 1, 3 * 24 * 60 * 60_000],
  ])(
    "does not alert for a completion %s",
    async (_label, attemptCount, ageMs) => {
      database.allStepsSent = false;
      database.deliveries = [
        claimed({
          attemptCount,
          eventType: "campaign_completed_for_lead_without_reply",
          payload: payload("campaign_completed_for_lead_without_reply"),
          receivedAt: new Date(now.valueOf() - ageMs),
        }),
      ];

      const result = await run();

      expect(result.result).toMatchObject({ pendingConsumer: 1 });
      expect(database.alerts).toEqual([]);
    },
  );

  it.each(["sender@example.com", null])(
    "finalizes a replied completion no-op instead of reclaiming it forever (mailbox %s)",
    async (mailbox) => {
      database.completionStatus = "replied";
      database.completionHasReply = true;
      database.deliveries = [
        claimed({
          eventType: "campaign_completed_for_lead_without_reply",
          payload: {
            ...payload("campaign_completed_for_lead_without_reply"),
            email_account: mailbox,
          },
        }),
      ];

      const result = await run();

      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({ applied: 1, pendingConsumer: 0 });
      expect(database.completions).toEqual([]);
      expect(database.markedObservationIds).toEqual([testUuid(0x5114)]);
      expect(database.finalized).toEqual([
        { claimToken, id: inboxId, now, outcome: "applied" },
      ]);
    },
  );

  it("finalizes privacy-rejected legacy mail without message or classification side effects", async () => {
    database.ignoreObservation = true;
    database.deliveries = [
      claimed({
        eventType: "reply_received",
        payload: payload("reply_received"),
      }),
    ];
    const result = await run();
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      informational: 1,
      applied: 0,
      pendingConsumer: 0,
    });
    expect(database.replies).toEqual([]);
    expect(database.unattributed).toEqual([]);
    expect(database.contentAttachments).toEqual([]);
    expect(database.alerts).toEqual([]);
    expect(database.finalized[0]).toMatchObject({ outcome: "informational" });
  });

  it("records a bounce campaign as routing evidence, not a message identifier", async () => {
    database.deliveries = [
      claimed({
        eventType: "email_bounced",
        payload: payload("email_bounced"),
      }),
    ];
    const result = await run();
    expect(result.error).toBeUndefined();
    expect(database.observations[0]).toMatchObject({
      kind: "hard_bounce",
      observedLeadEmail: "candidate@example.com",
      observedMailboxAddress: "sender@example.com",
      observedProviderCampaignId: campaignId,
      observedProvenaEnrollmentId: enrollmentId,
      providerResourceId: campaignId,
      providerResourceType: "campaign",
      sequenceEnrollmentId: enrollmentId,
    });
    expect(database.bounceEvidence).toEqual([{ correlationId, observationId }]);
    expect(database.invalidations).toEqual([
      {
        campaignMembershipId: membershipId,
        contactMethodId,
        correlationId,
        deliveryEventId,
        observedAt: "2026-09-09T08:00:00.000Z",
      },
    ]);
    expect(database.markers).toEqual([
      { now: "2026-09-09T08:00:01.000Z", observationId },
    ]);
  });

  it("reduces a matched reply even when the provider message id is null", async () => {
    database.deliveries = [
      claimed({
        eventType: "reply_received",
        payload: {
          ...payload("reply_received"),
          email: "candidate@example.com",
          reply_subject: "Re: Senior engineer",
          reply_text: "Interested",
        },
      }),
    ];
    const result = await run();
    expect(result.result).toMatchObject({ applied: 1 });
    expect(database.observations[0]).toMatchObject({
      kind: "reply",
      replyContent: {
        addressDiffers: false,
        bodyText: "Interested",
        contentUnavailable: false,
        externalMessageId: null,
        externalThreadId: null,
        replySenderAddress: "candidate@example.com",
        subject: "Re: Senior engineer",
      },
    });
    expect(database.replies).toHaveLength(1);
    expect(database.replies[0]).toMatchObject({
      externalMessageId: null,
      sequenceEnrollmentId: enrollmentId,
    });
    expect(database.finalized[0]).toMatchObject({ outcome: "applied" });
  });

  it("settles a matched mailbox-less stop echo without replaying reply or send effects", async () => {
    database.deliveries = [
      claimed({
        eventType: "lead_not_interested",
        payload: { ...payload("lead_not_interested"), email_account: null },
      }),
    ];
    const result = await run();
    expect(result.result).toMatchObject({
      applied: 1,
      pendingConsumer: 0,
      unmatched: 0,
    });
    expect(database.recordStopEcho).toHaveBeenCalledWith({
      observationId,
      correlationId,
    });
    expect(database.observations[0]).toMatchObject({
      kind: "stop_echo",
      conflictReason: null,
      sequenceEnrollmentId: enrollmentId,
    });
    expect(database.finalized[0]).toMatchObject({ outcome: "applied" });
    expect(database.sends).toHaveLength(0);
    expect(database.replies).toHaveLength(0);
    expect(database.completions).toHaveLength(0);
  });

  it.each(["not_found", "observation_mismatch"] as const)(
    "refuses a stop echo rejected by the protected reducer (%s)",
    async (outcome) => {
      database.recordStopEcho.mockResolvedValueOnce(outcome);
      database.deliveries = [
        claimed({
          eventType: "lead_not_interested",
          payload: { ...payload("lead_not_interested"), email_account: null },
        }),
      ];
      const result = await run();
      expect(result.result).toMatchObject({ deadLettered: 1 });
      expect(database.finalized).toEqual([]);
      expect(database.alerts).toEqual([
        expect.objectContaining({
          reasonCode: "stop_echo_observation_mismatch",
        }),
      ]);
      expect(database.sends).toHaveLength(0);
      expect(database.replies).toHaveLength(0);
      expect(database.completions).toHaveLength(0);
    },
  );

  it("never dispatches a matched reply through the generic handler registry", async () => {
    const applyMatched = vi.fn(async () => ({ outcome: "applied" as const }));
    const handler: SendingFactHandler = {
      applyMatched,
      factKind: "reply",
      unresolvedFactKind: null,
    };
    fn = createProcessWebhookInbox(
      new Inngest({ id: "process-webhook-test", isDev: true }),
      database,
      { claimToken: () => claimToken, now: () => now },
      { record: (fields) => telemetry.push(fields) },
      [handler],
    );
    database.deliveries = [
      claimed({
        eventType: "reply_received",
        payload: {
          ...payload("reply_received"),
          email: "candidate@example.com",
          reply_text: "Interested",
        },
      }),
    ];

    await run();

    expect(applyMatched).not.toHaveBeenCalled();
    expect(database.replies).toHaveLength(1);
  });

  it("keeps a matched reply claim recoverable after an observation mismatch", async () => {
    database.replyAnswer = { outcome: "observation_mismatch" };
    database.unattributedAnswer = "observation_mismatch";
    database.deliveries = [
      claimed({
        eventType: "reply_received",
        payload: {
          ...payload("reply_received"),
          email: "candidate@example.com",
          reply_text: "Interested",
        },
      }),
    ];

    const result = await run();

    expect(result.result).toMatchObject({ pendingConsumer: 1 });
    expect(database.finalized).toEqual([]);
    expect(database.failures).toEqual([]);
    expect(database.unattributed).toHaveLength(1);
    const refusal = expect.objectContaining({
      dedupeKey: `reply_observation_mismatch:${observationId}`,
      reasonCode: "reply_observation_mismatch",
    });
    expect(database.alerts).toEqual([refusal, refusal]);
  });

  it.each(["recorded", "duplicate"] as const)(
    "finalizes a historical ownership conflict after ownerless recovery returns %s",
    async (recoveryOutcome) => {
      database.replyAnswer = { outcome: "observation_mismatch" };
      database.unattributedAnswer = recoveryOutcome;
      database.deliveries = [
        claimed({
          eventType: "reply_received",
          payload: {
            ...payload("reply_received"),
            email: "candidate@example.com",
            reply_text: "Interested",
          },
        }),
      ];

      const result = await run();

      expect(result.result).toMatchObject({ pendingConsumer: 0, unmatched: 1 });
      expect(database.unattributed).toEqual([
        expect.objectContaining({ correlationId, observationId }),
      ]);
      expect(database.finalized).toEqual([
        expect.objectContaining({ id: inboxId, outcome: "unmatched" }),
      ]);
      expect(database.failures).toEqual([]);
    },
  );

  it("attaches the body of an already-applied reply redelivered with one", async () => {
    database.observationRecord = {
      applicationState: "applied",
      outcome: "duplicate",
    };
    database.deliveries = [
      claimed({
        eventType: "reply_received",
        payload: {
          ...payload("reply_received"),
          email: "candidate@example.com",
          email_id: "provider-email-late",
          reply_subject: "Re: Senior engineer",
          reply_text: "Interested after all",
          thread_id: "provider-thread-late",
        },
      }),
    ];

    const result = await run();

    expect(result.result).toMatchObject({ applied: 1 });
    expect(database.contentAttachments).toEqual([
      {
        addressDiffers: false,
        bodyText: "Interested after all",
        correlationId,
        externalMessageId: "provider-email-late",
        externalThreadId: "provider-thread-late",
        mailboxAddress: "sender@example.com",
        observationId,
        occurredAt: expect.any(Date),
        providerConnectionId: connectionId,
        replySenderAddress: "candidate@example.com",
        subject: "Re: Senior engineer",
      },
    ]);
    expect(database.replies).toEqual([]);
    expect(database.finalized[0]).toMatchObject({ outcome: "applied" });
  });

  it("sanitizes HTML-only reply content and preserves thread evidence", async () => {
    database.deliveries = [
      claimed({
        eventType: "reply_received",
        payload: {
          ...payload("reply_received"),
          email: "candidate@example.com",
          reply_html: "<p>Hello &amp; interested</p><script>bad()</script>",
          thread_id: "provider-thread-7",
        },
      }),
    ];
    await run();
    expect(database.replies[0]).toMatchObject({
      bodyText: "Hello & interested",
      contentUnavailable: false,
      externalThreadId: "provider-thread-7",
    });
  });

  it("atomically reduces an unmatched reply to operator-owned evidence", async () => {
    database.resolution = { state: "unmatched" };
    database.deliveries = [
      claimed({
        eventType: "reply_received",
        payload: {
          ...payload("reply_received"),
          email: "candidate@example.com",
          reply_text: "Who is this?",
          thread_id: "provider-thread-unmatched",
        },
      }),
    ];
    const result = await run();
    expect(result.result).toMatchObject({ unmatched: 1 });
    expect(database.observations[0]).toMatchObject({
      kind: "unattributed_inbound",
      replyContent: {
        addressDiffers: false,
        bodyText: "Who is this?",
        contentUnavailable: false,
        externalThreadId: "provider-thread-unmatched",
        replySenderAddress: "candidate@example.com",
      },
      sequenceEnrollmentId: null,
    });
    expect(database.unattributed).toEqual([
      expect.objectContaining({
        bodyText: "Who is this?",
        contentUnavailable: false,
        correlationId,
        mailboxAddress: "sender@example.com",
        observationId: testUuid(0x5114),
        senderAddress: "candidate@example.com",
        externalThreadId: "provider-thread-unmatched",
      }),
    ]);
    expect(database.alerts).toEqual([]);
  });

  it("keeps an unattributed reply claim recoverable after an observation mismatch", async () => {
    database.resolution = { state: "unmatched" };
    database.unattributedAnswer = "observation_mismatch";
    database.deliveries = [
      claimed({
        eventType: "reply_received",
        payload: {
          ...payload("reply_received"),
          email: "candidate@example.com",
          reply_text: "Who is this?",
        },
      }),
    ];

    const result = await run();

    expect(result.result).toMatchObject({ pendingConsumer: 1 });
    expect(database.finalized).toEqual([]);
    expect(database.failures).toEqual([]);
    expect(database.alerts).toEqual([
      expect.objectContaining({ reasonCode: "reply_observation_mismatch" }),
    ]);
  });

  it("retries an unresolved nullable-identity bounce without invalidating", async () => {
    database.deliveries = [
      claimed({
        eventType: "email_bounced",
        payload: payload("email_bounced"),
      }),
    ];
    database.hardBounceAnswer = { outcome: "message_unresolved" };

    const result = await run();

    expect(result.result).toMatchObject({ retried: 1 });
    expect(database.invalidations).toEqual([]);
    expect(database.markers).toEqual([]);
    expect(database.finalized).toEqual([]);
    expect(database.failures).toEqual([
      {
        claimToken,
        deadLetter: false,
        errorCode: "bounce_message_unresolved",
        id: inboxId,
        nextAttemptAt: new Date("2026-09-09T08:00:06.000Z"),
        now,
      },
    ]);
    expect(telemetry[0]).toMatchObject({
      outcome: "retry_scheduled",
      reason_code: "bounce_message_unresolved",
    });
  });

  it("never dispatches a hard bounce through the generic handler registry", async () => {
    const applyMatched = vi.fn(async () => ({ outcome: "applied" as const }));
    const handler: SendingFactHandler = {
      applyMatched,
      factKind: "hard_bounce",
      unresolvedFactKind: null,
    };
    fn = createProcessWebhookInbox(
      new Inngest({ id: "process-webhook-test", isDev: true }),
      database,
      { claimToken: () => claimToken, now: () => now },
      { record: (fields) => telemetry.push(fields) },
      [handler],
    );
    database.deliveries = [
      claimed({
        eventType: "email_bounced",
        payload: payload("email_bounced"),
      }),
    ];

    await run();

    expect(applyMatched).not.toHaveBeenCalled();
    expect(database.bounceEvidence).toHaveLength(1);
  });

  it("dead-letters an observation mismatch with exact operator evidence", async () => {
    database.deliveries = [
      claimed({
        eventType: "email_bounced",
        payload: payload("email_bounced"),
      }),
    ];
    database.hardBounceAnswer = { outcome: "observation_mismatch" };

    const result = await run();

    expect(result.result).toMatchObject({ deadLettered: 1 });
    expect(database.finalized).toEqual([]);
    expect(database.alerts).toContainEqual({
      dedupeKey: `webhook_inbox:${inboxId}`,
      reasonCode: "bounce_observation_mismatch",
      subjectId: inboxId,
      subjectType: "webhook_inbox",
      type: "provider_failure",
    });
  });

  it("keeps global bounce invalidation and raises deduplicated mismatch evidence", async () => {
    database.deliveries = [
      claimed({
        eventType: "email_bounced",
        payload: payload("email_bounced"),
      }),
    ];
    const invalidation = database.invalidationAnswer;
    if (!("applicationId" in invalidation))
      throw new Error("Expected attributable fixture");
    database.invalidationAnswer = {
      ...invalidation,
      outcome: "selection_mismatch",
    };

    const result = await run();

    expect(result.result).toMatchObject({ applied: 1 });
    expect(database.invalidations).toHaveLength(1);
    expect(database.markers).toEqual([
      { now: "2026-09-09T08:00:01.000Z", observationId },
    ]);
    expect(database.alerts).toContainEqual({
      dedupeKey: `bounce_invalidation_mismatch:${applicationId}`,
      reasonCode: "invalidation_mismatch",
      subjectId: deliveryEventId,
      subjectType: "provider_effect",
      type: "provider_failure",
    });
  });
  it.each([
    ["campaign_completed", "informational", "informational"],
    ["provider_added_this_later", "unknown_event", "unknown"],
  ] as const)(
    "keeps %s inert without an operator task",
    async (eventType, kind, count) => {
      database.deliveries = [
        claimed({ eventType, payload: payload(eventType) }),
      ];
      const result = await run();
      expect(result.result).toMatchObject({ [count]: 1 });
      expect(database.observations[0]).toMatchObject({
        kind,
        sequenceEnrollmentId: null,
      });
      expect(database.alerts).toEqual([]);
    },
  );

  it("preserves unmatched identity and raises one content-free task", async () => {
    database.resolution = { state: "unmatched" };
    const result = await run();
    expect(result.result).toMatchObject({ unmatched: 1 });
    expect(database.observations[0]).toMatchObject({
      conflictReason: null,
      sequenceEnrollmentId: null,
    });
    expect(database.alerts).toEqual([
      {
        dedupeKey: `sending_identity_unmatched:${inboxId}`,
        reasonCode: "sending_identity_unmatched",
        subjectId: inboxId,
        subjectType: "webhook_inbox",
        type: "provider_failure",
      },
    ]);
  });

  it("preserves conflicting identity as content-free operator evidence", async () => {
    database.resolution = {
      reasonCode: "sending_identity_conflict",
      state: "conflict",
    };

    const result = await run();

    expect(result.result).toMatchObject({ unmatched: 1 });
    expect(database.alerts).toEqual([
      {
        dedupeKey: `sending_identity_conflict:${inboxId}`,
        reasonCode: "sending_identity_conflict",
        subjectId: inboxId,
        subjectType: "webhook_inbox",
        type: "provider_failure",
      },
    ]);
  });

  it("dead-letters malformed stored payloads without reflecting content", async () => {
    database.deliveries = [
      claimed({
        payload: {
          event_type: "email_sent",
          lead_email: "private@example.com",
        },
      }),
    ];
    const result = await run();
    expect(result.result).toMatchObject({ deadLettered: 1 });
    expect(database.failures[0]).toMatchObject({
      deadLetter: true,
      errorCode: "invalid_webhook_payload",
    });
    expect(JSON.stringify(result)).not.toContain("private@example.com");
    expect(JSON.stringify(telemetry)).not.toContain("private@example.com");
    expect(telemetry[0]).toMatchObject({
      outcome: "dead_lettered",
      reason_code: "invalid_webhook_payload",
      webhook_inbox_id: inboxId,
    });
  });

  it("schedules a bounded retry when the observation store is unavailable", async () => {
    database.throwOnObservation = true;
    const result = await run();
    expect(result.result).toMatchObject({ retried: 1 });
    expect(database.failures[0]).toMatchObject({
      deadLetter: false,
      errorCode: "webhook_processor_failed",
      nextAttemptAt: new Date("2026-09-09T08:00:06Z"),
    });
  });

  it("uses the seventh claimed attempt for the final retry, not an early dead-letter", async () => {
    database.deliveries = [claimed({ attemptCount: 7 })];
    database.throwOnObservation = true;

    const result = await run();

    expect(result.result).toMatchObject({ retried: 1 });
    expect(database.failures[0]).toMatchObject({
      deadLetter: false,
      nextAttemptAt: new Date("2026-09-09T09:00:01Z"),
    });
  });

  it("dead-letters the eighth claimed attempt after the retry budget is spent", async () => {
    database.deliveries = [claimed({ attemptCount: 8 })];
    database.throwOnObservation = true;

    const result = await run();

    expect(result.result).toMatchObject({ deadLettered: 1 });
    expect(database.failures[0]).toMatchObject({
      deadLetter: true,
      nextAttemptAt: null,
    });
    expect(database.alerts[0]).toMatchObject({
      reasonCode: "webhook_attempt_budget_exhausted",
    });
  });

  it("rejects a malformed IDs-only wake but still accepts recovery invocations", async () => {
    const invalid = await run(
      event({ ...envelope(), recipientEmail: "private@example.com" }),
    );
    expect(invalid.error).toBeDefined();
    database.deliveries = [];
    const recovery = await run({ data: {}, name: "inngest/scheduled.timer" });
    expect(recovery.error).toBeUndefined();
    expect(recovery.result).toEqual({
      applied: 0,
      claimLost: 0,
      deadLettered: 0,
      informational: 0,
      pendingConsumer: 0,
      retried: 0,
      unknown: 0,
      unmatched: 0,
    });
  });
});
