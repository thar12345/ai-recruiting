import { describe, it, expect, vi } from "vitest";
import {
  processClientMailboxConnection,
  type ClientMailboxWorkerPort,
  type ClientMailboxWorkClaim,
} from "../src/client-mailbox.ts";
import type { MailboxOAuthPort } from "../src/mailbox-oauth-port.ts";
const id = "10000000-0000-4000-8000-000000000001";
const claim: ClientMailboxWorkClaim = {
  id,
  claimToken: id,
  correlationId: id,
  operation: "poll",
  providerConnectionId: id,
  providerWorkspaceId: id,
  sessionId: "one-time-result",
  email: null,
};
function setup(work: ClientMailboxWorkClaim | null = claim) {
  const repository: ClientMailboxWorkerPort = {
    claimClientMailboxWork: vi.fn().mockResolvedValue(work),
    settleClientMailboxWork: vi.fn().mockResolvedValue(undefined),
  };
  const provider: MailboxOAuthPort = {
    initializeGoogle: vi
      .fn()
      .mockResolvedValue({ outcome: "ambiguous", reasonCode: "unknown" }),
    consumeStatus: vi.fn().mockResolvedValue({
      outcome: "accepted",
      value: { status: "connected", email: "synthetic@example.test" },
    }),
  };
  const disconnect = {
    disconnectMailbox: vi.fn().mockResolvedValue({
      outcome: "accepted",
      value: { status: "disconnected" },
    }),
  };
  return { repository, provider, disconnect };
}
describe("client mailbox durable provider work", () => {
  it.each(["initialize", "poll", "disconnect"] as const)(
    "settles an unbound or revoked %s claim without touching any provider",
    async (operation) => {
      const work = {
        ...claim,
        operation,
        providerWorkspaceId: null,
        email: "synthetic@example.test",
      };
      const { repository, provider, disconnect } = setup(work);
      await processClientMailboxConnection(repository, provider, disconnect);
      expect(provider.initializeGoogle).not.toHaveBeenCalled();
      expect(provider.consumeStatus).not.toHaveBeenCalled();
      expect(disconnect.disconnectMailbox).not.toHaveBeenCalled();
      expect(repository.settleClientMailboxWork).toHaveBeenCalledWith(
        work,
        expect.objectContaining({
          outcome: "rejected",
          errorCode: "provider_connection_unavailable",
          retryable: false,
        }),
      );
    },
  );
  it("does not touch provider without durable admission", async () => {
    const { repository, provider, disconnect } = setup(null);
    expect(
      await processClientMailboxConnection(repository, provider, disconnect),
    ).toEqual({ outcome: "idle", recordId: null });
    expect(provider.consumeStatus).not.toHaveBeenCalled();
  });
  it("persists the only terminal result before returning identifiers only", async () => {
    const { repository, provider, disconnect } = setup();
    expect(
      await processClientMailboxConnection(repository, provider, disconnect),
    ).toEqual({ outcome: "settled", recordId: id });
    expect(repository.settleClientMailboxWork).toHaveBeenCalledWith(claim, {
      outcome: "accepted",
      value: { status: "connected", email: "synthetic@example.test" },
    });
    expect(provider.consumeStatus).toHaveBeenCalledTimes(1);
  });
  it("records a throwing consumption as uncertain without retry", async () => {
    const { repository, provider, disconnect } = setup();
    vi.mocked(provider.consumeStatus).mockRejectedValue(
      new Error("private-provider-payload"),
    );
    await processClientMailboxConnection(repository, provider, disconnect);
    expect(repository.settleClientMailboxWork).toHaveBeenCalledWith(claim, {
      outcome: "ambiguous",
      reasonCode: "oauth_result_unconfirmed",
    });
    expect(provider.consumeStatus).toHaveBeenCalledTimes(1);
  });
  it("never converts a failed durable settlement into another provider call", async () => {
    const { repository, provider, disconnect } = setup();
    vi.mocked(repository.settleClientMailboxWork).mockRejectedValue(
      new Error("storage_unavailable"),
    );
    await expect(
      processClientMailboxConnection(repository, provider, disconnect),
    ).rejects.toThrow("storage_unavailable");
    expect(provider.consumeStatus).toHaveBeenCalledTimes(1);
  });
  it("routes fenced disconnect to its separate provider operation", async () => {
    const { repository, provider, disconnect } = setup({
      ...claim,
      operation: "disconnect",
      sessionId: null,
      email: "synthetic@example.test",
    });
    await processClientMailboxConnection(repository, provider, disconnect);
    expect(disconnect.disconnectMailbox).toHaveBeenCalledTimes(1);
    expect(provider.consumeStatus).not.toHaveBeenCalled();
  });
});
