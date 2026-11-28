// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (original) => ({
  ...(await original<typeof import("@provena/application")>()),
  sendLinkedInTriageReply: vi.fn(),
}));

import {
  sendLinkedInTriageReply,
  type SendLinkedInTriageReplyResult,
} from "@provena/application";
import { FakeHeyReachReplySender } from "@provena/testkit";

import { recordingPort } from "../test/recording-port";
import {
  createSendLinkedInReply,
  createSweepLinkedInReplies,
  type LinkedInReplyRuntime,
} from "./send-linkedin-reply";

const sendId = "00000000-0000-4000-8000-000000000d01";
const retryAt = "2026-11-24T14:00:00.000Z";
const deferred = {
  outcome: "deferred_budget",
  retryAt,
} as unknown as SendLinkedInTriageReplyResult;
const inngest = () =>
  new Inngest({ id: "send-linkedin-reply-deferral-test", isDev: true });

let provider: FakeHeyReachReplySender;
function runtime(): LinkedInReplyRuntime {
  const store = recordingPort<LinkedInReplyRuntime["store"]>();
  vi.mocked(store.sweepLinkedInTriageReplies).mockResolvedValue({
    outcome: "swept",
  } as never);
  vi.mocked(store.listLinkedInTriageRepliesDue).mockResolvedValue({
    outcome: "listed",
    sends: [{ sendId }],
  } as never);
  return {
    store,
    idempotency: recordingPort<LinkedInReplyRuntime["idempotency"]>(),
    provider,
    workspaceId: "123",
    credentialSha256: "c".repeat(64),
  };
}

beforeEach(() => {
  provider = new FakeHeyReachReplySender();
  vi.mocked(sendLinkedInTriageReply).mockReset().mockResolvedValue(deferred);
});

describe("manual LinkedIn reply over the message budget", () => {
  it("returns deferred_budget without a retry or a HeyReach call", async () => {
    const result = await new InngestTestEngine({
      function: createSendLinkedInReply(inngest(), runtime()),
    }).execute({
      events: [
        {
          name: "provena/linkedin-reply.send.requested.v1",
          data: {
            schemaVersion: 1,
            correlationId: "00000000-0000-4000-8000-000000000d02",
            causationId: null,
            outboxEventId: "00000000-0000-4000-8000-000000000d03",
            companyId: "00000000-0000-4000-8000-000000000d04",
            roleId: "00000000-0000-4000-8000-000000000d05",
            candidacyId: "00000000-0000-4000-8000-000000000d06",
            recordId: sendId,
          },
        },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "deferred_budget", retryAt });
    expect(sendLinkedInTriageReply).toHaveBeenCalledOnce();
    expect(provider.requests).toHaveLength(0);
  });

  it("leaves the deferred reply to the sweep, counted by code only", async () => {
    const result = await new InngestTestEngine({
      function: createSweepLinkedInReplies(inngest(), runtime()),
    }).execute({
      events: [
        { name: "inngest/scheduled.timer", data: { cron: "*/5 * * * *" } },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      swept: { outcome: "swept" },
      redelivered: { outcome: "listed", counts: { deferred_budget: 1 } },
    });
    expect(provider.requests).toHaveLength(0);
  });
});
