// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import { landingSearchNotifyRequestedEventName } from "@provena/contracts";

import { createNotifyLandingSearchRequest } from "./notify-landing-search-request";

const requestId = "00000000-0000-4000-8000-000000000411";
const claimToken = "00000000-0000-4000-8000-000000000412";
const event = {
  name: landingSearchNotifyRequestedEventName,
  data: {
    candidacyId: null,
    causationId: null,
    companyId: null,
    correlationId: requestId,
    outboxEventId: claimToken,
    recordId: requestId,
    roleId: null,
    schemaVersion: 1,
  },
};

function rig(channelId: string | null = "C0SYNTHETIC") {
  const store = {
    claimLandingSearchRequest: vi.fn().mockResolvedValue({
      requestId,
      request: {
        name: "Alex Example",
        email: "alex@example.test",
        company: "Example Inc.",
        website: "",
        role: "Engineer",
        stage: "Series A",
        timing: "As soon as possible",
        location: "",
        notes: "<!channel> Synthetic text",
      },
    }),
    settleLandingSearchRequest: vi.fn().mockResolvedValue("settled"),
  };
  const slack = {
    getChannelInfo: vi.fn().mockResolvedValue({
      ok: true,
      value: { isPrivate: true, isArchived: false, isExtShared: false },
    }),
    postMessage: vi
      .fn()
      .mockResolvedValue({ ok: true, value: { ts: "12345.11" } }),
  };
  const fn = createNotifyLandingSearchRequest(
    new Inngest({ id: "test", isDev: true }),
    {
      store,
      slack,
      channelId,
      claimToken: () => claimToken,
    },
  );
  const run = () =>
    new InngestTestEngine({ function: fn }).execute({
      events: [event],
      transformCtx: mockCtx,
    });
  return { store, slack, fn, run };
}

describe("landing search Slack delivery", () => {
  it.each([
    [{ email: "signup@example.test" }, "Email: signup@example.test"],
    [
      { name: "Alex Example", email: "signup@example.test" },
      "Name: Alex Example\nEmail: signup@example.test",
    ],
    [
      { email: "signup@example.test", website: "https://example.test" },
      "Email: signup@example.test\nCompany website: https://example.test",
    ],
  ])(
    "formats only the details supplied for a waitlist signup",
    async (request, fields) => {
      const { store, slack, run } = rig();
      store.claimLandingSearchRequest.mockResolvedValue({ requestId, request });
      expect((await run()).result).toEqual({ outcome: "posted" });
      expect(slack.postMessage).toHaveBeenCalledExactlyOnceWith({
        channelId: "C0SYNTHETIC",
        plainText: true,
        text: `New Provena waitlist signup\n${fields}\nRequest ID: ${requestId}`,
      });
    },
  );

  it("posts only inside the claimed step and returns an outcome without contact data", async () => {
    const { store, slack, run } = rig();
    expect((await run()).result).toEqual({ outcome: "posted" });
    expect(store.claimLandingSearchRequest).toHaveBeenCalledWith(
      requestId,
      claimToken,
      "C0SYNTHETIC",
    );
    expect(slack.postMessage).toHaveBeenCalledExactlyOnceWith({
      channelId: "C0SYNTHETIC",
      plainText: true,
      text: expect.stringContaining("alex@example.test"),
    });
    expect(store.settleLandingSearchRequest).toHaveBeenCalledWith(
      requestId,
      claimToken,
      "posted",
      "12345.11",
      undefined,
    );
  });

  it("keeps requests in the queue when Slack has no destination", async () => {
    const { store, slack, run } = rig(null);
    expect((await run()).result).toEqual({ outcome: "idle" });
    expect(store.claimLandingSearchRequest).not.toHaveBeenCalled();
    expect(slack.postMessage).not.toHaveBeenCalled();
  });

  it("refuses a shared channel before posting", async () => {
    const { slack, run } = rig();
    slack.getChannelInfo.mockResolvedValue({
      ok: true,
      value: { isPrivate: true, isArchived: false, isExtShared: true },
    });
    expect((await run()).result).toEqual({ outcome: "blocked" });
    expect(slack.postMessage).not.toHaveBeenCalled();
  });

  it("retries rate limits but settles transport failures as uncertain", async () => {
    const limited = rig();
    limited.slack.postMessage.mockResolvedValue({
      ok: false,
      error: "ratelimited",
      retryAfterSeconds: 120,
    });
    expect((await limited.run()).result).toEqual({ outcome: "retry" });
    expect(limited.store.settleLandingSearchRequest).toHaveBeenCalledWith(
      requestId,
      claimToken,
      "retry",
      undefined,
      120,
    );

    const lost = rig();
    lost.slack.postMessage.mockRejectedValue(
      new Error("synthetic transport failure"),
    );
    expect((await lost.run()).result).toEqual({ outcome: "uncertain" });
    expect(lost.store.settleLandingSearchRequest).toHaveBeenCalledWith(
      requestId,
      claimToken,
      "uncertain",
      undefined,
      undefined,
    );
  });
});
