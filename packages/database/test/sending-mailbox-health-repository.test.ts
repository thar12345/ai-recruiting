import { describe, expect, it, vi } from "vitest";
import {
  createMailboxHealthEvaluationRepository,
  createMailboxSendingHealthRepository,
} from "../src/sending-mailbox-health-repository.js";

const actor = {
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
describe("mailbox sending health repository", () => {
  it("uses the protected Role reader and returns its raw boundary value", async () => {
    const execute = vi
      .fn()
      .mockResolvedValue([{ value: { outcome: "unavailable" } }]);
    await expect(
      createMailboxSendingHealthRepository(
        execute,
        () => new Error("unavailable"),
      ).loadMailboxSendingBlock(actor, roleId),
    ).resolves.toEqual({ outcome: "unavailable" });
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

describe("mailbox health evaluation repository", () => {
  const inboxId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  it("lists bounded worker candidates and parses a controlled outcome", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce([{ sendingInboxId: inboxId }])
      .mockResolvedValueOnce([
        { value: { outcome: "halted", sendingInboxId: inboxId } },
      ]);
    const repository = createMailboxHealthEvaluationRepository(
      execute,
      () => new Error("unavailable"),
    );

    await expect(
      repository.listMailboxHealthEvaluationCandidates(100),
    ).resolves.toEqual([inboxId]);
    await expect(
      repository.evaluateMailboxHealth(
        inboxId,
        new Date("2026-09-10T12:00:00Z"),
      ),
    ).resolves.toEqual({ outcome: "halted", sendingInboxId: inboxId });
    expect(execute.mock.calls[0]?.[0]?.join("?")).toContain(
      "private.list_mailboxes_for_health_evaluation(",
    );
    expect(execute.mock.calls[1]?.[0]?.join("?")).toContain(
      "private.evaluate_mailbox_health(",
    );
  });

  it("fails closed for unsafe limits, identifiers, dates, and unknown outcomes", async () => {
    const execute = vi
      .fn()
      .mockResolvedValue([
        { value: { outcome: "invented", sendingInboxId: inboxId } },
      ]);
    const repository = createMailboxHealthEvaluationRepository(
      execute,
      () => new Error("unavailable"),
    );
    await expect(
      repository.listMailboxHealthEvaluationCandidates(0),
    ).rejects.toThrow("unavailable");
    await expect(
      repository.evaluateMailboxHealth("bad", new Date()),
    ).rejects.toThrow("unavailable");
    await expect(
      repository.evaluateMailboxHealth(inboxId, new Date("invalid")),
    ).rejects.toThrow("unavailable");
    await expect(
      repository.evaluateMailboxHealth(inboxId, new Date()),
    ).rejects.toThrow("unavailable");
  });
});
