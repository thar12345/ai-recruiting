// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createRedactFilteredProfileSnapshots,
  drainExpiredFilteredProfileSnapshots,
} from "./redact-filtered-profile-snapshots";

describe("redact filtered sourcing profile snapshots", () => {
  it("drains bounded worker-only batches and records aggregate telemetry", async () => {
    const now = new Date("2026-10-10T10:23:00Z");
    const redactExpiredFilteredProfileSnapshots = vi
      .fn()
      .mockResolvedValueOnce(250)
      .mockResolvedValueOnce(250)
      .mockResolvedValueOnce(17);
    const redactExpiredAutonomousRejectProfiles = vi
      .fn()
      .mockResolvedValueOnce(250)
      .mockResolvedValueOnce(4);
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    const fn = createRedactFilteredProfileSnapshots(
      new Inngest({ id: "filtered-profile-redaction-test", isDev: true }),
      {
        redactExpiredAutonomousRejectProfiles,
        redactExpiredFilteredProfileSnapshots,
      },
      () => now,
      { record: (fields) => telemetry.push(fields) },
      () => 0,
    );

    expect(fn.opts).toMatchObject({
      concurrency: 1,
      id: "redact-filtered-profile-snapshots-v1",
      retries: 5,
      triggers: [{ cron: "23 * * * *" }],
    });

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "23 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      autonomous: { batches: 2, drained: true, redacted: 254 },
      batches: 3,
      drained: true,
      redacted: 517,
    });
    expect(redactExpiredFilteredProfileSnapshots).toHaveBeenCalledTimes(3);
    expect(redactExpiredAutonomousRejectProfiles).toHaveBeenCalledTimes(2);
    expect(redactExpiredAutonomousRejectProfiles).toHaveBeenNthCalledWith(1, {
      batchSize: 250,
      now,
    });
    expect(redactExpiredFilteredProfileSnapshots).toHaveBeenNthCalledWith(1, {
      batchSize: 250,
      now,
    });
    expect(telemetry).toEqual([
      {
        autonomousBatches: 2,
        autonomousDrained: true,
        autonomousRedacted: 254,
        batches: 3,
        drained: true,
        event: "sourcing_filtered_profile_redaction",
        redacted: 517,
        safetyCapReached: false,
      },
    ]);
  });

  it("stops at the deadline and reports remaining backlog", async () => {
    const redactExpiredFilteredProfileSnapshots = vi
      .fn()
      .mockResolvedValue(250);
    const redactExpiredAutonomousRejectProfiles = vi
      .fn()
      .mockResolvedValue(250);
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    let tick = 0;
    const fn = createRedactFilteredProfileSnapshots(
      new Inngest({
        id: "filtered-profile-redaction-deadline-test",
        isDev: true,
      }),
      {
        redactExpiredAutonomousRejectProfiles,
        redactExpiredFilteredProfileSnapshots,
      },
      () => new Date("2026-10-10T10:23:00Z"),
      { record: (fields) => telemetry.push(fields) },
      // Each door reads the clock to start its window and again to test it.
      () => (tick++ % 2 === 0 ? 0 : 20_001),
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "23 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    expect(result.result).toEqual({
      autonomous: { batches: 0, drained: false, redacted: 0 },
      batches: 0,
      drained: false,
      redacted: 0,
    });
    expect(redactExpiredAutonomousRejectProfiles).not.toHaveBeenCalled();
    expect(telemetry[0]).toMatchObject({
      autonomousDrained: false,
      drained: false,
      safetyCapReached: true,
    });
  });

  it("bounds a continuously full backlog and reports the safety cap", async () => {
    const redactExpiredFilteredProfileSnapshots = vi
      .fn()
      .mockResolvedValue(250);
    const redactExpiredAutonomousRejectProfiles = vi
      .fn()
      .mockResolvedValue(250);
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    await expect(
      drainExpiredFilteredProfileSnapshots(
        {
          redactExpiredAutonomousRejectProfiles,
          redactExpiredFilteredProfileSnapshots,
        },
        new Date("2026-10-10T10:23:00Z"),
        { record: (fields) => telemetry.push(fields) },
        () => 0,
      ),
    ).resolves.toEqual({
      autonomous: { batches: 40, drained: false, redacted: 10_000 },
      batches: 40,
      drained: false,
      redacted: 10_000,
    });
    expect(redactExpiredFilteredProfileSnapshots).toHaveBeenCalledTimes(40);
    expect(redactExpiredAutonomousRejectProfiles).toHaveBeenCalledTimes(40);
    expect(telemetry[0]).toMatchObject({
      safetyCapReached: true,
    });
  });

  it("gives the second door its own window when the first has a full backlog", async () => {
    const redactExpiredFilteredProfileSnapshots = vi
      .fn()
      .mockResolvedValue(250);
    const redactExpiredAutonomousRejectProfiles = vi.fn().mockResolvedValue(3);
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    await expect(
      drainExpiredFilteredProfileSnapshots(
        {
          redactExpiredAutonomousRejectProfiles,
          redactExpiredFilteredProfileSnapshots,
        },
        new Date("2026-10-10T10:23:00Z"),
        { record: (fields) => telemetry.push(fields) },
        () => 0,
      ),
    ).resolves.toMatchObject({
      autonomous: { batches: 1, drained: true, redacted: 3 },
      drained: false,
    });
    expect(telemetry[0]).toMatchObject({
      autonomousDrained: true,
      safetyCapReached: true,
    });
  });

  it("fails the step when the second door fails, and never records telemetry for a partial run", async () => {
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    await expect(
      drainExpiredFilteredProfileSnapshots(
        {
          redactExpiredAutonomousRejectProfiles: vi
            .fn()
            .mockRejectedValue(new Error("database unavailable")),
          redactExpiredFilteredProfileSnapshots: vi.fn().mockResolvedValue(0),
        },
        new Date("2026-10-10T10:23:00Z"),
        { record: (fields) => telemetry.push(fields) },
        () => 0,
      ),
    ).rejects.toThrow("database unavailable");
    expect(telemetry).toEqual([]);
  });
});
