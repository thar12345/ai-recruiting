import { describe, expect, it, vi } from "vitest";
import { createPendingSendingDayCommandsRepository } from "../src/sending-pending-day-commands-repository.ts";
const id = "11100000-0000-4000-8000-000000000001";
const envelope = {
  schemaVersion: 1,
  outboxEventId: id,
  recordId: id,
  companyId: id,
  roleId: id,
  candidacyId: null,
  causationId: null,
  correlationId: id,
};
describe("pending day command discovery", () => {
  it("preserves the original envelope and closed transition kind", async () => {
    const execute = vi.fn(async () => [{ transitionKind: "resume", envelope }]);
    await expect(
      createPendingSendingDayCommandsRepository(
        execute,
      ).listPendingSendingDayCommands(5),
    ).resolves.toEqual([{ transitionKind: "resume", envelope }]);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([5]);
  });
  it.each([0, 101, 1.5, NaN])(
    "rejects invalid limit %s before SQL",
    async (limit) => {
      const execute = vi.fn();
      await expect(
        createPendingSendingDayCommandsRepository(
          execute,
        ).listPendingSendingDayCommands(limit),
      ).rejects.toThrow("pending_day_commands_invalid_limit");
      expect(execute).not.toHaveBeenCalled();
    },
  );
  it.each([
    null,
    [{}],
    [{ transitionKind: "authorize_day", envelope }],
    [
      {
        transitionKind: "resume",
        envelope: { ...envelope, outboxEventId: null },
      },
    ],
  ])("rejects malformed protected discovery", async (value) => {
    await expect(
      createPendingSendingDayCommandsRepository(
        async () => value,
      ).listPendingSendingDayCommands(5),
    ).rejects.toThrow("pending_day_commands_invalid_result");
  });
});
