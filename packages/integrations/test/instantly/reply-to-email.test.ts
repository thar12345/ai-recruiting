import type { SendingReplyRequest } from "@provena/application";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createInstantlySendingReply,
  replyToEmailDeadlineMs,
  type InstantlyReplyTelemetryEvent,
} from "../../src/outreach/instantly/index.ts";
import {
  API_KEY,
  assertNoPersonalData,
  createFakeFetch,
  hangUntilAborted,
  installNetworkGuard,
  jsonResponse,
  type FakeRoute,
} from "./support.ts";

installNetworkGuard();

afterEach(() => {
  vi.useRealTimers();
});

const mailbox = "sam@warp-talent.example";
const inboundId = "0199a1b2-0000-7000-8000-000000000001";
const emailId = "0199a1b2-0000-7000-8000-000000000002";
const threadId = "0199a1b2-0000-7000-8000-000000000003";
const bodyText =
  "Happy to share more about the team.\n\nSam Lee\nHead of Talent @ Warp";

const request: SendingReplyRequest = Object.freeze({
  bodyText,
  eaccount: mailbox,
  replyToUuid: inboundId,
  subject: "Re: A Staff role at Warp",
});

function harness(route: FakeRoute) {
  const { fetchApi, requests } = createFakeFetch(route);
  const events: InstantlyReplyTelemetryEvent[] = [];
  const port = createInstantlySendingReply({
    apiKey: API_KEY,
    fetchApi,
    telemetry: {
      record: (event) => {
        assertNoPersonalData("reply telemetry event", event);
        events.push(event);
      },
    },
  });
  return { events, port, requests };
}

describe("replyToEmail", () => {
  it("posts exactly the SDK's ReplyToEmailRequest and reads the email ids", async () => {
    const { events, port, requests } = harness(() =>
      jsonResponse({
        id: emailId,
        thread_id: threadId,
        message_id: "<reply-1@warp-talent.example>",
        subject: "Re: A Staff role at Warp",
      }),
    );

    await expect(port.replyToEmail(request)).resolves.toStrictEqual({
      emailId,
      messageId: "<reply-1@warp-talent.example>",
      outcome: "accepted",
      threadId,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.url.pathname).toBe("/api/v2/emails/reply");
    expect(requests[0]?.headers.get("authorization")).toBe(`Bearer ${API_KEY}`);
    expect(requests[0]?.body).toStrictEqual({
      eaccount: mailbox,
      reply_to_uuid: inboundId,
      subject: "Re: A Staff role at Warp",
      body: { text: bodyText },
    });
    expect(events).toStrictEqual([
      expect.objectContaining({
        code: null,
        method: "reply_to_email",
        outcome: "accepted",
        statusBucket: "http_2xx",
      }),
    ]);
  });

  it.each([
    [429, "provider_rate_limited"],
    [401, "provider_unauthorized"],
    [403, "provider_unauthorized"],
    [400, "provider_request_invalid"],
    [404, "provider_request_invalid"],
    [422, "provider_request_invalid"],
  ] as const)("rejects HTTP %i as %s", async (status, code) => {
    const { port, requests } = harness(() =>
      jsonResponse({ message: `refused ${mailbox}` }, status),
    );

    await expect(port.replyToEmail(request)).resolves.toStrictEqual({
      code,
      outcome: "rejected",
    });
    expect(requests).toHaveLength(1);
  });

  it.each([
    [408, "provider_timeout"],
    [409, "provider_unavailable"],
    [425, "provider_unavailable"],
    [500, "provider_unavailable"],
    [502, "provider_unavailable"],
    [503, "provider_unavailable"],
  ] as const)(
    "treats HTTP %i as ambiguous %s and never retries",
    async (status, code) => {
      const { port, requests } = harness(() => jsonResponse({}, status));

      await expect(port.replyToEmail(request)).resolves.toStrictEqual({
        code,
        outcome: "ambiguous",
      });
      expect(requests).toHaveLength(1);
    },
  );

  it.each([
    ["an empty object", {}],
    ["a missing thread", { id: emailId, message_id: "m-1" }],
    ["a blank id", { id: " ", thread_id: threadId, message_id: "m-1" }],
    ["a numeric thread", { id: emailId, thread_id: 7, message_id: "m-1" }],
    ["an array", [emailId]],
  ])("treats a 2xx with %s as ambiguous", async (_name, body) => {
    const { port } = harness(() => jsonResponse(body));

    await expect(port.replyToEmail(request)).resolves.toStrictEqual({
      code: "provider_response_malformed",
      outcome: "ambiguous",
    });
  });

  it("treats a 2xx body that is not JSON as ambiguous", async () => {
    const { port } = harness(
      () =>
        new Response("<html>", {
          headers: { "content-type": "application/json" },
          status: 200,
        }),
    );

    await expect(port.replyToEmail(request)).resolves.toStrictEqual({
      code: "provider_response_malformed",
      outcome: "ambiguous",
    });
  });

  it("treats a socket failure as ambiguous", async () => {
    const { port } = harness(() => {
      throw new TypeError("fetch failed");
    });

    await expect(port.replyToEmail(request)).resolves.toStrictEqual({
      code: "provider_unavailable",
      outcome: "ambiguous",
    });
  });

  it("abandons the call at the ten-second deadline as an ambiguous timeout", async () => {
    vi.useFakeTimers();
    const { port, requests } = harness(hangUntilAborted);

    const pending = port.replyToEmail(request);
    await vi.advanceTimersByTimeAsync(replyToEmailDeadlineMs);

    await expect(pending).resolves.toStrictEqual({
      code: "provider_timeout",
      outcome: "ambiguous",
    });
    expect(replyToEmailDeadlineMs).toBe(10_000);
    expect(requests[0]?.signal?.aborted).toBe(true);
  });

  it.each([
    ["a mailbox that is not an address", { eaccount: "not-an-address" }],
    ["a blank body", { bodyText: "   " }],
    ["a blank subject", { subject: "" }],
    ["a reply id that is not a provider id", { replyToUuid: "inbound-1" }],
  ])("refuses %s before any request", async (_name, override) => {
    const { events, port, requests } = harness(() => jsonResponse({}));

    await expect(
      port.replyToEmail({ ...request, ...override }),
    ).resolves.toStrictEqual({
      code: "provider_request_invalid",
      outcome: "rejected",
    });
    expect(requests).toHaveLength(0);
    expect(events[0]?.outcome).toBe("not_dispatched");
  });

  it("carries no address, body, subject or provider text in any outcome or event", async () => {
    const routes: FakeRoute[] = [
      () => jsonResponse({ error: `${mailbox} ${bodyText}` }, 422),
      () => jsonResponse({ error: bodyText }, 503),
      () => jsonResponse({ body: bodyText }),
    ];
    for (const route of routes) {
      const { events, port } = harness(route);
      const outcome = await port.replyToEmail(request);
      const serialized = JSON.stringify({ events, outcome });
      expect(serialized).not.toContain(mailbox);
      expect(serialized).not.toContain("Happy to share");
      expect(serialized).not.toContain("Staff role");
    }
  });
});

describe("listSentReplies", () => {
  const listRequest = Object.freeze({
    createdFrom: new Date("2026-09-17T10:00:00.000Z"),
    createdThrough: new Date("2026-09-17T11:00:00.000Z"),
    cursor: null,
    mailboxAddress: mailbox,
    threadId,
  });

  it("lists one mailbox's sent mail in one thread and window", async () => {
    const { port, requests } = harness(() =>
      jsonResponse({
        items: [
          {
            id: emailId,
            thread_id: threadId,
            eaccount: "Sam@Warp-Talent.example",
            subject: "Re: A Staff role at Warp",
            timestamp_created: "2026-09-17T10:05:00.000Z",
            body: { html: "<p>Happy to share</p>" },
          },
        ],
        next_starting_after: "cursor-2",
      }),
    );

    await expect(port.listSentReplies(listRequest)).resolves.toStrictEqual({
      items: [
        {
          bodyText: "<p>Happy to share</p>",
          createdAt: "2026-09-17T10:05:00.000Z",
          emailId,
          mailboxAddress: mailbox,
          subject: "Re: A Staff role at Warp",
          threadId,
        },
      ],
      nextCursor: "cursor-2",
      outcome: "listed",
    });
    const query = requests[0]?.url.searchParams;
    expect(requests[0]?.method).toBe("GET");
    expect(requests[0]?.url.pathname).toBe("/api/v2/emails");
    expect(query?.get("email_type")).toBe("sent");
    expect(query?.get("eaccount")).toBe(mailbox);
    expect(query?.get("search")).toBe(`thread:${threadId}`);
    expect(query?.get("min_timestamp_created")).toBe(
      "2026-09-17T10:00:00.000Z",
    );
    expect(query?.get("max_timestamp_created")).toBe(
      "2026-09-17T11:00:00.000Z",
    );
    expect(query?.has("campaign_id")).toBe(false);
  });

  it.each([
    ["an HTTP failure", () => jsonResponse({}, 500)],
    ["a rate limit", () => jsonResponse({}, 429)],
    [
      "an unreadable item",
      () =>
        jsonResponse({ items: [{ id: emailId }], next_starting_after: null }),
    ],
    [
      "a socket failure",
      () => {
        throw new TypeError("fetch failed");
      },
    ],
  ] as const)(
    "reports %s as unavailable, never empty",
    async (_name, route) => {
      const { port } = harness(route);

      await expect(port.listSentReplies(listRequest)).resolves.toStrictEqual({
        outcome: "unavailable",
      });
    },
  );

  it("refuses a repeated cursor rather than looping", async () => {
    const { port } = harness(() =>
      jsonResponse({
        items: [
          {
            id: emailId,
            thread_id: threadId,
            eaccount: mailbox,
            subject: "Re: A Staff role at Warp",
            timestamp_created: "2026-09-17T10:05:00.000Z",
            body: { text: "Happy" },
          },
        ],
        next_starting_after: "cursor-1",
      }),
    );

    await expect(
      port.listSentReplies({ ...listRequest, cursor: "cursor-1" }),
    ).resolves.toStrictEqual({ outcome: "unavailable" });
  });
});
