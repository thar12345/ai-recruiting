import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type {
  ScopedSendingDatabaseStore,
  SendingLaunchDatabaseStore,
  SendingReleaseDatabaseStore,
} from "@provena/database";
import type { PendingSendingDayCommandsStore } from "@provena/application";
import { testUuid } from "@provena/testkit";
import { bindScopedSendingDatabase } from "./scoped-sending-database";

const grantId = testUuid(1);
const transitionId = testUuid(2);
const config = {
  sendingScopedAcceptance: { grantId },
  instantlyApiKey: "synthetic-scoped-key",
};
function harness() {
  const selectedWork: Awaited<
    ReturnType<ScopedSendingDatabaseStore["listScopedSendingWork"]>
  > = {
    outcome: "ready",
    grantId,
    campaignId: testUuid(3),
    providerCampaignId: testUuid(4),
    sendingInboxId: testUuid(5),
    memberIds: [testUuid(6)],
    currentDay: null,
    pendingTransitions: [
      {
        transitionId,
        outboxEventId: testUuid(7),
        correlationId: testUuid(8),
        kind: "join",
      },
    ],
  };
  const store = Object.freeze({
    listScopedSendingWork: vi
      .fn<ScopedSendingDatabaseStore["listScopedSendingWork"]>()
      .mockResolvedValue(selectedWork),
    listScopedSendingSyncMailboxes: vi
      .fn<ScopedSendingDatabaseStore["listScopedSendingSyncMailboxes"]>()
      .mockResolvedValue([]),
    listScopedSendingDayCommands: vi
      .fn<ScopedSendingDatabaseStore["listScopedSendingDayCommands"]>()
      .mockResolvedValue([]),
    listScopedSendingReleaseCampaigns: vi
      .fn<ScopedSendingDatabaseStore["listScopedSendingReleaseCampaigns"]>()
      .mockResolvedValue([]),
    listScopedSendingOpenBatches: vi
      .fn<ScopedSendingDatabaseStore["listScopedSendingOpenBatches"]>()
      .mockResolvedValue([]),
    loadSendingLaunchEvent: vi
      .fn<SendingLaunchDatabaseStore["loadSendingLaunchEvent"]>()
      .mockResolvedValue({ outcome: "loaded" }),
    failSendingLaunch: vi
      .fn<SendingLaunchDatabaseStore["failSendingLaunch"]>()
      .mockResolvedValue({ outcome: "failed" }),
    loadSendingLaunch: vi
      .fn<SendingLaunchDatabaseStore["loadSendingLaunch"]>()
      .mockResolvedValue({ outcome: "blocked", reason: "missing" }),
    listMailboxesForSync: vi.fn(async () => []),
    listMailboxHealthEvaluationCandidates: vi.fn(async () => []),
    queueReadySendingMailboxJoins: vi.fn(async () => ({ queued: 7 })),
    listPendingSendingDayCommands: vi
      .fn<PendingSendingDayCommandsStore["listPendingSendingDayCommands"]>()
      .mockResolvedValue([]),
    listReleaseCampaigns: vi
      .fn<SendingReleaseDatabaseStore["listReleaseCampaigns"]>()
      .mockResolvedValue([]),
    listOpenReleaseBatches: vi
      .fn<SendingReleaseDatabaseStore["listOpenReleaseBatches"]>()
      .mockResolvedValue([]),
    close: vi.fn(async () => {}),
  });
  return { store, bound: bindScopedSendingDatabase(store, config) };
}

describe("scoped database composition", () => {
  it("decorates the frozen production-style handle without violating property invariants", async () => {
    const { store, bound } = harness();
    await expect(bound.listReleaseCampaigns(7)).resolves.toEqual([]);
    await expect(bound.queueReadySendingMailboxJoins()).resolves.toEqual({
      queued: 0,
    });
    expect(store.listReleaseCampaigns).not.toHaveBeenCalled();
    expect(store.queueReadySendingMailboxJoins).not.toHaveBeenCalled();
    expect(bound.close).toBe(store.close);
    expect(Object.isFrozen(store)).toBe(true);
  });
  it("leaves general composition unchanged", () => {
    const { store } = harness();
    expect(bindScopedSendingDatabase(store, {})).toBe(store);
  });
  it("binds discovery to the configured grant and credential without global scans", async () => {
    const { store, bound } = harness();
    await bound.listMailboxesForSync();
    await bound.listMailboxHealthEvaluationCandidates();
    await bound.listPendingSendingDayCommands(8);
    await bound.listOpenReleaseBatches(9);
    const base = {
      grantId,
      providerCredentialSha256: `sha256:${createHash("sha256").update(config.instantlyApiKey).digest("hex")}`,
    };
    expect(store.listScopedSendingSyncMailboxes).toHaveBeenCalledWith(base);
    expect(store.listScopedSendingDayCommands).toHaveBeenCalledWith({
      ...base,
      limit: 8,
    });
    expect(store.listScopedSendingOpenBatches).toHaveBeenCalledWith({
      ...base,
      limit: 9,
    });
    expect(store.listMailboxesForSync).not.toHaveBeenCalled();
    expect(store.listMailboxHealthEvaluationCandidates).not.toHaveBeenCalled();
    expect(store.listPendingSendingDayCommands).not.toHaveBeenCalled();
    expect(store.listOpenReleaseBatches).not.toHaveBeenCalled();
  });
  it("refuses unrelated transitions and rechecks after scope is revoked", async () => {
    const { store, bound } = harness();
    const input = { transitionId, correlationId: testUuid(8) };
    await expect(
      bound.loadSendingLaunchEvent({ ...input, transitionId: testUuid(9) }),
    ).resolves.toEqual({ outcome: "not_scoped" });
    expect(store.loadSendingLaunchEvent).not.toHaveBeenCalled();
    await expect(bound.loadSendingLaunchEvent(input)).resolves.toEqual({
      outcome: "loaded",
    });
    store.listScopedSendingWork.mockResolvedValue({ outcome: "unavailable" });
    await expect(bound.loadSendingLaunchEvent(input)).resolves.toEqual({
      outcome: "not_scoped",
    });
    expect(store.loadSendingLaunchEvent).toHaveBeenCalledTimes(1);
  });
});
