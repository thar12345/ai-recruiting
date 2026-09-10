import { describe, expect, it, vi } from "vitest";
import { createSettingsSendingHealthRepository } from "../src/sending-settings-health-repository.js";

const actor = {
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};

describe("Settings sending health repository", () => {
  it("uses the protected active-pair reader", async () => {
    const execute = vi
      .fn()
      .mockResolvedValue([{ value: { outcome: "unavailable" } }]);
    await expect(
      createSettingsSendingHealthRepository(
        execute,
        () => new Error("unavailable"),
      ).loadSettingsSendingHealth(actor),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(execute.mock.calls[0]?.[0]?.join("?")).toContain(
      "private.load_settings_sending_health(",
    );
  });

  it("fails before SQL for an invalid actor", async () => {
    const execute = vi.fn();
    await expect(
      createSettingsSendingHealthRepository(
        execute,
        () => new Error("unavailable"),
      ).loadSettingsSendingHealth({ ...actor, actorMemberId: "bad" }),
    ).rejects.toThrow("unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});
