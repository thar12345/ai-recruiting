import { describe, expect, it, vi } from "vitest";
import {
  loadSettingsSendingHealth,
  parseSettingsSendingHealth,
} from "../src/index.js";

const actor = {
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const value = {
  outcome: "loaded",
  generatedAt: "2026-09-10T12:00:00Z",
  operatorAttentionCount: 2,
  today: {
    kind: "measured",
    allowance: 30,
    carriedOver: 1,
    mailboxCount: 1,
    over: false,
    released: 14,
    sent: 12,
  },
  mailboxes: [
    {
      roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      sendingInboxId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      email: "sender@example.test",
      today: { kind: "unknown" },
      sevenDay: { kind: "unknown" },
      allTime: { kind: "measured", sent: 100, bounced: 1, bounceRate: 0.01 },
      complaints: { kind: "unavailable", reason: "capability_unavailable" },
      halt: { kind: "none" },
      waitingCandidateCount: 0,
      bounceRateThreshold: 0.02,
      complaintRateThreshold: 0.001,
      minimumWindowSends: 50,
    },
  ],
};

describe("Settings sending health", () => {
  it("parses measured totals without inventing unknown mailbox coverage", () => {
    expect(parseSettingsSendingHealth(value)).toMatchObject({
      kind: "available",
      operatorAttentionCount: 2,
      today: { kind: "measured", released: 14, sent: 12 },
      mailboxes: [
        { sevenDay: { kind: "unknown" }, complaintRateThreshold: 0.001 },
      ],
    });
  });

  it("fails closed for an incomplete or unsafe result", () => {
    expect(() =>
      parseSettingsSendingHealth({ ...value, operatorAttentionCount: -1 }),
    ).toThrow();
    expect(() =>
      parseSettingsSendingHealth({ ...value, today: { kind: "measured" } }),
    ).toThrow();
  });

  it("delegates the active-pair read and preserves unavailable", async () => {
    const read = vi.fn().mockResolvedValue({ outcome: "unavailable" });
    await expect(
      loadSettingsSendingHealth({ loadSettingsSendingHealth: read }, actor),
    ).resolves.toEqual({ kind: "unavailable" });
    expect(read).toHaveBeenCalledWith(actor);
  });
});
