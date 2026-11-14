import { describe, expect, it, vi } from "vitest";

import {
  findRequestedSourcingRun,
  loadSourcingRunResultsPage,
  requestSourcingRun,
  runSourcingRun,
  stopSourcingRun,
  type ClaimSourcingRunPortResult,
  type FindRequestedSourcingRunCommand,
  type LoadSourcingRunResultsPagePortResult,
  type RequestSourcingRunCommand,
  type RequestSourcingRunPortResult,
  type SourcingRunPort,
  type StopSourcingRunCommand,
} from "../src/sourcing-run.ts";
import type {
  SourcingRunSearchOutcome,
  SourcingRunSearchPort,
} from "../src/sourcing-run-search-port.ts";

const actor = Object.freeze({
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
});

function requestCommand(
  overrides: Partial<RequestSourcingRunCommand> = {},
): RequestSourcingRunCommand {
  return {
    ...actor,
    batchSize: 300,
    correlationId: "33333333-3333-4333-8333-333333333333",
    idempotencyKey: "44444444-4444-4444-8444-444444444444",
    providerQuery: { filters: {} },
    roleId: "55555555-5555-4555-8555-555555555555",
    strategyId: "77777777-7777-4777-8777-777777777777",
    versionId: "66666666-6666-4666-8666-666666666666",
    versionLockVersion: 1n,
    poolAsOfDateUtc: "2026-09-28",
    ...overrides,
  };
}

function fakePort(overrides: Partial<SourcingRunPort> = {}): SourcingRunPort {
  return {
    claimSourcingRun: vi.fn(),
    completeSourcingRun: vi.fn(),
    deadLetterSourcingRun: vi.fn(),
    failSourcingRun: vi.fn(),
    loadSourcingRunResultsPage: vi.fn(),
    persistSourcingRunChunk: vi.fn(),
    requestSourcingRun: vi.fn(),
    requestSourcingRunRescore: vi.fn(),
    stopSourcingRun: vi.fn(),
    ...overrides,
  };
}

describe("requestSourcingRun", () => {
  it("maps a created result", async () => {
    const portResult: RequestSourcingRunPortResult = {
      companyId: "77777777-7777-4777-8777-777777777777",
      jobId: "88888888-8888-4888-8888-888888888888",
      outboxEventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      outcome: "created",
      roleId: "55555555-5555-4555-8555-555555555555",
      runId: "99999999-9999-4999-8999-999999999999",
      runNumber: 1,
      wasReplayed: false,
    };
    const port = fakePort({
      requestSourcingRun: vi.fn().mockResolvedValue(portResult),
    });
    const result = await requestSourcingRun(port, requestCommand());
    expect(result).toMatchObject({ ok: true, run: { runNumber: 1 } });
  });

  it("refuses malformed identifiers before calling the port", async () => {
    const port = fakePort();
    const result = await requestSourcingRun(
      port,
      requestCommand({ roleId: "not-a-uuid" }),
    );
    expect(result.ok).toBe(false);
    expect(port.requestSourcingRun).not.toHaveBeenCalled();
  });

  it("maps every named refusal outcome to a distinct error", async () => {
    const outcomes = [
      "actor_forbidden",
      "conflict",
      "invalid_request",
      "not_approved",
      "role_brain_not_approved",
      "role_locked",
      "role_not_found",
      "run_active",
    ] as const;
    for (const outcome of outcomes) {
      const port = fakePort({
        requestSourcingRun: vi.fn().mockResolvedValue({ outcome }),
      });
      const result = await requestSourcingRun(port, requestCommand());
      expect(result.ok).toBe(false);
    }
  });
});

describe("requestSourcingRun for an Exa run", () => {
  const exaCommand = (overrides: Partial<RequestSourcingRunCommand> = {}) =>
    requestCommand({
      providerQuery: null,
      requestedMatchCount: 50,
      source: "exa_search",
      ...overrides,
    });

  it("passes the source and the dollar and variant caps through to the port", async () => {
    const requestSourcingRunPort = vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    });
    const port = fakePort({ requestSourcingRun: requestSourcingRunPort });
    await requestSourcingRun(
      port,
      exaCommand({ costCapMicroUsd: 5_000_000, queryVariantCap: 12 }),
    );
    expect(requestSourcingRunPort).toHaveBeenCalledWith(
      expect.objectContaining({
        costCapMicroUsd: 5_000_000,
        queryVariantCap: 12,
        source: "exa_search",
      }),
    );
  });

  it.each([
    ["a cost cap under the minimum", { costCapMicroUsd: 99_999 }],
    ["a cost cap over the maximum", { costCapMicroUsd: 10_000_001 }],
    ["a fractional cost cap", { costCapMicroUsd: 250_000.5 }],
    ["no variants", { queryVariantCap: 0 }],
    ["more variants than a plan may have", { queryVariantCap: 26 }],
    ["a credit cap, which belongs to a Crust run", { creditCapMilli: 30_000 }],
  ] as const)(
    "refuses %s before calling the port",
    async (_name, overrides) => {
      const port = fakePort();
      const result = await requestSourcingRun(port, exaCommand(overrides));
      expect(result.ok).toBe(false);
      expect(port.requestSourcingRun).not.toHaveBeenCalled();
    },
  );

  it("refuses a Crust run that names a dollar cap or a variant cap", async () => {
    for (const overrides of [
      { costCapMicroUsd: 500_000 },
      { queryVariantCap: 3 },
    ]) {
      const port = fakePort();
      const result = await requestSourcingRun(
        port,
        requestCommand({
          requestedMatchCount: 50,
          creditCapMilli: 30_000,
          ...overrides,
        }),
      );
      expect(result.ok).toBe(false);
      expect(port.requestSourcingRun).not.toHaveBeenCalled();
    }
  });

  it("maps the two Exa-only refusals to their own conflict errors", async () => {
    for (const [outcome, code] of [
      ["plan_missing", "sourcing_run_plan_missing"],
      ["plan_exhausted", "sourcing_run_plan_exhausted"],
    ] as const) {
      const port = fakePort({
        requestSourcingRun: vi.fn().mockResolvedValue({ outcome }),
      });
      const result = await requestSourcingRun(port, exaCommand());
      expect(result).toEqual({
        error: { code, kind: "conflict" },
        ok: false,
      });
    }
  });
});

describe("stopSourcingRun", () => {
  const stopCommand: StopSourcingRunCommand = {
    ...actor,
    correlationId: "33333333-3333-4333-8333-333333333333",
    roleId: "55555555-5555-4555-8555-555555555555",
    runId: "99999999-9999-4999-8999-999999999999",
  };

  it.each(["stopped", "already_stopped"] as const)(
    "returns %s with the run id",
    async (outcome) => {
      const port = fakePort({
        stopSourcingRun: vi
          .fn()
          .mockResolvedValue({ outcome, runId: stopCommand.runId }),
      });
      await expect(stopSourcingRun(port, stopCommand)).resolves.toEqual({
        ok: true,
        outcome,
        runId: stopCommand.runId,
      });
      expect(port.stopSourcingRun).toHaveBeenCalledWith(stopCommand);
    },
  );

  it("refuses malformed identifiers before calling the port", async () => {
    const port = fakePort();
    const result = await stopSourcingRun(port, {
      ...stopCommand,
      runId: "not-a-uuid",
    });
    expect(result).toMatchObject({
      error: { code: "sourcing_run_invalid" },
      ok: false,
    });
    expect(port.stopSourcingRun).not.toHaveBeenCalled();
  });

  it("maps every refusal outcome to its error", async () => {
    const expected = {
      actor_forbidden: "sourcing_run_forbidden",
      already_finished: "sourcing_run_already_finished",
      invalid_request: "sourcing_run_invalid",
      not_found: "sourcing_run_not_found",
      not_stoppable: "sourcing_run_not_stoppable",
      role_locked: "role_locked",
      role_not_found: "sourcing_run_not_found",
    } as const;
    for (const [outcome, code] of Object.entries(expected)) {
      const port = fakePort({
        stopSourcingRun: vi.fn().mockResolvedValue({ outcome, runId: null }),
      });
      await expect(stopSourcingRun(port, stopCommand)).resolves.toMatchObject({
        error: { code },
        ok: false,
      });
    }
  });

  it("throws when a stop succeeds without naming the run", async () => {
    const port = fakePort({
      stopSourcingRun: vi
        .fn()
        .mockResolvedValue({ outcome: "stopped", runId: null }),
    });
    await expect(stopSourcingRun(port, stopCommand)).rejects.toThrow(
      "Invalid sourcing run stop result.",
    );
  });
});

const claimed: ClaimSourcingRunPortResult = {
  claim: {
    claimToken: "claim-token",
    companyId: "company-1",
    jobId: "job-1",
    requestedBatchSize: 300,
    roleId: "role-1",
    runId: "run-1",
    specJson: {
      filters: [
        {
          companyIds: null,
          field: "current_title",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Engineer"],
        },
      ],
      ranking: [],
      sort: "stable",
    },
  },
  outcome: "claimed",
};

const clock = { now: () => new Date("2026-09-18T00:00:00.000Z") };

function fakeSearch(outcome: SourcingRunSearchOutcome): SourcingRunSearchPort {
  return { provider: "crust", search: vi.fn().mockResolvedValue(outcome) };
}

describe("runSourcingRun", () => {
  it("returns the claim's own outcome unchanged when it does not claim", async () => {
    const port = fakePort({
      claimSourcingRun: vi.fn().mockResolvedValue({ outcome: "busy" }),
    });
    const search = fakeSearch({
      dispatched: false,
      metadata: { creditsUsedMilli: null },
      outcome: "failed",
      errorCode: "provider_not_configured",
    });
    const result = await runSourcingRun(port, search, "job-1", clock);
    expect(result).toEqual({ outcome: "busy" });
    expect(search.search).not.toHaveBeenCalled();
  });

  it("never calls the search adapter after inactive Role claim settlement", async () => {
    const port = fakePort({
      claimSourcingRun: vi.fn().mockResolvedValue({ outcome: "role_inactive" }),
    });
    const search = fakeSearch({
      dispatched: false,
      metadata: { creditsUsedMilli: null },
      outcome: "failed",
      errorCode: "provider_not_configured",
    });
    expect(await runSourcingRun(port, search, "job-1", clock)).toEqual({
      outcome: "role_inactive",
    });
    expect(search.search).not.toHaveBeenCalled();
  });

  it("fails closed as sourcing_run_spec_invalid when the pinned spec no longer compiles", async () => {
    const port = fakePort({
      claimSourcingRun: vi.fn().mockResolvedValue({
        claim: {
          ...claimed.claim,
          specJson: { filters: [], ranking: [], sort: "stable" },
        },
        outcome: "claimed",
      }),
      failSourcingRun: vi.fn().mockResolvedValue({ outcome: "failed" }),
    });
    const search = fakeSearch({
      dispatched: false,
      metadata: { creditsUsedMilli: null },
      outcome: "failed",
      errorCode: "provider_not_configured",
    });
    const result = await runSourcingRun(port, search, "job-1", clock);
    expect(result).toMatchObject({
      failureCode: "sourcing_run_spec_invalid",
      outcome: "failed",
    });
    expect(search.search).not.toHaveBeenCalled();
    expect(port.failSourcingRun).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "sourcing_run_spec_invalid" }),
    );
  });

  it("calls search exactly once and completes on an accepted response", async () => {
    const port = fakePort({
      claimSourcingRun: vi.fn().mockResolvedValue(claimed),
      persistSourcingRunChunk: vi.fn().mockResolvedValue({
        identityConflictCount: 0,
        outcome: "persisted",
        persistedCount: 1,
      }),
      completeSourcingRun: vi.fn().mockResolvedValue({
        netNewCount: 1,
        outcome: "completed",
        runId: "run-1",
      }),
    });
    const search = fakeSearch({
      cursorState: "unreported",
      dispatched: true,
      metadata: { creditsUsedMilli: 500 },
      nextCursor: null,
      outcome: "accepted",
      totalCount: null,
      profiles: [
        {
          basic_profile: { name: "Jane Doe" },
          crustdata_person_id: "crust-1",
        },
      ],
    });
    const result = await runSourcingRun(port, search, "job-1", clock);
    expect(search.search).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      netNewCount: 1,
      outcome: "completed",
      runId: "run-1",
    });
    expect(port.completeSourcingRun).toHaveBeenCalledWith(
      expect.objectContaining({ returnedCount: 1, quarantinedCount: 0 }),
    );
  });

  it("scores every accepted row against the pinned spec's ranking before chunking, and ranks the whole batch before persisting", async () => {
    const persistSourcingRunChunk = vi.fn().mockResolvedValue({
      identityConflictCount: 0,
      outcome: "persisted",
      persistedCount: 2,
    });
    const port = fakePort({
      claimSourcingRun: vi.fn().mockResolvedValue({
        claim: {
          ...claimed.claim,
          specJson: {
            filters: [
              {
                companyIds: null,
                field: "current_title",
                max: null,
                min: null,
                mode: "include",
                radiusKm: null,
                values: ["Engineer"],
              },
            ],
            ranking: [
              {
                kind: "signal",
                signal: "company_set",
                text: null,
                values: ["Ramp"],
                weight: "high",
              },
            ],
            sort: "stable",
          },
        },
        outcome: "claimed",
      }),
      persistSourcingRunChunk,
      completeSourcingRun: vi.fn().mockResolvedValue({
        netNewCount: 2,
        outcome: "completed",
        runId: "run-1",
      }),
    });
    const search = fakeSearch({
      cursorState: "unreported",
      dispatched: true,
      metadata: { creditsUsedMilli: 500 },
      nextCursor: null,
      outcome: "accepted",
      totalCount: null,
      profiles: [
        {
          basic_profile: { name: "No Match" },
          crustdata_person_id: "crust-no-match",
        },
        {
          basic_profile: { name: "Ramp Person" },
          crustdata_person_id: "crust-match",
          experience: {
            employment_details: {
              current: [{ name: "Ramp", title: "AE" }],
              past: [],
            },
          },
        },
      ],
    });
    const result = await runSourcingRun(port, search, "job-1", clock);
    expect(result).toEqual({
      netNewCount: 2,
      outcome: "completed",
      runId: "run-1",
    });

    expect(persistSourcingRunChunk).toHaveBeenCalledTimes(1);
    const persistedRows = persistSourcingRunChunk.mock.calls[0]![0]
      .rows as readonly {
      matchRank: number;
      matchScore: number | null;
      providerRank: number;
    }[];
    expect(persistedRows).toHaveLength(2);
    const noMatchRow = persistedRows.find((row) => row.providerRank === 1)!;
    const matchRow = persistedRows.find((row) => row.providerRank === 2)!;
    // The Ramp match (provider rank 2) outscores the non-match (provider
    // rank 1) and is ranked first even though it arrived second.
    expect(matchRow.matchScore).toBe(100);
    expect(matchRow.matchRank).toBe(1);
    expect(noMatchRow.matchScore).toBe(0);
    expect(noMatchRow.matchRank).toBe(2);
  });

  it("maps an ambiguous search outcome to sourcing_search_outcome_unknown and never calls it twice", async () => {
    const port = fakePort({
      claimSourcingRun: vi.fn().mockResolvedValue(claimed),
      failSourcingRun: vi.fn().mockResolvedValue({ outcome: "failed" }),
    });
    const search = fakeSearch({
      dispatched: true,
      metadata: { creditsUsedMilli: null },
      outcome: "ambiguous",
    });
    const result = await runSourcingRun(port, search, "job-1", clock);
    expect(result).toMatchObject({
      failureCode: "sourcing_search_outcome_unknown",
      outcome: "failed",
    });
    expect(search.search).toHaveBeenCalledTimes(1);
  });

  it("maps a thrown search error to sourcing_search_outcome_unknown", async () => {
    const port = fakePort({
      claimSourcingRun: vi.fn().mockResolvedValue(claimed),
      failSourcingRun: vi.fn().mockResolvedValue({ outcome: "failed" }),
    });
    const search: SourcingRunSearchPort = {
      provider: "crust",
      search: vi.fn().mockRejectedValue(new Error("network exploded")),
    };
    const result = await runSourcingRun(port, search, "job-1", clock);
    expect(result).toMatchObject({
      failureCode: "sourcing_search_outcome_unknown",
      outcome: "failed",
    });
  });

  it("stops and returns incomplete when a chunk write is stale, without completing", async () => {
    const port = fakePort({
      claimSourcingRun: vi.fn().mockResolvedValue(claimed),
      persistSourcingRunChunk: vi.fn().mockResolvedValue({
        identityConflictCount: 0,
        outcome: "stale",
        persistedCount: 0,
      }),
      completeSourcingRun: vi.fn(),
    });
    const search = fakeSearch({
      dispatched: true,
      metadata: { creditsUsedMilli: 100 },
      nextCursor: null,
      cursorState: "unreported",
      outcome: "accepted",
      totalCount: null,
      profiles: [
        { basic_profile: { name: "Jane Doe" }, crustdata_person_id: "crust-1" },
      ],
    });
    const result = await runSourcingRun(port, search, "job-1", clock);
    expect(result).toEqual({ outcome: "incomplete" });
    expect(port.completeSourcingRun).not.toHaveBeenCalled();
  });
});

describe("loadSourcingRunResultsPage", () => {
  it("maps a loaded page", async () => {
    const portResult: LoadSourcingRunResultsPagePortResult = {
      companyOptions: [],
      pagination: {
        page: 1,
        pageSize: 25,
        totalCount: 0,
        totalPages: 0,
        rangeStart: 0,
        rangeEnd: 0,
        hasPrevious: false,
        hasNext: false,
      },
      outcome: "loaded",
      rows: [],
      run: {
        batchSize: 300,
        completedAt: new Date(),
        createdAt: new Date(),
        failureCode: null,
        eligibleCount: 0,
        scoredCount: 0,
        missingCount: 0,
        evaluationJobId: null,
        id: "run-1",
        judgementCriteriaCount: 0,
        netNewCount: 0,
        returnedCount: 0,
        runNumber: 1,
        status: "completed",
        kind: "legacy",
        matchCount: 0,
        nearMissCount: 0,
        hiddenCount: 0,
        pendingJudgementCount: 0,
        requestedByName: null,
        source: "crust_search",
      },
    };
    const port = fakePort({
      loadSourcingRunResultsPage: vi.fn().mockResolvedValue(portResult),
    });
    const result = await loadSourcingRunResultsPage(port, {
      ...actor,
      page: 1,
      pageSize: 25,
      company: null,
      tier: "all",
      score: "all",
      roleId: "role-1",
      strategyId: "77777777-7777-4777-8777-777777777777",
    });
    expect(result.ok).toBe(true);
  });

  it("maps no_completed_run to a distinct not_found error", async () => {
    const port = fakePort({
      loadSourcingRunResultsPage: vi
        .fn()
        .mockResolvedValue({ outcome: "no_completed_run" }),
    });
    const result = await loadSourcingRunResultsPage(port, {
      ...actor,
      page: 1,
      pageSize: 25,
      company: null,
      tier: "all",
      score: "all",
      roleId: "role-1",
      strategyId: "77777777-7777-4777-8777-777777777777",
    });
    expect(result).toMatchObject({
      error: { code: "sourcing_run_results_no_completed_run" },
      ok: false,
    });
  });
});

describe("findRequestedSourcingRun", () => {
  const find: FindRequestedSourcingRunCommand = {
    ...actor,
    idempotencyKey: "44444444-4444-4444-8444-444444444444",
    roleId: "55555555-5555-4555-8555-555555555555",
    strategyId: "77777777-7777-4777-8777-777777777777",
  };
  const found = {
    outcome: "found",
    run: {
      companyId: "88888888-8888-4888-8888-888888888888",
      jobId: "99999999-9999-4999-8999-999999999999",
      outboxEventId: null,
      roleId: find.roleId,
      runId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      runNumber: 2,
      wasReplayed: true,
    },
  } as const;

  it("passes a valid lookup to the port and returns its answer", async () => {
    const port = { findRequestedSourcingRun: vi.fn().mockResolvedValue(found) };

    await expect(findRequestedSourcingRun(port, find)).resolves.toEqual(found);
    expect(port.findRequestedSourcingRun).toHaveBeenCalledWith(find);
  });

  it("passes the port's refusals through", async () => {
    for (const outcome of ["actor_forbidden", "not_found"] as const) {
      const port = {
        findRequestedSourcingRun: vi.fn().mockResolvedValue({ outcome }),
      };

      await expect(findRequestedSourcingRun(port, find)).resolves.toEqual({
        outcome,
      });
    }
  });

  it("refuses a malformed lookup before the port", async () => {
    const port = { findRequestedSourcingRun: vi.fn() };

    for (const bad of [
      { actorMemberId: "member" },
      { actorAuthUserId: "user" },
      { roleId: "role" },
      { strategyId: "strategy" },
      { idempotencyKey: "" },
      { idempotencyKey: "  " },
      { idempotencyKey: "k".repeat(201) },
    ]) {
      await expect(
        findRequestedSourcingRun(port, { ...find, ...bad }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(port.findRequestedSourcingRun).not.toHaveBeenCalled();
  });
});
