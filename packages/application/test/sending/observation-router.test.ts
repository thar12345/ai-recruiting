import { describe, expect, it, vi } from "vitest";

import {
  createSendingObservationRouter,
  type SendingEnrollmentMatch,
  type SendingIdentityResolution,
  type SendingObservationEnvelope,
} from "../../src/sending/observation-router.ts";

const envelope = (
  patch: Partial<SendingObservationEnvelope> = {},
): SendingObservationEnvelope => ({
  eventType: "email_sent",
  leadEmail: "candidate@example.com",
  mailboxAddress: "sender@example.com",
  occurredAt: new Date("2026-09-08T16:30:00Z"),
  providerCampaignId: "campaign-1",
  providerEmailId: null,
  provenaEnrollmentId: "11111111-1111-4111-8111-111111111111",
  replyHtml: null,
  replySenderEmail: null,
  replySubject: null,
  replyText: null,
  stepOrdinal: 1,
  workspaceId: "workspace-1",
  ...patch,
});

const match: SendingEnrollmentMatch = {
  campaignMembershipId: "membership-1",
  channel: "email",
  companyId: "company-1",
  leadEmail: "candidate@example.com",
  mailboxAddress: "sender@example.com",
  personId: "person-1",
  providerCampaignId: "campaign-1",
  providerCampaignInternalId: "provider-campaign-1",
  providerConnectionId: "connection-1",
  providerLeadId: "lead-1",
  sendingInboxId: "sending-inbox-1",
  sequenceEnrollmentId: "11111111-1111-4111-8111-111111111111",
};

const context = {
  providerConnectionId: "connection-1",
  providerWorkspaceId: "workspace-1",
};

function router(
  resolution: SendingIdentityResolution = { match, state: "matched" },
) {
  const findEnrollment = vi.fn(async () => resolution);
  return {
    findEnrollment,
    subject: createSendingObservationRouter({ findEnrollment }),
  };
}

describe("M12 observation routing", () => {
  it.each([
    ["email_sent", "send"],
    ["email_bounced", "hard_bounce"],
    ["reply_received", "reply"],
    ["campaign_completed_for_lead_without_reply", "sequence_completed"],
    ["campaign_completed", "informational"],
    ["lead_not_interested", "stop_echo"],
    ["test_event", "informational"],
    ["future_provider_event", "unknown_event"],
  ] as const)("derives %s as %s", async (eventType, kind) => {
    const test = router();
    const result = await test.subject.route(envelope({ eventType }), context);
    expect(result.kind).toBe(kind);
  });

  it.each([
    ["campaign_completed", "informational", "informational"],
    ["future_provider_event", "unknown_event", "unknown_event"],
  ] as const)(
    "keeps %s inert without identity lookup",
    async (eventType, kind, inboxOutcome) => {
      const test = router();
      const result = await test.subject.route(envelope({ eventType }), context);
      expect(result).toEqual({
        associationState: "unresolved",
        inboxOutcome,
        kind,
        match: null,
        operatorReasonCode: null,
        reasonCode: null,
        sequenceEnrollmentId: null,
      });
      expect(test.findEnrollment).not.toHaveBeenCalled();
    },
  );

  it("ignores a contradictory caller-supplied kind", async () => {
    const test = router();
    const forged = {
      ...envelope({ eventType: "campaign_completed" }),
      kind: "send",
    } as SendingObservationEnvelope;
    const result = await test.subject.route(forged, context);
    expect(result).toMatchObject({
      inboxOutcome: "informational",
      kind: "informational",
      sequenceEnrollmentId: null,
    });
    expect(test.findEnrollment).not.toHaveBeenCalled();
  });

  it("routes a corroborated match to generic pending observation work", async () => {
    const test = router();
    const result = await test.subject.route(envelope(), context);
    expect(result).toEqual({
      associationState: "attributed",
      inboxOutcome: "pending_consumer",
      kind: "send",
      match,
      operatorReasonCode: null,
      reasonCode: "sending_fact_consumer_unavailable",
      sequenceEnrollmentId: match.sequenceEnrollmentId,
    });
    expect(test.findEnrollment).toHaveBeenCalledWith({
      kind: "send",
      leadEmail: "candidate@example.com",
      mailboxAddress: "sender@example.com",
      providerCampaignId: "campaign-1",
      providerConnectionId: "connection-1",
      provenaEnrollmentId: match.sequenceEnrollmentId,
      replySenderEmail: null,
      workspaceId: "workspace-1",
    });
  });

  it("fails closed before matching cross-connection workspace evidence", async () => {
    const test = router();
    const result = await test.subject.route(
      envelope({ workspaceId: "another-workspace" }),
      context,
    );
    expect(result).toMatchObject({
      associationState: "conflict",
      inboxOutcome: "unmatched",
      reasonCode: "sending_identity_conflict",
      sequenceEnrollmentId: null,
    });
    expect(test.findEnrollment).not.toHaveBeenCalled();
  });

  it.each([
    ["lead_not_interested", "stop_echo"],
    ["campaign_completed_for_lead_without_reply", "sequence_completed"],
  ])(
    "attributes uniquely matched %s without mailbox evidence",
    async (eventType, kind) => {
      const test = router();
      expect(
        await test.subject.route(
          envelope({ eventType, mailboxAddress: null }),
          context,
        ),
      ).toMatchObject({
        associationState: "attributed",
        kind,
        sequenceEnrollmentId: match.sequenceEnrollmentId,
        operatorReasonCode: null,
      });
    },
  );

  it.each(["email_sent", "reply_received", "email_bounced"])(
    "refuses %s without mailbox evidence",
    async (eventType) => {
      const test = router();
      const result = await test.subject.route(
        envelope({ eventType, mailboxAddress: null }),
        context,
      );
      expect(result).toMatchObject({
        associationState: "conflict",
        sequenceEnrollmentId: null,
      });
    },
  );

  it.each([
    { mailboxAddress: "different@example.com" },
    { providerCampaignId: "different-campaign" },
    { leadEmail: "different@example.com" },
    { provenaEnrollmentId: "different-enrollment" },
    { workspaceId: "different-workspace" },
  ])("preserves contradictory stop identity evidence %j", async (patch) => {
    const test = router();
    expect(
      await test.subject.route(
        envelope({
          eventType: "lead_not_interested",
          mailboxAddress: null,
          ...patch,
        }),
        context,
      ),
    ).toMatchObject({
      associationState: "conflict",
      sequenceEnrollmentId: null,
    });
  });

  it.each([
    { state: "unmatched" },
    { state: "conflict", reasonCode: "ambiguous" },
  ] as const)(
    "never guesses a stop notification's owner for $state",
    async (resolution) => {
      const test = router(resolution);
      expect(
        (
          await test.subject.route(
            envelope({
              eventType: "lead_not_interested",
              mailboxAddress: null,
            }),
            context,
          )
        ).sequenceEnrollmentId,
      ).toBeNull();
    },
  );

  it.each([
    { mailboxAddress: "different@example.com" },
    { providerCampaignId: "different-campaign" },
    { leadEmail: "different@example.com" },
    { provenaEnrollmentId: "different-enrollment" },
    { workspaceId: "different-workspace" },
  ])(
    "preserves contradictory completion identity evidence %j",
    async (patch) => {
      const test = router();
      expect(
        await test.subject.route(
          envelope({
            eventType: "campaign_completed_for_lead_without_reply",
            mailboxAddress: null,
            ...patch,
          }),
          context,
        ),
      ).toMatchObject({
        associationState: "conflict",
        sequenceEnrollmentId: null,
      });
    },
  );

  it.each([
    { state: "unmatched" },
    { state: "conflict", reasonCode: "ambiguous" },
  ] as const)(
    "never guesses a completion notification's owner for $state",
    async (resolution) => {
      const test = router(resolution);
      expect(
        (
          await test.subject.route(
            envelope({
              eventType: "campaign_completed_for_lead_without_reply",
              mailboxAddress: null,
            }),
            context,
          )
        ).sequenceEnrollmentId,
      ).toBeNull();
    },
  );

  it.each([
    ["connection", { providerConnectionId: "connection-2" }],
    ["channel", { channel: "linkedin" }],
    ["campaign", { providerCampaignId: "campaign-2" }],
    ["lead", { leadEmail: "other@example.com" }],
    ["mailbox", { mailboxAddress: "other-sender@example.com" }],
    ["enrollment", { sequenceEnrollmentId: "enrollment-2" }],
  ])(
    "rejects poisoned %s evidence returned by the matcher",
    async (_name, patch) => {
      const test = router({ match: { ...match, ...patch }, state: "matched" });
      const result = await test.subject.route(envelope(), context);
      expect(result).toMatchObject({
        associationState: "conflict",
        reasonCode: "sending_identity_conflict",
        sequenceEnrollmentId: null,
      });
      expect(JSON.stringify(result)).not.toContain("candidate@example.com");
    },
  );

  it("preserves an unmatched known fact for operator resolution", async () => {
    const test = router({ state: "unmatched" });
    expect(
      await test.subject.route(
        envelope({ eventType: "reply_received" }),
        context,
      ),
    ).toEqual({
      associationState: "unresolved",
      inboxOutcome: "unmatched",
      kind: "unattributed_inbound",
      match: null,
      operatorReasonCode: null,
      reasonCode: "sending_identity_unmatched",
      sequenceEnrollmentId: null,
    });
  });

  it("does not expose a matcher conflict diagnostic that may contain PII", async () => {
    const test = router({
      reasonCode: "address candidate@example.com belongs elsewhere",
      state: "conflict",
    });
    const result = await test.subject.route(envelope(), context);
    expect(result.reasonCode).toBe("sending_identity_conflict");
    expect(JSON.stringify(result)).not.toContain("candidate@example.com");
  });

  it("does not treat a custom enrollment id as authority", async () => {
    const test = router({
      match: { ...match, leadEmail: "someone-else@example.com" },
      state: "matched",
    });
    const result = await test.subject.route(envelope(), context);
    expect(result.associationState).toBe("conflict");
    expect(result.sequenceEnrollmentId).toBeNull();
  });
});
