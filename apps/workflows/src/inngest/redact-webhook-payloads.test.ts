// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createRedactWebhookPayloads,
  drainExpiredWebhookPayloads,
} from "./redact-webhook-payloads";

describe("redact webhook payloads", () => {
  it("drains bounded worker-only batches and records aggregate telemetry", async () => {
    const now = new Date("2026-10-10T10:17:00Z");
    const redactExpiredSendingWebhookPayloads = vi
      .fn()
      .mockResolvedValueOnce(250)
      .mockResolvedValueOnce(250)
      .mockResolvedValueOnce(17);
    const redactExpiredSendingOutboundEvidence = vi
      .fn()
      .mockResolvedValueOnce(250)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0);
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    const fn = createRedactWebhookPayloads(
      new Inngest({ id: "webhook-redaction-test", isDev: true }),
      {
        redactExpiredSendingOutboundEvidence,
        redactExpiredSendingWebhookPayloads,
      },
      () => now,
      { record: (fields) => telemetry.push(fields) },
      () => 0,
    );

    expect(fn.opts).toMatchObject({
      concurrency: 1,
      id: "redact-webhook-payloads-v1",
      retries: 5,
      triggers: [{ cron: "17 * * * *" }],
    });

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "17 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      batches: 3,
      drained: true,
      evidenceRedacted: 250,
      redacted: 517,
    });
    expect(redactExpiredSendingWebhookPayloads).toHaveBeenCalledTimes(3);
    expect(redactExpiredSendingOutboundEvidence).toHaveBeenCalledTimes(3);
    expect(redactExpiredSendingWebhookPayloads).toHaveBeenNthCalledWith(1, {
      batchSize: 250,
      now,
    });
    expect(telemetry).toEqual([
      {
        batches: 3,
        drained: true,
        event: "sending_webhook_redaction",
        evidenceRedacted: 250,
        redacted: 517,
        safetyCapReached: false,
      },
    ]);
  });

  it("stops at the deadline and reports remaining backlog", async () => {
    const redactExpiredSendingWebhookPayloads = vi.fn().mockResolvedValue(250);
    const redactExpiredSendingOutboundEvidence = vi.fn().mockResolvedValue(250);
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    let tick = 0;
    const fn = createRedactWebhookPayloads(
      new Inngest({ id: "webhook-redaction-deadline-test", isDev: true }),
      {
        redactExpiredSendingOutboundEvidence,
        redactExpiredSendingWebhookPayloads,
      },
      () => new Date("2026-10-10T10:17:00Z"),
      { record: (fields) => telemetry.push(fields) },
      () => (tick++ === 0 ? 0 : 20_001),
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "17 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    expect(result.result).toEqual({
      batches: 0,
      drained: false,
      evidenceRedacted: 0,
      redacted: 0,
    });
    expect(telemetry[0]).toMatchObject({
      drained: false,
      safetyCapReached: true,
    });
  });

  it("bounds a continuously full backlog and reports the safety cap", async () => {
    const redactExpiredSendingWebhookPayloads = vi.fn().mockResolvedValue(250);
    const redactExpiredSendingOutboundEvidence = vi.fn().mockResolvedValue(250);
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    await expect(
      drainExpiredWebhookPayloads(
        {
          redactExpiredSendingOutboundEvidence,
          redactExpiredSendingWebhookPayloads,
        },
        new Date("2026-10-10T10:17:00Z"),
        { record: (fields) => telemetry.push(fields) },
        () => 0,
      ),
    ).resolves.toEqual({
      batches: 40,
      drained: false,
      evidenceRedacted: 10_000,
      redacted: 10_000,
    });
    expect(redactExpiredSendingWebhookPayloads).toHaveBeenCalledTimes(40);
    expect(telemetry[0]).toMatchObject({
      safetyCapReached: true,
    });
  });
});
