import { describe, expect, it, vi } from "vitest";

import {
  createFakeSlackPort,
  postInterestedReplyAlert,
  triageThreadUrl,
  type InterestedReplyAlertClaim,
  type InterestedReplyAlertContent,
  type InterestedReplyAlertPorts,
  type InterestedReplyAlertStorePort,
  type SlackPort,
} from "../../src/index.ts";

const ids = {
  claim: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  conversation: "44444444-4444-4444-8444-444444444444",
  notification: "55555555-5555-4555-8555-555555555555",
};
const channelId = "C0INTERNAL1";

const content: InterestedReplyAlertContent = {
  conversationId: ids.conversation,
  candidateName: "Synthetic Candidate",
  linkedinUrl: "https://linkedin.com/in/synthetic-candidate",
  companyName: "Synthetic Company",
  roleTitle: "Synthetic Role",
  step: { position: 2, count: 3 },
  replyBody: "Yes, happy to talk.",
};

function rig(
  claim: InterestedReplyAlertClaim = {
    outcome: "claimed",
    attemptNumber: 1,
    content,
  },
  options: Readonly<{
    slack?: SlackPort;
    channelId?: string | null;
  }> = {},
) {
  const store = {
    claimInterestedReplyAlert: vi.fn(async () => claim),
    settleInterestedReplyAlert: vi.fn(async () => ({
      outcome: "settled" as const,
    })),
    deadLetterInterestedReplyAlert: vi.fn(),
    listInterestedReplyAlertsToResume: vi.fn(),
  } satisfies InterestedReplyAlertStorePort;
  const slack = createFakeSlackPort();
  const compose = vi.fn(() => ({ text: "fallback", blocks: [] }));
  const ports: InterestedReplyAlertPorts = {
    store,
    slack: options.slack ?? slack,
    compose,
    channelId: options.channelId === undefined ? channelId : options.channelId,
    appOrigin: "https://app.example.test",
    claimToken: () => ids.claim,
  };
  return { store, slack, compose, ports };
}

describe("postInterestedReplyAlert", () => {
  it("posts once to the configured channel with a Triage link and records the message", async () => {
    const r = rig();
    await expect(
      postInterestedReplyAlert(r.ports, ids.notification),
    ).resolves.toEqual({ outcome: "posted", reasonCode: null });

    expect(r.store.claimInterestedReplyAlert).toHaveBeenCalledWith({
      notificationId: ids.notification,
      channelId,
      claimToken: ids.claim,
      leaseSeconds: 120,
    });
    expect(r.compose).toHaveBeenCalledWith(
      content,
      `https://app.example.test/triage?thread=${ids.conversation}`,
    );
    const posts = r.slack.calls.filter((call) => call.method === "postMessage");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.input).toMatchObject({ channelId, plainText: true });
    expect(r.store.settleInterestedReplyAlert).toHaveBeenCalledWith({
      notificationId: ids.notification,
      claimToken: ids.claim,
      outcome: "posted",
      errorCode: null,
      slackMessageTs: "1700000000.000001",
      retryAfterSeconds: null,
    });
  });

  it.each([
    ["skipped", "channel_not_configured"],
    ["refused", "client_channel_refused"],
    ["dead_lettered", "attempts_exhausted"],
  ] as const)(
    "never reaches Slack when the claim settles the alert %s",
    async (outcome, reasonCode) => {
      const r = rig({ outcome, reasonCode });
      await expect(
        postInterestedReplyAlert(r.ports, ids.notification),
      ).resolves.toEqual({ outcome, reasonCode });
      expect(r.slack.calls).toEqual([]);
      expect(r.compose).not.toHaveBeenCalled();
      expect(r.store.settleInterestedReplyAlert).not.toHaveBeenCalled();
    },
  );

  it("asks the claim to skip when no channel is configured", async () => {
    const r = rig(
      { outcome: "skipped", reasonCode: "channel_not_configured" },
      { channelId: null },
    );
    await postInterestedReplyAlert(r.ports, ids.notification);
    expect(r.store.claimInterestedReplyAlert).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: null }),
    );
    expect(r.slack.calls).toEqual([]);
  });

  it.each([
    [{ outcome: "settled" } as const, "settled"],
    [{ outcome: "not_found" } as const, "not_found"],
  ])("a replayed or unknown alert posts nothing", async (claim, outcome) => {
    const r = rig(claim);
    await expect(
      postInterestedReplyAlert(r.ports, ids.notification),
    ).resolves.toEqual({ outcome, reasonCode: null });
    expect(r.slack.calls).toEqual([]);
  });

  it("waits out another worker's live lease", async () => {
    const retryAt = "2026-10-30T12:02:00.000Z";
    const r = rig({ outcome: "busy", retryAt });
    await expect(
      postInterestedReplyAlert(r.ports, ids.notification),
    ).resolves.toEqual({ outcome: "busy", reasonCode: null, retryAt });
    expect(r.slack.calls).toEqual([]);
  });

  it("releases the alert for retry on a Slack error, honouring Retry-After", async () => {
    const slack = createFakeSlackPort({
      postMessage: { ok: false, error: "ratelimited", retryAfterSeconds: 30 },
    });
    const r = rig(undefined, { slack });
    await expect(
      postInterestedReplyAlert(r.ports, ids.notification),
    ).resolves.toEqual({
      outcome: "retry",
      reasonCode: "ratelimited",
      retryAfterSeconds: 30,
    });
    expect(r.store.settleInterestedReplyAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "retry",
        errorCode: "ratelimited",
        retryAfterSeconds: 30,
      }),
    );
  });

  it("records a code, never Slack's free text, for an unexpected error", async () => {
    const slack = createFakeSlackPort({
      postMessage: { ok: false, error: "Something about Synthetic Candidate" },
    });
    const r = rig(undefined, { slack });
    const result = await postInterestedReplyAlert(r.ports, ids.notification);
    expect(result).toMatchObject({
      outcome: "retry",
      reasonCode: "provider_error",
    });
    expect(
      JSON.stringify(r.store.settleInterestedReplyAlert.mock.calls),
    ).not.toContain("Synthetic");
  });

  it("retries a transport failure, accepting that Slack may already have posted", async () => {
    const fake = createFakeSlackPort();
    const slack: SlackPort = {
      ...fake,
      postMessage: async () => {
        throw new Error("socket hang up");
      },
    };
    const r = rig(undefined, { slack });
    await expect(
      postInterestedReplyAlert(r.ports, ids.notification),
    ).resolves.toEqual({
      outcome: "retry",
      reasonCode: "transport_failed",
      retryAfterSeconds: 60,
    });
    expect(r.store.settleInterestedReplyAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "retry",
        errorCode: "transport_failed",
        retryAfterSeconds: 60,
      }),
    );
  });

  it("doubles the wait per attempt when Slack names none, up to an hour", async () => {
    const waits: (number | undefined)[] = [];
    for (const attemptNumber of [1, 2, 3, 6, 7, 20]) {
      const slack = createFakeSlackPort({
        postMessage: { ok: false, error: "internal_error" },
      });
      const r = rig({ outcome: "claimed", attemptNumber, content }, { slack });
      const result = await postInterestedReplyAlert(r.ports, ids.notification);
      waits.push(result.retryAfterSeconds);
    }
    expect(waits).toEqual([60, 120, 240, 1920, 3600, 3600]);
  });

  it("skips without retrying when the bot token is not configured", async () => {
    const slack = createFakeSlackPort({
      postMessage: { ok: false, error: "provider_not_configured" },
    });
    const r = rig(undefined, { slack });
    await expect(
      postInterestedReplyAlert(r.ports, ids.notification),
    ).resolves.toEqual({
      outcome: "skipped",
      reasonCode: "provider_not_configured",
    });
    expect(r.store.settleInterestedReplyAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "skipped",
        errorCode: "provider_not_configured",
      }),
    );
  });
});

describe("triageThreadUrl", () => {
  it("opens the thread on the Triage page of the configured origin", () => {
    expect(triageThreadUrl("http://127.0.0.1:3000", ids.conversation)).toBe(
      `http://127.0.0.1:3000/triage?thread=${ids.conversation}`,
    );
  });
});
