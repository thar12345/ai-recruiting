// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type { ReplyHandoffStorePort } from "@provena/application";
import { testUuid } from "@provena/testkit";

import { createDispatchReplyHandoffs } from "./dispatch-reply-handoffs";

describe("dispatch reply handoffs", () => {
  it("publishes an IDs-only generation and settles that exact fence", async () => {
    const now = new Date("2026-09-09T12:00:00Z");
    const sent: unknown[] = [];
    const settlements: unknown[] = [];
    const client = new Inngest({ id: "reply-handoff-test", isDev: true });
    client.send = vi.fn(async (event) => {
      sent.push(event);
      return { ids: ["event-1"] };
    }) as typeof client.send;
    const store: ReplyHandoffStorePort = {
      acknowledge: async () => "accepted",
      claimDue: async () => [
        {
          candidacyId: testUuid(0x6101),
          companyId: testUuid(0x6102),
          correlationId: testUuid(0x6103),
          dispatchAttempt: 2,
          dispatchGeneration: 4,
          messageId: testUuid(0x6104),
          roleId: testUuid(0x6105),
        },
      ],
      settle: async (settlement) => {
        settlements.push(settlement);
      },
    };
    const fn = createDispatchReplyHandoffs(client, store, () => now);
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [{ data: {}, name: "inngest/scheduled.timer" }],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ announced: 1, claimed: 1 });
    expect(sent).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({
          dispatchGeneration: 4,
          outboxEventId: null,
          recordId: testUuid(0x6104),
        }),
        id: `reply-handoff:${testUuid(0x6104)}:4`,
        name: "provena/reply.classify.requested.v1",
      }),
    ]);
    expect(JSON.stringify(sent)).not.toContain("@");
    expect(settlements).toEqual([
      {
        dispatchGeneration: 4,
        messageId: testUuid(0x6104),
        now,
        outcome: "announced",
      },
    ]);
  });
});
