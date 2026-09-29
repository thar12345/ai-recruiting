// @vitest-environment node
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";
import { inngestCheckpoints } from "../test/inngest-checkpoints";
import { createRaisePendingClientChases } from "./raise-pending-client-chases";
function setup(enabled = true) {
  const now = new Date("2026-09-23T12:00:00Z");
  const raisePendingClientChaseTasks = vi
    .fn()
    .mockResolvedValue({ schemaVersion: 1, raisedCount: 2 });
  const fn = createRaisePendingClientChases(
    new Inngest({ id: "synthetic-chases", isDev: true }),
    { raisePendingClientChaseTasks },
    enabled,
    () => now,
  );
  return {
    fn,
    now,
    raisePendingClientChaseTasks,
    run: () =>
      inngestCheckpoints({
        function: fn,
        events: [{ name: "inngest/scheduled.timer", data: {} }],
      }).run(),
  };
}
describe("hourly pending client chases", () => {
  it("declares one hourly serialized sweep", () => {
    expect(setup().fn.opts).toMatchObject({
      id: "raise-pending-client-chases-v1",
      concurrency: 1,
      retries: 3,
      triggers: [{ cron: "0 * * * *" }],
    });
  });
  it("performs no database work while disabled", async () => {
    const test = setup(false);
    expect(await test.run()).toEqual({
      result: { outcome: "disabled", raisedCount: 0 },
      error: undefined,
    });
    expect(test.raisePendingClientChaseTasks).not.toHaveBeenCalled();
  });
  it("passes bounded work and current time to the stored policy, returning no identities", async () => {
    const test = setup();
    expect(await test.run()).toEqual({
      result: { outcome: "completed", raisedCount: 2 },
      error: undefined,
    });
    expect(test.raisePendingClientChaseTasks).toHaveBeenCalledOnce();
    expect(test.raisePendingClientChaseTasks).toHaveBeenCalledWith({
      now: test.now,
      limit: 100,
    });
  });
  it("lets a failed protected sweep retry without claiming it completed", async () => {
    const test = setup();
    test.raisePendingClientChaseTasks.mockRejectedValue(
      new Error("synthetic sweep failed"),
    );
    expect((await test.run()).error).toBeDefined();
  });
});
