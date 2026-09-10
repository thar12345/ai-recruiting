import { describe, expect, it, vi } from "vitest";

import {
  isSendingConnectionProvider,
  loadSendingConnectionSummary,
  sendingConnectionProviders,
  type ConnectionSummary,
  type OutreachActor,
  type SendingConnectionPort,
} from "../src/index.js";

const actor: OutreachActor = Object.freeze({
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
});

const summary: ConnectionSummary = Object.freeze({
  globalUnmatchedReplyCount: 4,
  lastErrorCode: null,
  lastHealthCheckAt: new Date("2026-09-04T12:00:00.000Z"),
  mailboxes: Object.freeze({
    failed: 0,
    notStarted: 1,
    paused: 0,
    ready: 2,
    warming: 3,
  }),
  provider: "instantly",
  status: "connected",
  webhookState: "lagging",
});

function port(
  result: ConnectionSummary | null = summary,
): SendingConnectionPort & {
  loadSendingConnectionSummary: ReturnType<typeof vi.fn>;
} {
  return {
    loadSendingConnectionSummary: vi.fn().mockResolvedValue(result),
  };
}

describe("loadSendingConnectionSummary", () => {
  it("reads the stored summary for a provider Provena connects to", async () => {
    const dependency = port();

    await expect(
      loadSendingConnectionSummary(dependency, actor, "instantly"),
    ).resolves.toBe(summary);
    expect(dependency.loadSendingConnectionSummary).toHaveBeenCalledWith(
      actor,
      "instantly",
    );
  });

  it("reads nothing for a provider with no global connection", async () => {
    const dependency = port();

    await expect(
      loadSendingConnectionSummary(dependency, actor, "heyreach"),
    ).resolves.toBeNull();
    await expect(
      loadSendingConnectionSummary(dependency, actor, "slack"),
    ).resolves.toBeNull();
    expect(dependency.loadSendingConnectionSummary).not.toHaveBeenCalled();
  });

  it("passes on the absence a database refusal reports", async () => {
    await expect(
      loadSendingConnectionSummary(port(null), actor, "instantly"),
    ).resolves.toBeNull();
  });
});

describe("isSendingConnectionProvider", () => {
  it("admits exactly the providers Provena keeps a connection for", () => {
    expect(sendingConnectionProviders).toStrictEqual(["instantly"]);
    expect(isSendingConnectionProvider("instantly")).toBe(true);
    expect(isSendingConnectionProvider("Instantly")).toBe(false);
    expect(isSendingConnectionProvider("")).toBe(false);
  });
});
