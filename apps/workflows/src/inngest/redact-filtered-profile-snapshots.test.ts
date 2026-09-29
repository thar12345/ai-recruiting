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
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    const fn = createRedactFilteredProfileSnapshots(
      new Inngest({ id: "filtered-profile-redaction-test", isDev: true }),
      { redactExpiredFilteredProfileSnapshots },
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
      batches: 3,
      drained: true,
      redacted: 517,
    });
    expect(redactExpiredFilteredProfileSnapshots).toHaveBeenCalledTimes(3);
    expect(redactExpiredFilteredProfileSnapshots).toHaveBeenNthCalledWith(1, {
      batchSize: 250,
      now,
    });
    expect(telemetry).toEqual([
      {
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
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    let tick = 0;
    const fn = createRedactFilteredProfileSnapshots(
      new Inngest({
        id: "filtered-profile-redaction-deadline-test",
        isDev: true,
      }),
      { redactExpiredFilteredProfileSnapshots },
      () => new Date("2026-10-10T10:23:00Z"),
      { record: (fields) => telemetry.push(fields) },
      () => (tick++ === 0 ? 0 : 20_001),
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "23 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    expect(result.result).toEqual({
      batches: 0,
      drained: false,
      redacted: 0,
    });
    expect(telemetry[0]).toMatchObject({
      drained: false,
      safetyCapReached: true,
    });
  });

  it("bounds a continuously full backlog and reports the safety cap", async () => {
    const redactExpiredFilteredProfileSnapshots = vi
      .fn()
      .mockResolvedValue(250);
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    await expect(
      drainExpiredFilteredProfileSnapshots(
        { redactExpiredFilteredProfileSnapshots },
        new Date("2026-10-10T10:23:00Z"),
        { record: (fields) => telemetry.push(fields) },
        () => 0,
      ),
    ).resolves.toEqual({
      batches: 40,
      drained: false,
      redacted: 10_000,
    });
    expect(redactExpiredFilteredProfileSnapshots).toHaveBeenCalledTimes(40);
    expect(telemetry[0]).toMatchObject({
      safetyCapReached: true,
    });
  });
});
