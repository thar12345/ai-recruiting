// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { OperatorAlert } from "@provena/application";
import type { TelemetryRecord } from "@provena/application";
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
  deliveries: readonly ClaimedSendingWebhook[] = [claimed()];
  throwOnObservation = false;
  resolution: Awaited<
    ReturnType<SendingWebhookStore["findSendingEnrollment"]>
  > = {
    match: {
      campaignMembershipId: testUuid(0x5110),
      channel: "email",
      companyId: testUuid(0x5111),
      leadEmail: "candidate@example.com",
      mailboxAddress: "sender@example.com",
      personId: testUuid(0x5112),
      providerCampaignId: campaignId,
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
    this.observations.push(request);
    return {
      applicationState: "pending" as const,
      observationId: testUuid(0x5114),
      outcome: "recorded" as const,
    };
  };
  recordSendingWebhookFailure = async (
    request: Parameters<SendingWebhookStore["recordSendingWebhookFailure"]>[0],
  ) => {
    this.failures.push(request);
    return "recorded" as const;
  };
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
  markObservationApplied = async () => "applied" as const;
  recordReply = async (
    request: Parameters<ProcessWebhookInboxDatabase["recordReply"]>[0],
  ) => {
    this.replies.push(request);
    return {
      handoffState: "pending",
      messageId: testUuid(0x5116),
      outboxEventId: testUuid(0x5117),
      outcome: "recorded" as const,
      stop: { heldWithoutControlCount: 0, queuedControlCount: 1 },
    };
  };
  recordUnattributedInbound = async (request: {
    correlationId: string;
    observationId: string;
  }) => {
    this.unattributed.push(request);
    return "recorded" as const;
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
      retried: 0,
      unknown: 0,
      unmatched: 0,
    });
    expect(database.observations).toHaveLength(1);
    expect(database.observations[0]).toMatchObject({
      kind: "send",
      sequenceEnrollmentId: enrollmentId,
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
      providerResourceId: campaignId,
      providerResourceType: "campaign",
      sequenceEnrollmentId: enrollmentId,
    });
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
    expect(database.observations[0]).toMatchObject({ kind: "reply" });
    expect(database.replies).toHaveLength(1);
    expect(database.replies[0]).toMatchObject({
      externalMessageId: null,
      sequenceEnrollmentId: enrollmentId,
    });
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
        },
      }),
    ];
    const result = await run();
    expect(result.result).toMatchObject({ unmatched: 1 });
    expect(database.observations[0]).toMatchObject({
      kind: "unattributed_inbound",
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
      }),
    ]);
    expect(database.alerts).toEqual([]);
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
      retried: 0,
      unknown: 0,
      unmatched: 0,
    });
  });
});
