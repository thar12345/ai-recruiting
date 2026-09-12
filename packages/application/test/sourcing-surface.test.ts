import { describe, expect, it, vi } from "vitest";

import {
  confirmRecentContactOverride,
  loadSourcingRunHistory,
  loadSourcingRunResultsPage,
  loadSourcingSurfaceSnapshot,
  surfaceSourcingRunResults,
  type ConfirmRecentContactOverrideCommand,
  type SourcingSurfaceReadStore,
  type SourcingSurfaceSnapshot,
} from "../src/index.ts";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

const actor = Object.freeze({
  actorAuthUserId: id("1"),
  actorMemberId: id("2"),
});

function readStore(
  loadSourcingSurfaceSnapshot: SourcingSurfaceReadStore["loadSourcingSurfaceSnapshot"],
): SourcingSurfaceReadStore {
  return {
    loadSourcingRunHistory: vi.fn(async () => ({
      outcome: "not_found" as const,
      schemaVersion: 1 as const,
    })),
    loadSourcingRunResultsPage: vi.fn(async () => ({
      outcome: "no_runs" as const,
      schemaVersion: 1 as const,
    })),
    loadSourcingSurfaceSnapshot,
  };
}

const snapshot: SourcingSurfaceSnapshot = Object.freeze({
  companyId: id("3"),
  identityConflicts: [
    Object.freeze({
      displayName: null,
      id: id("18"),
      providerOrdinal: 17,
    }),
  ],
  results: [
    Object.freeze({
      candidacyId: null,
      currentReviewability: "not_reviewable",
      currentSuppression: null,
      display: Object.freeze({
        currentCompanyName: "Example Systems",
        currentTitle: "Engineering Lead",
        fullName: "Synthetic Candidate",
        headline: null,
        location: "Toronto, Ontario, Canada",
      }),
      eligibility: "recent_contact",
      evaluationWorkItemId: null,
      exclusionReason: "recent_contact_other_role",
      id: id("4"),
      personId: id("5"),
      profileSnapshotId: id("6"),
      providerRank: 1,
      recentContact: Object.freeze({
        channel: "linkedin",
        checkedAt: "2026-09-08T12:00:00.000Z",
        contactSafetyCheckId: id("7"),
        expectedStateToken: "a".repeat(64),
        messageId: id("8"),
        otherRoleId: id("9"),
        sentAt: "2026-09-01T12:00:00.000Z",
        windowDays: 90,
      }),
      reviewDisposition: "not_reviewable",
    }),
  ],
  roleId: id("10"),
  run: Object.freeze({
    id: id("11"),
    isLatest: true,
    runNumber: 1,
    source: "crust_search",
    status: "evaluating",
  }),
  schemaVersion: 1,
});

const overrideCommand: ConfirmRecentContactOverrideCommand = Object.freeze({
  ...actor,
  companyId: snapshot.companyId,
  contactSafetyCheckId: id("7"),
  correlationId: id("12"),
  expectedStateToken: "a".repeat(64),
  idempotencyKey: id("13"),
  personId: id("5"),
  reason: "Reviewed the prior contact and approved continuation.",
  recentMessageId: id("8"),
  resultId: id("4"),
  roleId: snapshot.roleId,
  runId: snapshot.run.id,
});

describe("Sourcing surface application", () => {
  it("loads protected history and never calls the port for malformed pagination", async () => {
    const history = vi.fn().mockResolvedValue({
      history: {
        companyId: id("3"),
        latestRunId: null,
        roleId: id("10"),
        runs: [],
        schemaVersion: 1,
        truncated: false,
      },
      outcome: "ready",
      schemaVersion: 1,
    });
    const store = {
      ...readStore(vi.fn()),
      loadSourcingRunHistory: history,
    };
    await expect(
      loadSourcingRunHistory(store, { ...actor, roleId: id("10") }),
    ).resolves.toMatchObject({ outcome: "ready", history: { runs: [] } });
    await expect(
      loadSourcingRunResultsPage(store, {
        ...actor,
        page: 0,
        roleId: id("10"),
        runId: null,
        sort: "fit",
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      loadSourcingRunResultsPage(store, {
        ...actor,
        page: 1,
        roleId: id("10"),
        runId: null,
        sort: "random" as never,
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(store.loadSourcingRunResultsPage).not.toHaveBeenCalled();
    await expect(
      loadSourcingRunResultsPage(store, {
        ...actor,
        page: 1,
        roleId: id("10"),
        runId: null,
        sort: "quadrant",
      }),
    ).resolves.toEqual({ outcome: "no_runs", schemaVersion: 1 });
    expect(store.loadSourcingRunResultsPage).toHaveBeenCalledWith(
      expect.objectContaining({ sort: "quadrant" }),
    );
  });

  it("loads an exact protected snapshot", async () => {
    const load = vi.fn().mockResolvedValue({
      outcome: "ready",
      schemaVersion: 1,
      snapshot,
    });
    await expect(
      loadSourcingSurfaceSnapshot(readStore(load), {
        ...actor,
        roleId: snapshot.roleId,
        runId: snapshot.run.id,
      }),
    ).resolves.toEqual({ outcome: "ready", schemaVersion: 1, snapshot });
    expect(load).toHaveBeenCalledOnce();
  });

  it("fails a malformed snapshot closed instead of returning an empty list", async () => {
    await expect(
      loadSourcingSurfaceSnapshot(
        {
          ...readStore(
            vi.fn().mockResolvedValue({
              outcome: "ready",
              schemaVersion: 1,
              snapshot: { ...snapshot, results: [{ privateEmail: "hidden" }] },
            }),
          ),
        },
        { ...actor, roleId: snapshot.roleId, runId: snapshot.run.id },
      ),
    ).resolves.toEqual({ outcome: "unavailable" });
  });

  it("advances bounded surface work and refuses oversized batches", async () => {
    const surface = vi.fn().mockResolvedValue({
      advancedCount: 50,
      eligibleCount: 40,
      evaluationWorkCount: 40,
      excludedCount: 10,
      outcome: "advanced",
      remainingCount: 1,
      schemaVersion: 1,
      sourcingRunId: snapshot.run.id,
    });
    const store = { surfaceSourcingRunResults: surface };
    await expect(
      surfaceSourcingRunResults(store, {
        correlationId: id("12"),
        expectedGeneration: 1,
        maximumRows: 50,
        sourcingRunId: snapshot.run.id,
      }),
    ).resolves.toMatchObject({ outcome: "advanced", remainingCount: 1 });
    await expect(
      surfaceSourcingRunResults(store, {
        correlationId: id("12"),
        expectedGeneration: 1,
        maximumRows: 51,
        sourcingRunId: snapshot.run.id,
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(surface).toHaveBeenCalledOnce();
  });

  it("passes the exact recent-contact proof and maps confirmation", async () => {
    const confirm = vi.fn().mockResolvedValue({
      outcome: "confirmed",
      override: {
        candidacyId: id("14"),
        companyId: snapshot.companyId,
        contactSafetyCheckId: id("15"),
        continued: true,
        evaluationWorkItemId: id("16"),
        personId: id("5"),
        resultId: id("4"),
        roleId: snapshot.roleId,
        sourcingRunId: snapshot.run.id,
        stateEventId: id("17"),
      },
      schemaVersion: 1,
    });
    const result = await confirmRecentContactOverride(
      { confirmRecentContactOverride: confirm },
      overrideCommand,
    );
    expect(result).toMatchObject({ ok: true, outcome: "confirmed" });
    expect(confirm).toHaveBeenCalledExactlyOnceWith(overrideCommand);
  });

  it.each([
    ["suppressed", "sourcing_surface_override_suppressed", "conflict"],
    ["not_latest", "sourcing_surface_override_not_latest", "conflict"],
    [
      "budget_unavailable",
      "sourcing_surface_override_budget_unavailable",
      "unavailable",
    ],
    ["actor_forbidden", "sourcing_surface_override_forbidden", "forbidden"],
  ] as const)(
    "maps %s without widening the override",
    async (outcome, code, kind) => {
      await expect(
        confirmRecentContactOverride(
          {
            confirmRecentContactOverride: vi.fn().mockResolvedValue({
              outcome,
              schemaVersion: 1,
            }),
          },
          overrideCommand,
        ),
      ).resolves.toEqual({ error: { code, kind }, ok: false });
    },
  );

  it("rejects malformed reason before reaching the store", async () => {
    const confirm = vi.fn();
    await expect(
      confirmRecentContactOverride(
        { confirmRecentContactOverride: confirm },
        { ...overrideCommand, reason: " untrimmed " },
      ),
    ).resolves.toEqual({
      error: {
        code: "sourcing_surface_override_invalid_request",
        kind: "validation",
      },
      ok: false,
    });
    expect(confirm).not.toHaveBeenCalled();
  });
});
