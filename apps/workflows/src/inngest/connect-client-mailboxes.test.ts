// @vitest-environment node
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";
import { createConnectClientMailboxes } from "./connect-client-mailboxes";
const id = "10000000-0000-4000-8000-000000000001";
describe("client mailbox connection worker", () => {
  it("bounds calls and serializes only aggregate outcomes", async () => {
    const repository = {
      claimClientMailboxWork: vi
        .fn()
        .mockResolvedValueOnce({
          id,
          claimToken: id,
          correlationId: id,
          operation: "poll",
          providerConnectionId: id,
          providerWorkspaceId: id,
          sessionId: "private-session",
          email: null,
        })
        .mockResolvedValue(null),
      settleClientMailboxWork: vi.fn().mockResolvedValue(undefined),
    };
    const oauth = {
      initializeGoogle: vi.fn(),
      consumeStatus: vi.fn().mockResolvedValue({
        outcome: "accepted",
        value: { status: "connected", email: "synthetic@example.test" },
      }),
    };
    const fn = createConnectClientMailboxes(
      new Inngest({ id: "mailbox-test", isDev: true }),
      repository,
      oauth,
      { disconnectMailbox: vi.fn() },
    );
    expect(fn.opts).toMatchObject({
      id: "connect-client-mailboxes-v1",
      concurrency: 1,
      retries: 0,
      triggers: [{ cron: "* * * * *" }],
    });
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { name: "inngest/scheduled.timer", data: { cron: "* * * * *" } },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ settled: 1 });
    expect(JSON.stringify(result.result)).not.toContain("synthetic");
    expect(oauth.consumeStatus).toHaveBeenCalledTimes(1);
  });
});
