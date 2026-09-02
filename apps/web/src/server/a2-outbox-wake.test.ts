// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: vi.fn(() => {
    throw new Error("missing config");
  }),
}));
vi.mock("@/observability", () => ({
  webLogger: { warn: vi.fn() },
}));

import { scheduleCommittedA2OutboxWake } from "./a2-outbox-wake";

describe("A2 outbox wake", () => {
  it("schedules only the content-free recovery event", async () => {
    const callbacks: Array<() => Promise<void>> = [];
    const send = vi.fn().mockResolvedValue(undefined);
    scheduleCommittedA2OutboxWake(
      {
        correlationId: "11111111-1111-4111-8111-111111111111",
        outboxEventId: "22222222-2222-4222-8222-222222222222",
      },
      {
        scheduleAfterResponse: (callback) => callbacks.push(callback),
        send,
      },
    );
    expect(callbacks).toHaveLength(1);
    await callbacks[0]!();
    expect(send).toHaveBeenCalledWith({
      data: {
        candidacyId: null,
        causationId: null,
        companyId: null,
        correlationId: "11111111-1111-4111-8111-111111111111",
        outboxEventId: "22222222-2222-4222-8222-222222222222",
        recordId: "22222222-2222-4222-8222-222222222222",
        roleId: null,
        schemaVersion: 1,
      },
      name: "provena/outbox.scan.requested.v1",
    });
  });

  it("keeps a committed request successful when the wake fails", async () => {
    const callback = vi.fn();
    expect(() =>
      scheduleCommittedA2OutboxWake(
        {
          correlationId: "11111111-1111-4111-8111-111111111111",
          outboxEventId: "22222222-2222-4222-8222-222222222222",
        },
        {
          scheduleAfterResponse: () => {
            throw new Error("unavailable");
          },
          send: callback,
        },
      ),
    ).not.toThrow();
    expect(callback).not.toHaveBeenCalled();
  });

  it("keeps a committed request successful when wake configuration is absent", () => {
    expect(() =>
      scheduleCommittedA2OutboxWake({
        correlationId: "11111111-1111-4111-8111-111111111111",
        outboxEventId: "22222222-2222-4222-8222-222222222222",
      }),
    ).not.toThrow();
  });
});
