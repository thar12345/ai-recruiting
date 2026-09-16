import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  ProviderCallContext,
  SendingCampaignPort,
} from "@provena/application";
import { OutboundHistoryRateLimitError } from "@provena/application";

import { createInstantlyOutboundHistory } from "../../src/outreach/instantly/emails.ts";

const context: ProviderCallContext = {
  correlationId: "correlation-1",
  deadline: new Date("2026-09-10T12:01:00Z"),
  idempotencyKey: "outbound-history-1",
  providerConnectionId: "connection-1",
  reconciliationTag: "history-1",
};

describe("Instantly outbound attribution history", () => {
  it("maps exact body, subject, step and chronology from the reviewed page port", async () => {
    const fetchOutboundPage = vi.fn(async () => ({
      outcome: "accepted" as const,
      value: {
        items: [
          {
            bodyHtml: "<p>Hello Ada</p>",
            bodyText: "Hello Ada",
            campaignId: null,
            createdAt: "2026-09-10T11:00:00Z",
            direction: "outbound" as const,
            externalConversationId: "thread-1",
            externalMessageId: "message-1",
            fromEmail: "sender@example.com",
            id: "email-1",
            leadEmail: "candidate@example.com",
            leadId: "lead-1",
            mailboxEmail: "sender@example.com",
            occurredAt: "2026-09-10T10:59:58Z",
            providerStep: "0_0_0",
            rawType: 1,
            subject: "A role",
            toEmails: ["candidate@example.com"],
          },
        ],
        nextCursor: null,
        pagination: "exhausted" as const,
      },
    }));
    const history = createInstantlyOutboundHistory(
      { fetchOutboundPage } as Pick<SendingCampaignPort, "fetchOutboundPage">,
      {
        campaignId: "campaign-1",
        context,
        mailboxEmail: "sender@example.com",
      },
    );

    await expect(
      history.listOutbound({
        createdFrom: new Date("2026-09-09T00:00:00Z"),
        createdThrough: new Date("2026-09-10T12:00:00Z"),
        cursor: "opaque-cursor",
        limit: 25,
        previousCursors: ["prior-cursor"],
        providerConnectionId: "connection-1",
      }),
    ).resolves.toEqual({
      items: [
        {
          bodyText: "<p>Hello Ada</p>",
          createdAt: new Date("2026-09-10T11:00:00Z"),
          externalMessageId: "message-1",
          mailboxAddress: "sender@example.com",
          occurredAt: new Date("2026-09-10T10:59:58Z"),
          providerCampaignId: null,
          providerResourceId: "email-1",
          providerStep: "0_0_0",
          recipientAddress: "candidate@example.com",
          subject: "A role",
        },
      ],
      nextCursor: null,
      pagination: "exhausted",
    });
    expect(fetchOutboundPage).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignId: "campaign-1",
        cursor: "opaque-cursor",
        createdFrom: "2026-09-09T00:00:00.000Z",
        createdThrough: "2026-09-10T12:00:00.000Z",
        mailboxEmail: "sender@example.com",
        previousCursors: ["prior-cursor"],
      }),
      context,
    );
  });

  it.each([
    {
      bodyHtml: "<p>Follow-up</p>",
      bodyText: null,
      expected: "<p>Follow-up</p>",
    },
    {
      bodyHtml: "<p>Follow-up</p>",
      bodyText: "Follow-up",
      expected: "<p>Follow-up</p>",
    },
    { bodyHtml: null, bodyText: "Follow-up", expected: "Follow-up" },
    { bodyHtml: null, bodyText: null, expected: null },
  ])(
    "preserves exact outbound content evidence $expected without changing inherited subject",
    async ({ bodyHtml, bodyText, expected }) => {
      const history = createInstantlyOutboundHistory(
        {
          fetchOutboundPage: async () => ({
            outcome: "accepted",
            value: {
              items: [
                {
                  bodyHtml,
                  bodyText,
                  campaignId: "campaign-1",
                  createdAt: "2026-09-10T11:00:00Z",
                  direction: "outbound",
                  externalConversationId: "thread-1",
                  externalMessageId: "message-2",
                  fromEmail: "sender@example.com",
                  id: "email-2",
                  leadEmail: "candidate@example.com",
                  leadId: "lead-1",
                  mailboxEmail: "sender@example.com",
                  occurredAt: "2026-09-10T10:59:58Z",
                  providerStep: "0_1_0",
                  rawType: 1,
                  subject: "Re: Original subject",
                  toEmails: ["candidate@example.com"],
                },
              ],
              nextCursor: null,
              pagination: "exhausted",
            },
          }),
        },
        {
          campaignId: "campaign-1",
          context,
          mailboxEmail: "sender@example.com",
        },
      );
      const page = await history.listOutbound({
        createdFrom: new Date("2026-09-09T00:00:00Z"),
        createdThrough: new Date("2026-09-10T12:00:00Z"),
        cursor: null,
        limit: 25,
        previousCursors: [],
        providerConnectionId: "connection-1",
      });
      expect(page.items[0]).toMatchObject({
        bodyText: expected,
        subject: "Re: Original subject",
        providerStep: "0_1_0",
      });
    },
  );

  it("preserves distinct provider resources that share one message id", async () => {
    const item = {
      bodyHtml: null,
      bodyText: "Hello Ada",
      campaignId: "campaign-1",
      createdAt: "2026-09-10T11:00:00Z",
      direction: "outbound" as const,
      externalConversationId: "thread-1",
      externalMessageId: "message-1",
      fromEmail: "sender@example.com",
      id: "email-1",
      leadEmail: "candidate@example.com",
      leadId: "lead-1",
      mailboxEmail: "sender@example.com",
      occurredAt: "2026-09-10T10:59:58Z",
      providerStep: "0_0_0",
      rawType: 1,
      subject: "A role",
      toEmails: ["candidate@example.com"],
    };
    const history = createInstantlyOutboundHistory(
      {
        fetchOutboundPage: async () => ({
          outcome: "accepted",
          value: {
            items: [item, { ...item, id: "email-2" }],
            nextCursor: null,
            pagination: "exhausted",
          },
        }),
      },
      {
        campaignId: "campaign-1",
        context,
        mailboxEmail: "sender@example.com",
      },
    );

    const page = await history.listOutbound({
      createdFrom: new Date("2026-09-09T00:00:00Z"),
      createdThrough: new Date("2026-09-10T12:00:00Z"),
      cursor: null,
      limit: 25,
      previousCursors: [],
      providerConnectionId: "connection-1",
    });

    expect(page.items.map((row) => row.externalMessageId)).toEqual([
      "message-1",
      "message-1",
    ]);
    expect(page.items.map((row) => row.providerResourceId)).toEqual([
      "email-1",
      "email-2",
    ]);
  });

  it("does not turn provider failure into an empty history page", async () => {
    const history = createInstantlyOutboundHistory(
      {
        fetchOutboundPage: async () => ({
          errorCode: "provider_unavailable",
          kind: "transient",
          outcome: "rejected",
          retryable: true,
        }),
      },
      {
        campaignId: "campaign-1",
        context,
        mailboxEmail: "sender@example.com",
      },
    );
    await expect(
      history.listOutbound({
        createdFrom: new Date("2026-09-01T00:00:00Z"),
        createdThrough: new Date("2026-09-10T12:00:00Z"),
        cursor: null,
        limit: 25,
        previousCursors: [],
        providerConnectionId: "connection-1",
      }),
    ).rejects.toThrow("instantly_outbound_history_unavailable");
  });

  it("preserves retry timing for durable attribution scheduling", async () => {
    const history = createInstantlyOutboundHistory(
      {
        fetchOutboundPage: async () => ({
          errorCode: "provider_rate_limited",
          kind: "rate_limited",
          outcome: "rejected",
          retryable: true,
          retryAfterMs: 45_000,
        }),
      },
      {
        campaignId: "campaign-1",
        context,
        mailboxEmail: "sender@example.com",
      },
    );

    const request = history.listOutbound({
      createdFrom: new Date("2026-09-01T00:00:00Z"),
      createdThrough: new Date("2026-09-10T12:00:00Z"),
      cursor: null,
      limit: 25,
      previousCursors: [],
      providerConnectionId: "connection-1",
    });
    await expect(request).rejects.toBeInstanceOf(OutboundHistoryRateLimitError);
    await expect(request).rejects.toMatchObject({
      message: "outbound_history_rate_limited",
      retryAfterMs: 45_000,
    });
  });

  it("refuses a provider-connection scope mismatch before making a call", async () => {
    const fetchOutboundPage = vi.fn();
    const history = createInstantlyOutboundHistory(
      { fetchOutboundPage } as unknown as Pick<
        SendingCampaignPort,
        "fetchOutboundPage"
      >,
      {
        campaignId: "campaign-1",
        context,
        mailboxEmail: "sender@example.com",
      },
    );

    await expect(
      history.listOutbound({
        createdFrom: new Date("2026-09-01T00:00:00Z"),
        createdThrough: new Date("2026-09-10T12:00:00Z"),
        cursor: null,
        limit: 25,
        previousCursors: [],
        providerConnectionId: "connection-2",
      }),
    ).rejects.toThrow("instantly_outbound_history_scope_conflict");
    expect(fetchOutboundPage).not.toHaveBeenCalled();
  });
});
