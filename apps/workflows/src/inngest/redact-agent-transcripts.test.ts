// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import {
  assertNoPersonalData,
  syntheticPersonalDataValues,
} from "@provena/testkit";

vi.mock("server-only", () => ({}));

import {
  createRedactAgentTranscripts,
  drainExpiredAgentTranscripts,
} from "./redact-agent-transcripts";

const now = new Date("2026-11-13T04:37:00Z");
const counts = (toolCallsRedacted: number, providerStatesCleared: number) => ({
  providerStatesCleared,
  toolCallsRedacted,
});

describe("redact agent transcripts", () => {
  it("is a daily single-flight sweep with retries", () => {
    const fn = createRedactAgentTranscripts(
      new Inngest({
        id: "agent-transcript-redaction-options-test",
        isDev: true,
      }),
      { redactExpiredAgentTranscripts: vi.fn() },
    );
    expect(fn.opts).toMatchObject({
      concurrency: 1,
      id: "redact-agent-transcripts-v1",
      name: "Redact expired agent chat tool results",
      retries: 5,
      triggers: [{ cron: "37 4 * * *" }],
    });
  });

  it("drains bounded worker-only batches and records aggregate telemetry", async () => {
    const redactExpiredAgentTranscripts = vi
      .fn()
      .mockResolvedValueOnce(counts(250, 250))
      .mockResolvedValueOnce(counts(250, 12))
      .mockResolvedValueOnce(counts(17, 40));
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    const fn = createRedactAgentTranscripts(
      new Inngest({ id: "agent-transcript-redaction-test", isDev: true }),
      { redactExpiredAgentTranscripts },
      () => now,
      { record: (fields) => telemetry.push(fields) },
      () => 0,
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "37 4 * * *" }, name: "inngest/scheduled.timer" },
      ],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      batches: 3,
      drained: true,
      providerStatesCleared: 302,
      toolCallsRedacted: 517,
    });
    expect(redactExpiredAgentTranscripts).toHaveBeenCalledTimes(3);
    expect(redactExpiredAgentTranscripts).toHaveBeenNthCalledWith(1, {
      batchSize: 250,
      now,
    });
    expect(telemetry).toEqual([
      {
        batches: 3,
        drained: true,
        event: "agent_transcript_redaction",
        providerStatesCleared: 302,
        safetyCapReached: false,
        toolCallsRedacted: 517,
      },
    ]);
  });

  it("keeps draining while either kind fills a batch", async () => {
    const redactExpiredAgentTranscripts = vi
      .fn()
      .mockResolvedValueOnce(counts(0, 250))
      .mockResolvedValueOnce(counts(250, 0))
      .mockResolvedValueOnce(counts(249, 249));
    await expect(
      drainExpiredAgentTranscripts(
        { redactExpiredAgentTranscripts },
        now,
        { record: () => undefined },
        () => 0,
      ),
    ).resolves.toEqual({
      batches: 3,
      drained: true,
      providerStatesCleared: 499,
      toolCallsRedacted: 499,
    });
  });

  it("finds an empty backlog in one batch", async () => {
    const redactExpiredAgentTranscripts = vi
      .fn()
      .mockResolvedValue(counts(0, 0));
    await expect(
      drainExpiredAgentTranscripts(
        { redactExpiredAgentTranscripts },
        now,
        { record: () => undefined },
        () => 0,
      ),
    ).resolves.toEqual({
      batches: 1,
      drained: true,
      providerStatesCleared: 0,
      toolCallsRedacted: 0,
    });
  });

  it("stops at the deadline and reports the remaining backlog", async () => {
    const redactExpiredAgentTranscripts = vi
      .fn()
      .mockResolvedValue(counts(250, 250));
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    let tick = 0;
    const fn = createRedactAgentTranscripts(
      new Inngest({
        id: "agent-transcript-redaction-deadline-test",
        isDev: true,
      }),
      { redactExpiredAgentTranscripts },
      () => now,
      { record: (fields) => telemetry.push(fields) },
      () => (tick++ === 0 ? 0 : 120_001),
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "37 4 * * *" }, name: "inngest/scheduled.timer" },
      ],
    });

    expect(result.result).toEqual({
      batches: 0,
      drained: false,
      providerStatesCleared: 0,
      toolCallsRedacted: 0,
    });
    expect(redactExpiredAgentTranscripts).not.toHaveBeenCalled();
    expect(telemetry[0]).toMatchObject({
      drained: false,
      safetyCapReached: true,
    });
  });

  it("stops after 120 full batches and reports the safety cap", async () => {
    const redactExpiredAgentTranscripts = vi
      .fn()
      .mockResolvedValue(counts(250, 250));
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    await expect(
      drainExpiredAgentTranscripts(
        { redactExpiredAgentTranscripts },
        now,
        { record: (fields) => telemetry.push(fields) },
        () => 0,
      ),
    ).resolves.toEqual({
      batches: 120,
      drained: false,
      providerStatesCleared: 30_000,
      toolCallsRedacted: 30_000,
    });
    expect(redactExpiredAgentTranscripts).toHaveBeenCalledTimes(120);
    expect(telemetry[0]).toMatchObject({ safetyCapReached: true });
  });

  it("reads the clock inside the step and passes the same time to every batch", async () => {
    const times: Date[] = [];
    const redactExpiredAgentTranscripts = vi
      .fn()
      .mockImplementation(async (request: { now: Date }) => {
        times.push(request.now);
        return times.length < 2 ? counts(250, 0) : counts(0, 0);
      });
    const clock = vi.fn(() => now);
    await new InngestTestEngine({
      function: createRedactAgentTranscripts(
        new Inngest({
          id: "agent-transcript-redaction-clock-test",
          isDev: true,
        }),
        { redactExpiredAgentTranscripts },
        clock,
        { record: () => undefined },
        () => 0,
      ),
    }).execute({
      events: [
        { data: { cron: "37 4 * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    expect(clock).toHaveBeenCalledTimes(1);
    expect(times).toEqual([now, now]);
  });

  it("fails with a fixed message and no telemetry when the database fails", async () => {
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    const failure = new Error("runtime database error");
    const redactExpiredAgentTranscripts = vi.fn().mockRejectedValue(failure);

    const error = await drainExpiredAgentTranscripts(
      { redactExpiredAgentTranscripts },
      now,
      { record: (fields) => telemetry.push(fields) },
      () => 0,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("agent_transcript_redaction_failed");
    expect((error as Error).cause).toBe(failure);
    expect(telemetry).toEqual([]);
  });

  it("carries counts only in its result and telemetry", async () => {
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    const redactExpiredAgentTranscripts = vi
      .fn()
      .mockResolvedValue(counts(3, 2));
    const result = await drainExpiredAgentTranscripts(
      { redactExpiredAgentTranscripts },
      now,
      { record: (fields) => telemetry.push(fields) },
      () => 0,
    );
    assertNoPersonalData("agent transcript redaction result", result);
    assertNoPersonalData("agent transcript redaction telemetry", telemetry);
    const serialized = JSON.stringify([result, telemetry]);
    for (const value of syntheticPersonalDataValues)
      expect(serialized).not.toContain(value);
    expect(Object.keys(result).sort()).toEqual([
      "batches",
      "drained",
      "providerStatesCleared",
      "toolCallsRedacted",
    ]);
  });
});
