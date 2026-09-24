// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { unavailableSendingReply } from "@provena/integrations/outreach/instantly";

import {
  createTriageReplySendPort,
  isTriageReplySendAvailable,
} from "./triage-reply-send";

const fetchApi = vi.fn<typeof fetch>(() => {
  throw new Error("no provider call in this test");
});

describe("Triage reply-send production selection", () => {
  it.each([
    [
      {
        instantlyProviderExecutionEnabled: true,
        triageReplySendEnabled: false,
      },
    ],
    [
      {
        instantlyProviderExecutionEnabled: false,
        triageReplySendEnabled: true,
      },
    ],
    [
      {
        instantlyApiKey: "synthetic-not-used",
        instantlyProviderExecutionEnabled: false,
        triageReplySendEnabled: true,
      },
    ],
    [
      {
        instantlyApiKey: "synthetic-not-used",
        instantlyProviderExecutionEnabled: true,
        triageReplySendEnabled: false,
      },
    ],
    [{ instantlyProviderExecutionEnabled: true, triageReplySendEnabled: true }],
  ])("selects the unavailable port for %o", (config) => {
    expect(isTriageReplySendAvailable(config)).toBe(false);
    expect(createTriageReplySendPort(config, { fetchApi })).toBe(
      unavailableSendingReply,
    );
  });

  it("selects the Instantly adapter only with all three present", () => {
    const config = {
      instantlyApiKey: "synthetic-not-used",
      instantlyProviderExecutionEnabled: true,
      triageReplySendEnabled: true,
    };
    expect(isTriageReplySendAvailable(config)).toBe(true);
    const port = createTriageReplySendPort(config, { fetchApi });
    expect(port).not.toBe(unavailableSendingReply);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("never sends through the unavailable port", async () => {
    await expect(
      unavailableSendingReply.replyToEmail({
        bodyText: "Synthetic",
        eaccount: "sam@warp-talent.example",
        replyToUuid: "00000000-0000-4000-8000-000000000001",
        subject: "Re: Synthetic",
      }),
    ).resolves.toEqual({ code: "provider_unauthorized", outcome: "rejected" });
    await expect(
      unavailableSendingReply.listSentReplies({
        createdFrom: new Date(0),
        createdThrough: new Date(1),
        cursor: null,
        mailboxAddress: "sam@warp-talent.example",
        threadId: "thread-1",
      }),
    ).resolves.toEqual({ outcome: "unavailable" });
  });
});

describe.each(["staging", "local"] as const)(
  "%s exact-send response loss",
  (appEnv) => {
    const sendId = "00000000-0000-4000-8000-000000000001";
    const request = {
      bodyText: "Synthetic",
      eaccount: "sam@warp-talent.example",
      replyToUuid: sendId,
      subject: "Re: Synthetic",
    };
    const config = {
      appEnv,
      instantlyApiKey: "synthetic-not-used",
      instantlyProviderExecutionEnabled: true,
      triageReplySendEnabled: true,
      triageReplyDrill: { sendId, expiresAt: "2026-09-19T12:20:00.000Z" },
    };
    it("loses a real accepted response inside the adapter deadline after exactly one fixed POST, without serializing context", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-09-19T12:00:00.000Z"));
      try {
        const requests: Request[] = [];
        const network = vi.fn<typeof fetch>(async (input, init) => {
          requests.push(new Request(input, init));
          return Response.json({
            id: "email-1",
            thread_id: "thread-1",
            message_id: "message-1",
          });
        });
        const port = createTriageReplySendPort(config, { fetchApi: network });
        expect(port.canDispatch?.(sendId)).toBe(true);
        expect(port.canDispatch?.("unrelated")).toBe(false);
        const result = port.replyToEmail(request, { sendId });
        await vi.advanceTimersByTimeAsync(10_000);
        await expect(result).resolves.toEqual({
          outcome: "ambiguous",
          code: "provider_timeout",
        });
        expect(network).toHaveBeenCalledTimes(1);
        expect(requests[0]?.url).toBe(
          "https://api.instantly.ai/api/v2/emails/reply",
        );
        expect(requests[0]?.method).toBe("POST");
        expect(await requests[0]?.json()).toEqual({
          eaccount: request.eaccount,
          reply_to_uuid: request.replyToUuid,
          subject: request.subject,
          body: { html: request.bodyText, text: request.bodyText },
        });
      } finally {
        vi.useRealTimers();
      }
    });
    it("withholds expired/missing/wrong context and never falls back; history still works after expiry", async () => {
      const network = vi.fn<typeof fetch>(async () =>
        Response.json({ items: [], next_starting_after: null }),
      );
      const port = createTriageReplySendPort(config, {
        fetchApi: network,
        now: () => Date.parse(config.triageReplyDrill.expiresAt),
      });
      expect(port.canDispatch?.(sendId)).toBe(false);
      for (const context of [undefined, { sendId }, { sendId: "unrelated" }]) {
        await expect(
          port.replyToEmail(request, context),
        ).resolves.toMatchObject({
          outcome: "ambiguous",
        });
      }
      expect(network).not.toHaveBeenCalled();
      await port.listSentReplies({
        createdFrom: new Date(0),
        createdThrough: new Date(1),
        cursor: null,
        mailboxAddress: request.eaccount,
        threadId: "thread-1",
      });
      expect(network).toHaveBeenCalledTimes(1);
    });
    it("keeps real rejection unchanged and rejects direct production drill composition", async () => {
      const network = vi.fn<typeof fetch>(
        async () => new Response(null, { status: 403 }),
      );
      const port = createTriageReplySendPort(config, {
        fetchApi: network,
        now: () => Date.parse("2026-09-19T12:00:00.000Z"),
      });
      await expect(port.replyToEmail(request, { sendId })).resolves.toEqual({
        outcome: "rejected",
        code: "provider_unauthorized",
      });
      expect(network).toHaveBeenCalledTimes(1);
      expect(() =>
        createTriageReplySendPort(
          { ...config, appEnv: "production" },
          { fetchApi: network },
        ),
      ).toThrow("requires_staging");
    });
  },
);
