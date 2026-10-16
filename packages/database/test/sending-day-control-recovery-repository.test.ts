import { describe, expect, it, vi } from "vitest";
import { createSendingDayControlRecoveryRepository } from "../src/sending-day-control-recovery-repository.ts";

const id = "00000000-0000-4000-8000-000000000001";

describe("sending day recovery repository", () => {
  it.each([null, id])(
    "preserves exact optional campaign scope %s",
    async (scope) => {
      const execute = vi.fn(async () => [{ requestId: id }]);
      const repository = createSendingDayControlRecoveryRepository(execute);
      await expect(
        repository.listSendingDayControlRecovery(scope, 5),
      ).resolves.toEqual([id]);
      expect(execute.mock.calls[0]?.slice(1)).toEqual([scope, 5]);
    },
  );
  it.each([0, 101, 1.5, NaN])(
    "refuses unbounded discovery %s before SQL",
    async (limit) => {
      const execute = vi.fn();
      await expect(
        createSendingDayControlRecoveryRepository(
          execute,
        ).listSendingDayControlRecovery(null, limit),
      ).rejects.toThrow("sending_day_recovery_invalid_input");
      expect(execute).not.toHaveBeenCalled();
    },
  );
  it("loads only the immutable request identifier and retains controlled outcomes", async () => {
    const value = {
      outcome: "operator_required",
      reasonCode: "recovery_source_unavailable",
    };
    const execute = vi.fn(async () => [{ value }]);
    await expect(
      createSendingDayControlRecoveryRepository(
        execute,
      ).loadSendingDayControlRecovery(id),
    ).resolves.toEqual(value);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([id]);
  });
  it.each([
    { rows: [] },
    { rows: [{ value: null }] },
    { rows: [{ value: {} }, { value: {} }] },
  ])("rejects malformed protected loads", async ({ rows }) => {
    await expect(
      createSendingDayControlRecoveryRepository(
        vi.fn(async () => rows),
      ).loadSendingDayControlRecovery(id),
    ).rejects.toThrow("sending_day_recovery_invalid_result");
  });
  it("rejects excess discovery rows and malformed IDs", async () => {
    await expect(
      createSendingDayControlRecoveryRepository(
        vi.fn(async () => [{ requestId: id }, { requestId: id }]),
      ).listSendingDayControlRecovery(null, 1),
    ).rejects.toThrow("sending_day_recovery_invalid_result");
    await expect(
      createSendingDayControlRecoveryRepository(
        vi.fn(async () => [{ requestId: "wrong" }]),
      ).listSendingDayControlRecovery(null, 1),
    ).rejects.toThrow("sending_day_recovery_invalid_result");
  });
});
