import { describe, expect, it, vi } from "vitest";
import {
  loadMailboxSendingBlock,
  parseMailboxSendingBlock,
} from "../src/index.js";

const actor = {
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const loaded = {
  outcome: "loaded",
  generatedAt: "2026-09-10T12:00:00Z",
  roleId,
  mailboxes: [
    {
      sendingInboxId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      email: "sender@example.test",
      today: { kind: "unknown" },
      sevenDay: { kind: "unknown" },
      allTime: { kind: "measured", sent: 100, bounced: 1, bounceRate: 0.01 },
      complaints: { kind: "unavailable", reason: "capability_unavailable" },
      halt: { kind: "none" },
      waitingCandidateCount: 2,
      bounceRateThreshold: 0.02,
      minimumWindowSends: 50,
    },
  ],
};

describe("mailbox sending health", () => {
  it("preserves unknown calendar coverage and unavailable complaints", () => {
    const result = parseMailboxSendingBlock(loaded);
    expect(result).toMatchObject({
      kind: "available",
      mailboxes: [
        {
          today: { kind: "unknown" },
          sevenDay: { kind: "unknown" },
          complaints: { kind: "unavailable", reason: "capability_unavailable" },
        },
      ],
    });
  });
  it("fails closed for malformed rates and invalid Role identifiers", async () => {
    expect(() =>
      parseMailboxSendingBlock({
        ...loaded,
        mailboxes: [
          {
            ...loaded.mailboxes[0],
            allTime: { kind: "measured", sent: 2, bounced: 3, bounceRate: 1.5 },
          },
        ],
      }),
    ).toThrow("Invalid mailbox health result.");
    const read = vi.fn();
    await expect(
      loadMailboxSendingBlock(
        { loadMailboxSendingBlock: read },
        actor,
        "not-a-role",
      ),
    ).resolves.toEqual({ kind: "unavailable" });
    expect(read).not.toHaveBeenCalled();
  });
});
