import { describe, expect, it, vi } from "vitest";
import { createMailboxSendingHealthRepository } from "../src/sending-mailbox-health-repository.js";

const actor = {
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
describe("mailbox sending health repository", () => {
  it("uses the protected Role reader and parses its explicit refusal", async () => {
    const execute = vi
      .fn()
      .mockResolvedValue([{ value: { outcome: "unavailable" } }]);
    await expect(
      createMailboxSendingHealthRepository(
        execute,
        () => new Error("unavailable"),
      ).loadMailboxSendingBlock(actor, roleId),
    ).resolves.toEqual({ kind: "unavailable" });
    expect(execute.mock.calls[0]?.[0]?.join("?")).toContain(
      "private.load_mailbox_sending_block(",
    );
  });
  it("fails closed before SQL for an invalid actor pair", async () => {
    const execute = vi.fn();
    await expect(
      createMailboxSendingHealthRepository(
        execute,
        () => new Error("unavailable"),
      ).loadMailboxSendingBlock({ ...actor, actorMemberId: "bad" }, roleId),
    ).rejects.toThrow("unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});
