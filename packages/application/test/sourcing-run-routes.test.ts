import { describe, expect, it, vi } from "vitest";

import {
  loadSourcingRunRoutes,
  parseSourcingRunRoutesRead,
  type SourcingRunRoutesReadStore,
} from "../src/sourcing-run-routes.ts";

const ids = Object.freeze({
  auth: "00000000-0000-4000-8000-000000000001",
  member: "00000000-0000-4000-8000-000000000002",
  role: "00000000-0000-4000-8000-000000000003",
  run: "00000000-0000-4000-8000-000000000004",
});

const command = Object.freeze({
  actorAuthUserId: ids.auth,
  actorMemberId: ids.member,
  roleId: ids.role,
  sourcingRunId: ids.run,
});

function route(ordinal: number, overrides: Record<string, unknown> = {}) {
  return {
    ordinal,
    childId: "core_ic",
    intent: "Core NYC ICs",
    kind: "filtered",
    sort: "profile_updated",
    query: null,
    share: 60,
    requestedLimit: 180,
    probeTotalCount: 14_065,
    probeObservedAt: "2026-09-12T04:31:05.000Z",
    searchState: "succeeded",
    attemptCount: 1,
    replacementAuthorized: false,
    providerTotalCount: 14_065,
    returnedCount: 180,
    ingestionState: "completed",
    ingestedCount: 170,
    quarantinedCount: 10,
    duplicateAcrossRoutesCount: 4,
    retrievalFitCounts: null,
    cohortPlan: null,
    cohort: null,
    allocation: null,
    ...overrides,
  };
}

function store(result: unknown): SourcingRunRoutesReadStore {
  return {
    loadSourcingRunRoutes: vi.fn(async () =>
      parseSourcingRunRoutesRead(result),
    ),
  };
}

describe("loadSourcingRunRoutes", () => {
  it("returns the exact Run's contiguous route progress", async () => {
    const result = await loadSourcingRunRoutes(
      store({
        schemaVersion: 1,
        outcome: "available",
        sourcingRunId: ids.run,
        routes: [
          route(0),
          route(1, {
            childId: "active_movers",
            intent: "Active movers",
            share: 40,
            sort: "recently_changed_jobs",
            requestedLimit: 120,
            searchState: "refused",
            providerTotalCount: null,
            returnedCount: null,
            ingestionState: null,
            ingestedCount: 0,
            quarantinedCount: 0,
            duplicateAcrossRoutesCount: 0,
          }),
        ],
      }),
      command,
    );
    expect(result).toMatchObject({
      outcome: "available",
      routes: [
        { ordinal: 0, ingestedCount: 170 },
        { ordinal: 1, searchState: "refused", returnedCount: null },
      ],
      sourcingRunId: ids.run,
    });
  });

  it("projects a historical Run as its single whole-root route", async () => {
    const result = await loadSourcingRunRoutes(
      store({
        schemaVersion: 1,
        outcome: "available",
        sourcingRunId: ids.run,
        routes: [
          route(0, {
            childId: null,
            intent: null,
            share: 100,
            requestedLimit: 300,
            probeTotalCount: null,
            probeObservedAt: null,
          }),
        ],
      }),
      command,
    );
    expect(result).toMatchObject({
      outcome: "available",
      routes: [{ childId: null, intent: null, share: 100 }],
    });
  });

  it.each(["forbidden", "not_found"] as const)(
    "passes the %s outcome through",
    async (outcome) => {
      await expect(
        loadSourcingRunRoutes(store({ schemaVersion: 1, outcome }), command),
      ).resolves.toEqual({ outcome });
    },
  );

  it("refuses invalid identifiers before reading", async () => {
    const reader = store({ schemaVersion: 1, outcome: "not_found" });
    await expect(
      loadSourcingRunRoutes(reader, { ...command, sourcingRunId: "run" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(reader.loadSourcingRunRoutes).not.toHaveBeenCalled();
  });

  it("treats a failed or mismatched read as unavailable", async () => {
    await expect(
      loadSourcingRunRoutes(
        {
          loadSourcingRunRoutes: async () => {
            throw new Error("database unavailable");
          },
        },
        command,
      ),
    ).resolves.toEqual({ outcome: "unavailable" });
    await expect(
      loadSourcingRunRoutes(
        store({
          schemaVersion: 1,
          outcome: "available",
          sourcingRunId: "00000000-0000-4000-8000-000000000099",
          routes: [route(0)],
        }),
        command,
      ),
    ).resolves.toEqual({ outcome: "unavailable" });
  });

  it.each([
    ["a gap in route ordinals", { routes: [route(1)] }],
    [
      "more ingested rows than returned",
      { routes: [route(0, { returnedCount: 10 })] },
    ],
    [
      "a pool estimate without its time",
      { routes: [route(0, { probeObservedAt: null })] },
    ],
    ["a named child without intent", { routes: [route(0, { intent: null })] }],
    ["an unknown state", { routes: [route(0, { searchState: "running" })] }],
    ["an extra key", { routes: [route(0, { requestHash: "a".repeat(64) })] }],
  ])("refuses %s", (_label, overrides) => {
    expect(() =>
      parseSourcingRunRoutesRead({
        schemaVersion: 1,
        outcome: "available",
        sourcingRunId: ids.run,
        ...overrides,
      }),
    ).toThrow();
  });
});
