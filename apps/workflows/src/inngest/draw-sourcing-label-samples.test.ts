// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createDrawSourcingLabelSamples,
  drainSourcingLabelSampleDraws,
} from "./draw-sourcing-label-samples";

describe("draw sourcing label samples", () => {
  it("drains bounded worker-only batches and records aggregate telemetry", async () => {
    const now = new Date("2026-10-12T10:41:00Z");
    const drawSourcingLabelSamples = vi
      .fn()
      .mockResolvedValueOnce({ runsDrawn: 25, samplesDrawn: 300 })
      .mockResolvedValueOnce({ runsDrawn: 25, samplesDrawn: 290 })
      .mockResolvedValueOnce({ runsDrawn: 4, samplesDrawn: 41 });
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    const fn = createDrawSourcingLabelSamples(
      new Inngest({ id: "label-sample-draw-test", isDev: true }),
      { drawSourcingLabelSamples },
      () => now,
      { record: (fields) => telemetry.push(fields) },
      () => 0,
    );

    expect(fn.opts).toMatchObject({
      concurrency: 1,
      id: "draw-sourcing-label-samples-v1",
      retries: 5,
      triggers: [{ cron: "41 * * * *" }],
    });

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "41 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      batches: 3,
      drained: true,
      runsDrawn: 54,
      samplesDrawn: 631,
    });
    expect(drawSourcingLabelSamples).toHaveBeenCalledTimes(3);
    expect(drawSourcingLabelSamples).toHaveBeenNthCalledWith(1, {
      batchSize: 25,
      now,
      perKind: 5,
    });
    expect(telemetry).toEqual([
      {
        batches: 3,
        drained: true,
        event: "sourcing_label_sample_draw",
        runsDrawn: 54,
        safetyCapReached: false,
        samplesDrawn: 631,
      },
    ]);
  });

  it("stops at the deadline and reports remaining backlog", async () => {
    const drawSourcingLabelSamples = vi
      .fn()
      .mockResolvedValue({ runsDrawn: 25, samplesDrawn: 300 });
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    let tick = 0;
    const fn = createDrawSourcingLabelSamples(
      new Inngest({ id: "label-sample-draw-deadline-test", isDev: true }),
      { drawSourcingLabelSamples },
      () => new Date("2026-10-12T10:41:00Z"),
      { record: (fields) => telemetry.push(fields) },
      () => (tick++ === 0 ? 0 : 20_001),
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "41 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    expect(result.result).toEqual({
      batches: 0,
      drained: false,
      runsDrawn: 0,
      samplesDrawn: 0,
    });
    expect(drawSourcingLabelSamples).not.toHaveBeenCalled();
    expect(telemetry[0]).toMatchObject({
      drained: false,
      safetyCapReached: true,
    });
  });

  it("bounds a continuously full backlog and reports the safety cap", async () => {
    const drawSourcingLabelSamples = vi
      .fn()
      .mockResolvedValue({ runsDrawn: 25, samplesDrawn: 300 });
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    await expect(
      drainSourcingLabelSampleDraws(
        { drawSourcingLabelSamples },
        new Date("2026-10-12T10:41:00Z"),
        { record: (fields) => telemetry.push(fields) },
        () => 0,
      ),
    ).resolves.toEqual({
      batches: 40,
      drained: false,
      runsDrawn: 1000,
      samplesDrawn: 12_000,
    });
    expect(drawSourcingLabelSamples).toHaveBeenCalledTimes(40);
    expect(telemetry[0]).toMatchObject({ safetyCapReached: true });
  });

  it("surfaces a failing door so Inngest retries the step", async () => {
    const drawSourcingLabelSamples = vi
      .fn()
      .mockRejectedValue(new Error("The runtime database is unavailable."));
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    await expect(
      drainSourcingLabelSampleDraws(
        { drawSourcingLabelSamples },
        new Date("2026-10-12T10:41:00Z"),
        { record: (fields) => telemetry.push(fields) },
        () => 0,
      ),
    ).rejects.toThrow("The runtime database is unavailable.");
    expect(telemetry).toEqual([]);
  });
});
