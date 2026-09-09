import { describe, expect, it } from "vitest";

import {
  isKnownInstantlyWebhookEvent,
  parseInstantlyWebhookPayload,
  parseInstantlyWebhookRawBody,
} from "../src/instantly-webhooks.ts";

const payload = {
  campaign_id: "22222222-2222-4222-8222-222222222222",
  event_type: "email_sent",
  lead_email: " Candidate@Example.COM ",
  step: 1,
  timestamp: "2026-09-08T12:30:00-04:00",
};

describe("Instantly webhook payloads", () => {
  it.each([
    "email_sent",
    "email_bounced",
    "reply_received",
    "campaign_completed_for_lead_without_reply",
    "campaign_completed",
    "lead_not_interested",
    "test_event",
  ])("recognizes observed event %s", (name) => {
    expect(isKnownInstantlyWebhookEvent(name)).toBe(true);
  });

  it("normalizes only bounded routing evidence", () => {
    const result = parseInstantlyWebhookPayload({
      ...payload,
      campaign_name: "Synthetic campaign",
      provider_extra: { safely: "ignored" },
    });
    expect(result).toEqual({
      ok: true,
      value: {
        eventType: "email_sent",
        leadEmail: "candidate@example.com",
        mailboxAddress: null,
        occurredAt: new Date("2026-09-08T16:30:00.000Z"),
        occurredAtIso: "2026-09-08T16:30:00.000Z",
        providerCampaignId: "22222222-2222-4222-8222-222222222222",
        providerEmailId: null,
        providerThreadId: null,
        provenaEnrollmentId: null,
        replyHtml: null,
        replySenderEmail: null,
        replySubject: null,
        replyText: null,
        stepOrdinal: 1,
        workspaceId: null,
      },
    });
    expect(JSON.stringify(result)).not.toContain("Synthetic campaign");
  });

  it("normalizes bounded UUID evidence without accepting malformed ids", () => {
    expect(
      parseInstantlyWebhookPayload({
        ...payload,
        campaign_id: ` ${payload.campaign_id} `,
        provena_enrollment_id: " 11111111-1111-4111-8111-111111111111 ",
      }),
    ).toMatchObject({
      ok: true,
      value: {
        providerCampaignId: payload.campaign_id,
        provenaEnrollmentId: "11111111-1111-4111-8111-111111111111",
      },
    });
  });

  it("preserves bounded reply and differing-sender evidence", () => {
    const result = parseInstantlyWebhookPayload({
      ...payload,
      email: " Different.Sender@Example.com ",
      email_account: " Recruiter@Example.com ",
      email_id: "provider-email-1",
      event_type: "reply_received",
      reply_html: "<p>Private response</p>",
      reply_subject: "Re: opportunity",
      reply_text: "Private response",
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        mailboxAddress: "recruiter@example.com",
        providerEmailId: "provider-email-1",
        replyHtml: "<p>Private response</p>",
        replySenderEmail: "different.sender@example.com",
        replySubject: "Re: opportunity",
        replyText: "Private response",
      },
    });
  });

  it("accepts an unknown event without interpreting its future shape", () => {
    expect(
      parseInstantlyWebhookPayload({
        campaign_id: "opaque-future-campaign",
        event_type: "future_provider_event",
        lead_email: { changed: "shape" },
        reply_text: ["future", "shape"],
        step: "3",
        timestamp: "2026-09-08T16:30:00Z",
      }),
    ).toEqual({
      ok: true,
      value: {
        eventType: "future_provider_event",
        leadEmail: null,
        mailboxAddress: null,
        occurredAt: new Date("2026-09-08T16:30:00.000Z"),
        occurredAtIso: "2026-09-08T16:30:00.000Z",
        providerCampaignId: null,
        providerEmailId: null,
        providerThreadId: null,
        provenaEnrollmentId: null,
        replyHtml: null,
        replySenderEmail: null,
        replySubject: null,
        replyText: null,
        stepOrdinal: null,
        workspaceId: null,
      },
    });
  });

  it("retains only a validated workspace string for inert events", () => {
    expect(
      parseInstantlyWebhookPayload({
        event_type: "future_provider_event",
        timestamp: "2026-09-08T16:30:00Z",
        workspace: " workspace-1 ",
      }),
    ).toMatchObject({
      ok: true,
      value: { workspaceId: "workspace-1" },
    });
    expect(
      parseInstantlyWebhookPayload({
        event_type: "future_provider_event",
        timestamp: "2026-09-08T16:30:00Z",
        workspace: 42,
      }),
    ).toEqual({
      errorCode: "invalid_webhook_payload",
      ok: false,
    });
  });

  it.each(["campaign_completed", "test_event"])(
    "does not interpret identity fields for inert %s",
    (eventType) => {
      expect(
        parseInstantlyWebhookPayload({
          campaign_id: { future: "shape" },
          event_type: eventType,
          step: "future-shape",
          timestamp: "2026-09-08T16:30:00Z",
        }),
      ).toMatchObject({
        ok: true,
        value: { eventType, providerCampaignId: null, stepOrdinal: null },
      });
    },
  );

  it.each([
    null,
    [],
    {},
    { ...payload, timestamp: undefined },
    { ...payload, event_type: "x".repeat(121) },
    { ...payload, event_type: "candidate@example.com" },
    { ...payload, timestamp: "not-a-time" },
    { ...payload, step: "1" },
    { ...payload, step: 10_001 },
    { ...payload, lead_email: "not-an-email" },
    { ...payload, campaign_id: "not-a-uuid" },
    { ...payload, provena_enrollment_id: "not-a-uuid" },
    { ...payload, workspace: "x".repeat(201) },
    {
      ...payload,
      event_type: "reply_received",
      reply_text: "x".repeat(32_769),
    },
  ])("fails closed with a PII-free diagnostic for %j", (input) => {
    const result = parseInstantlyWebhookPayload(input);
    expect(result).toEqual({
      errorCode: "invalid_webhook_payload",
      ok: false,
    });
    expect(JSON.stringify(result)).not.toContain("not-an-email");
  });

  it("parses bounded raw JSON and hides malformed content", () => {
    expect(parseInstantlyWebhookRawBody(JSON.stringify(payload))).toMatchObject(
      {
        ok: true,
        value: { eventType: "email_sent" },
      },
    );
    const malformed = parseInstantlyWebhookRawBody(
      '{"lead_email":"private@example.com"',
    );
    expect(malformed).toEqual({
      errorCode: "invalid_webhook_payload",
      ok: false,
    });
    expect(JSON.stringify(malformed)).not.toContain("private@example.com");
  });

  it("measures the raw body in bytes and refuses more than 64 KiB", () => {
    const oversized = parseInstantlyWebhookRawBody("é".repeat(32_769));
    expect(oversized).toEqual({
      errorCode: "webhook_payload_too_large",
      ok: false,
    });
  });
});
