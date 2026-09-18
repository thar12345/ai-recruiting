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
