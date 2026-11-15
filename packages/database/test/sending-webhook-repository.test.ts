import { describe, expect, it, vi } from "vitest";

import {
  createSendingWebhookRepository,
  type SendingWebhookQueryExecutor,
} from "../src/sending-webhook-repository.ts";

const publicId = "11111111-1111-4111-8111-111111111111";
const connectionId = "22222222-2222-4222-8222-222222222222";
const inboxId = "33333333-3333-4333-8333-333333333333";
const outboxId = "44444444-4444-4444-8444-444444444444";
const correlationId = "55555555-5555-4555-8555-555555555555";
const claimToken = "66666666-6666-4666-8666-666666666666";
const enrollmentId = "77777777-7777-4777-8777-777777777777";
const campaignId = "88888888-8888-4888-8888-888888888888";
const campaignExternalId = "instantly-campaign-1";
const observationId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const deliveryEventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const contactMethodId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const membershipId = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
const messageId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const executionId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const versionId = "12121212-1212-4212-8212-121212121212";
const now = new Date("2026-09-09T08:00:00Z");

function executor() {
  return vi.fn(async (strings: TemplateStringsArray) => {
    const sql = strings.join("?");
    if (sql.includes("private.has_instantly_webhook_connection")) {
      return [{ exists: true }];
    }
    if (sql.includes("private.accept_instantly_webhook")) {
      return [
        {
          outcome: "accepted",
          webhookInboxId: inboxId,
          outboxEventId: outboxId,
        },
      ];
    }
    if (sql.includes("private.claim_webhook_deliveries")) {
      return [
        {
          attemptCount: 1,
          correlationId,
          eventType: "email_sent",
          id: inboxId,
          payload: { event_type: "email_sent" },
          provider: "instantly",
          providerConnectionId: connectionId,
          providerWorkspaceId: "workspace-1",
          receivedAt: now,
        },
      ];
    }
    if (sql.includes("private.find_enrollment_for_webhook")) {
      return [
        {
          campaignMembershipId: "99999999-9999-4999-8999-999999999999",
          channel: "email",
          companyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          mailboxAddress: "sender@example.com",
          outcome: "matched",
          personId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          providerCampaignInternalId: campaignId,
          providerLeadId: "lead-1",
          sendingInboxId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          sequenceEnrollmentId: enrollmentId,
        },
      ];
    }
    if (sql.includes("private.record_sending_observation")) {
      return [
        {
          applicationState: "pending",
          kind: "send",
          observationId,
          outcome: "recorded",
          sequenceEnrollmentId: enrollmentId,
        },
      ];
    }
    if (sql.includes("private.record_hard_bounce")) {
      return [
        {
          campaignMembershipId: membershipId,
          contactMethodId,
          deliveryEventId,
          observedAt: "2026-09-09T08:00:00.000Z",
          outcome: "recorded",
          sequenceEnrollmentId: enrollmentId,
        },
      ];
    }
    if (sql.includes("private.load_send_confirmation_snapshot")) {
      return [
        {
          snapshot: {
            firstSentAt: null,
            mailboxAddress: "sender@example.com",
            status: "active",
            timeZone: "America/Toronto",
          },
        },
      ];
    }
    if (sql.includes("private.load_sequence_completion_snapshot")) {
      return [
        {
          snapshot: {
            allStepsSent: true,
            hasRecordedReply: false,
            status: "active",
          },
        },
      ];
    }
    if (sql.includes("private.mark_sending_observation_applied")) {
      return [{ outcome: "applied" }];
    }
    if (sql.includes("private.record_send_confirmed")) {
      return [{ outcome: "recorded", sendingDay: "2026-09-09" }];
    }
    if (sql.includes("private.record_sequence_completed")) {
      return [{ outcome: "completed" }];
    }
    if (sql.includes("private.settle_sending_observation_attribution")) {
      return [{ outcome: "settled" }];
    }
    if (sql.includes("private.finalize_webhook_delivery")) {
      return [{ outcome: "finalized" }];
    }
    if (sql.includes("private.record_webhook_failure")) {
      return [{ outcome: "recorded" }];
    }
    if (sql.includes("private.redact_expired_webhook_payloads")) {
      return [{ redactedCount: 2 }];
    }
    throw new Error("unexpected query");
  });
}

describe("sending webhook repository", () => {
  it("does not fall back to campaign matching when reply history is ambiguous", async () => {
    const execute = vi.fn<SendingWebhookQueryExecutor>(async () => [
      { outcome: "conflict" },
    ]);
    const repository = createSendingWebhookRepository(execute);
    await expect(
      repository.findSendingEnrollment({
        kind: "reply",
        leadEmail: "candidate@example.com",
        mailboxAddress: "sender@example.com",
        providerCampaignId: campaignExternalId,
        providerConnectionId: connectionId,
        provenaEnrollmentId: enrollmentId,
        replySenderEmail: "candidate@example.com",
        workspaceId: "workspace-1",
      }),
    ).resolves.toEqual({
      state: "conflict",
      reasonCode: "database_identity_conflict",
    });
    expect(execute).toHaveBeenCalledOnce();
    const [strings, ...values] = vi.mocked(execute).mock.calls[0]!;
    expect(strings.join("?")).toContain("private.find_enrollment_for_reply");
    expect(values).toEqual([
      connectionId,
      campaignExternalId,
      "candidate@example.com",
      enrollmentId,
      "sender@example.com",
      "candidate@example.com",
    ]);
  });

  it("passes normalized evidence to admission and returns ignored without an inbox identity", async () => {
    const execute = vi.fn(async () => [
      { outcome: "ignored", webhookInboxId: null, outboxEventId: null },
    ]);
    const repository = createSendingWebhookRepository(execute);
    await expect(
      repository.acceptInstantlyWebhook({
        occurredAt: now,
        mailboxAddress: "sender@example.com",
        leadEmail: "candidate@example.com",
        replySenderEmail: "candidate@example.com",
        authenticatedAt: now,
        connectionPublicId: publicId,
        correlationId,
        dedupeKey: "a".repeat(64),
        eventType: "reply_received",
        payload: {
          event_type: "reply_received",
          timestamp: now.toISOString(),
          email_account: " Sender@Example.com ",
          lead_email: "Candidate@Example.com",
          email: "Candidate@Example.com",
          reply_text: "Synthetic private mail",
        },
        payloadSha256: "b".repeat(64),
        receivedAt: now,
      }),
    ).resolves.toEqual({ outcome: "ignored" });
    expect(execute).toHaveBeenCalledWith(
      expect.anything(),
      publicId,
      "reply_received",
      expect.anything(),
      "b".repeat(64),
      "a".repeat(64),
      now,
      now,
      correlationId,
      "sender@example.com",
      "candidate@example.com",
      "candidate@example.com",
      now,
    );
  });

  it("maps the complete durable intake and processing contract", async () => {
    const execute = executor();
    const repository = createSendingWebhookRepository(execute);

    await expect(
      repository.hasInstantlyWebhookConnection(publicId),
    ).resolves.toBe(true);
    await expect(
      repository.acceptInstantlyWebhook({
        authenticatedAt: now,
        connectionPublicId: publicId,
        correlationId,
        dedupeKey: "a".repeat(64),
        eventType: "email_sent",
        occurredAt: now,
        mailboxAddress: "sender@example.com",
        leadEmail: "candidate@example.com",
        replySenderEmail: null,
        payload: {
          event_type: "email_sent",
          timestamp: now.toISOString(),
          email_account: "sender@example.com",
          lead_email: "candidate@example.com",
        },
        payloadSha256: "b".repeat(64),
        receivedAt: now,
      }),
    ).resolves.toEqual({
      outcome: "accepted",
      outboxEventId: outboxId,
      webhookInboxId: inboxId,
    });

    await expect(
      repository.claimSendingWebhooks({
        batchSize: 10,
        claimToken,
        leaseSeconds: 300,
        now,
        workerId: "process-webhook-inbox-v1",
      }),
    ).resolves.toEqual([
      {
        attemptCount: 1,
        claimToken,
        correlationId,
        eventType: "email_sent",
        id: inboxId,
        payload: { event_type: "email_sent" },
        provider: "instantly",
        providerConnectionId: connectionId,
        providerWorkspaceId: "workspace-1",
        receivedAt: now,
      },
    ]);
    // The provider filter is a literal on the six-argument overload: a Slack
    // delivery in the shared inbox must never be claimed as an Instantly one.
    const claimSql = execute.mock.calls
      .map(([strings]) => strings.join("?"))
      .find((sql) => sql.includes("private.claim_webhook_deliveries"));
    expect(claimSql).toMatch(
      /claim_webhook_deliveries\(\s*'instantly'::pg_catalog\.text,\s*\?::pg_catalog\.text,/u,
    );

    await expect(
      repository.findSendingEnrollment({
        kind: "send",
        leadEmail: "candidate@example.com",
        mailboxAddress: "sender@example.com",
        providerCampaignId: campaignExternalId,
        providerConnectionId: connectionId,
        provenaEnrollmentId: enrollmentId,
        replySenderEmail: null,
        workspaceId: "workspace-1",
      }),
    ).resolves.toMatchObject({
      state: "matched",
      match: {
        providerCampaignId: campaignExternalId,
        providerCampaignInternalId: campaignId,
        sequenceEnrollmentId: enrollmentId,
      },
    });

    await expect(
      repository.recordSendingObservation({
        conflictReason: null,
        correlationId,
        evidenceSha256: "c".repeat(64),
        kind: "send",
        observedLeadEmail: " Candidate@Example.COM ",
        observedMailboxAddress: " Sender@Example.COM ",
        observedProviderCampaignId: ` ${campaignExternalId} `,
        observedProvenaEnrollmentId: enrollmentId,
        occurredAt: now,
        providerConnectionId: connectionId,
        providerResourceId: campaignExternalId,
        providerResourceType: "campaign",
        replyContent: null,
        sequenceEnrollmentId: enrollmentId,
        stepOrdinal: 2,
        webhookInboxId: inboxId,
      }),
    ).resolves.toMatchObject({
      applicationState: "pending",
      kind: "send",
      outcome: "recorded",
      sequenceEnrollmentId: enrollmentId,
    });
    const observationCall = execute.mock.calls.find(([strings]) =>
      strings.join("?").includes("private.record_sending_observation"),
    );
    expect(observationCall?.[0].join("?")).toContain(
      "private.load_sending_observation_route",
    );
    expect(observationCall?.slice(12, 17)).toEqual([
      2,
      campaignExternalId,
      "sender@example.com",
      "candidate@example.com",
      enrollmentId,
    ]);
    await expect(
      repository.recordHardBounceEvidence({ correlationId, observationId }),
    ).resolves.toEqual({
      campaignMembershipId: membershipId,
      contactMethodId,
      deliveryEventId,
      observedAt: "2026-09-09T08:00:00.000Z",
      outcome: "recorded",
      sequenceEnrollmentId: enrollmentId,
    });
    await expect(
      repository.markSendingObservationApplied({
        now: "2026-09-09T08:00:00.000Z",
        observationId,
      }),
    ).resolves.toEqual({ outcome: "applied" });

    await expect(repository.loadSendSnapshot(enrollmentId)).resolves.toEqual({
      candidates: [],
      enrollment: {
        firstSentAt: null,
        mailboxAddress: "sender@example.com",
        status: "active",
        timeZone: "America/Toronto",
      },
    });
    await expect(
      repository.loadCompletionSnapshot(enrollmentId),
    ).resolves.toEqual({
      allStepsSent: true,
      enrollmentStatus: "active",
      hasRecordedReply: false,
    });
    await expect(
      repository.markObservationApplied(observationId, now),
    ).resolves.toBe("applied");
    await expect(
      repository.recordSendConfirmed({
        correlationId,
        externalMessageId: null,
        freezeFirstSentAt: now,
        observationId,
        occurredAt: now,
        sentBodyText: null,
        sequenceEnrollmentId: enrollmentId,
        subject: null,
      }),
    ).resolves.toEqual({ outcome: "recorded", sendingDay: "2026-09-09" });
    await expect(
      repository.recordSequenceCompleted({
        correlationId,
        observationId,
        occurredAt: now,
        sequenceEnrollmentId: enrollmentId,
      }),
    ).resolves.toEqual({ outcome: "completed" });
    await expect(
      repository.settleAttribution({
        campaignVersionId: versionId,
        externalMessageId: "provider-message-1",
        messageId,
        now,
        observationId,
        sentBodyText: "Hello Ada",
        sequenceStepExecutionId: executionId,
        subject: "A role",
      }),
    ).resolves.toEqual({ outcome: "settled" });

    await expect(
      repository.finalizeSendingWebhook({
        claimToken,
        id: inboxId,
        now,
        outcome: "applied",
      }),
    ).resolves.toBe("finalized");
    await expect(
      repository.recordSendingWebhookFailure({
        claimToken,
        deadLetter: false,
        errorCode: "webhook_processor_failed",
        id: inboxId,
        nextAttemptAt: new Date(now.getTime() + 5_000),
        now,
      }),
    ).resolves.toBe("recorded");
    await expect(
      repository.redactExpiredSendingWebhookPayloads({ batchSize: 250, now }),
    ).resolves.toBe(2);
    expect(execute).toHaveBeenCalledTimes(16);
    const redactionSql = execute.mock.calls
      .map(([strings]) =>
        (strings as unknown as TemplateStringsArray).join("?"),
      )
      .find((sql) => sql.includes("private.redact_expired_webhook_payloads"));
    expect(redactionSql).toMatch(/\)\s+as redacted/u);
    for (const [strings] of execute.mock.calls) {
      expect(
        (strings as unknown as TemplateStringsArray).join("?"),
      ).not.toMatch(/from app\.(?:provider_connections|webhook_inbox)/u);
    }
  });

  it("fails closed before querying malformed identifiers and policy values", async () => {
    const execute = executor();
    const repository = createSendingWebhookRepository(execute);
    await expect(
      repository.hasInstantlyWebhookConnection("not-a-uuid"),
    ).resolves.toBe(false);
    await expect(
      repository.claimSendingWebhooks({
        batchSize: 10,
        claimToken,
        leaseSeconds: 60,
        now,
        workerId: "worker",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      repository.settleAttribution({
        campaignVersionId: versionId,
        externalMessageId: " provider-message-1 ",
        messageId,
        now,
        observationId,
        sentBodyText: "Hello Ada",
        sequenceStepExecutionId: executionId,
        subject: "A role",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("passes the actual outbound coordinate to exact-copy attribution", async () => {
    const execute = executor();
    const repository = createSendingWebhookRepository(execute);
    await repository.settleAttribution({
      campaignVersionId: versionId,
      externalMessageId: "provider-message-1",
      messageId,
      now,
      observationId,
      providerStep: "0_1_0",
      sentBodyText: "Hello Ada",
      sequenceStepExecutionId: executionId,
      subject: "A role",
    });
    expect(execute).toHaveBeenLastCalledWith(
      expect.anything(),
      observationId,
      executionId,
      versionId,
      messageId,
      "provider-message-1",
      "Hello Ada",
      "A role",
      now,
      "0_1_0",
    );
    execute.mockClear();
    await expect(
      repository.settleAttribution({
        campaignVersionId: versionId,
        externalMessageId: "provider-message-1",
        messageId,
        now,
        observationId,
        providerStep: " 0_1_0 ",
        sentBodyText: "Hello Ada",
        sequenceStepExecutionId: executionId,
        subject: "A role",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("normalizes nullable refusal columns to the exact application contract", async () => {
    const execute = vi.fn(async () => [
      {
        campaignMembershipId: null,
        contactMethodId: null,
        deliveryEventId: null,
        observedAt: "2026-09-09T08:00:00.000Z",
        outcome: "message_unresolved",
        sequenceEnrollmentId: enrollmentId,
      },
    ]);
    const repository = createSendingWebhookRepository(execute);

    await expect(
      repository.recordHardBounceEvidence({ correlationId, observationId }),
    ).resolves.toEqual({ outcome: "message_unresolved" });
  });

  it("preserves retryable Triage receipt uncertainty from the protected send reducer", async () => {
    const execute = vi
      .fn()
      .mockResolvedValue([
        { outcome: "triage_reply_pending", sendingDay: null },
      ]);
    const repository = createSendingWebhookRepository(execute);
    await expect(
      repository.recordSendConfirmed({
        correlationId,
        externalMessageId: null,
        freezeFirstSentAt: now,
        observationId,
        occurredAt: now,
        sentBodyText: null,
        sequenceEnrollmentId: enrollmentId,
        subject: null,
      }),
    ).resolves.toEqual({ outcome: "triage_reply_pending", sendingDay: null });
  });

  it("fails closed on malformed recorded bounce evidence and marker outcomes", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce([
        {
          campaignMembershipId: membershipId,
          contactMethodId: null,
          deliveryEventId,
          observedAt: "2026-09-09T08:00:00.000Z",
          outcome: "recorded",
          sequenceEnrollmentId: enrollmentId,
        },
      ])
      .mockResolvedValueOnce([{ outcome: "pending" }]);
    const repository = createSendingWebhookRepository(execute);

    await expect(
      repository.recordHardBounceEvidence({ correlationId, observationId }),
    ).rejects.toMatchObject({ code: "invalid_result" });
    await expect(
      repository.markSendingObservationApplied({
        now: "2026-09-09T08:00:00.000Z",
        observationId,
      }),
    ).rejects.toMatchObject({ code: "invalid_result" });
  });
});

describe("stop notification recording", () => {
  it.each([
    "matched_open_control",
    "stale_control",
    "unrequested",
    "not_found",
    "observation_mismatch",
  ])("reads %s through the protected command", async (outcome) => {
    const execute = vi.fn<
      (
        strings: TemplateStringsArray,
        ...values: readonly unknown[]
      ) => Promise<{ outcome: string }[]>
    >(async () => [{ outcome }]);
    const repository = createSendingWebhookRepository(execute);
    expect(
      await repository.recordStopEcho({ observationId, correlationId }),
    ).toBe(outcome);
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.record_stop_echo",
    );
  });
  it("rejects malformed inputs before executing SQL", async () => {
    const execute = vi.fn(async () => []);
    await expect(
      createSendingWebhookRepository(execute).recordStopEcho({
        observationId: "invalid",
        correlationId,
      }),
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
  it("rejects unknown result fields and outcomes", async () => {
    for (const row of [
      { outcome: "invented" },
      { outcome: "stale_control", extra: true },
    ]) {
      await expect(
        createSendingWebhookRepository(async () => [row]).recordStopEcho({
          observationId,
          correlationId,
        }),
      ).rejects.toThrow();
    }
  });
});
