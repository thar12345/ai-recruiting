// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createRedactWebhookPayloads } from "./redact-webhook-payloads";

describe("redact webhook payloads", () => {
  it("runs one bounded hourly worker-only redaction batch", async () => {
    const now = new Date("2026-10-10T10:17:00Z");
    const redactExpiredSendingWebhookPayloads = vi.fn().mockResolvedValue(17);
    const fn = createRedactWebhookPayloads(
      new Inngest({ id: "webhook-redaction-test", isDev: true }),
      { redactExpiredSendingWebhookPayloads },
      () => now,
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
    expect(result.result).toEqual({ redacted: 17 });
    expect(redactExpiredSendingWebhookPayloads).toHaveBeenCalledWith({
      batchSize: 250,
      now,
    });
  });
});
