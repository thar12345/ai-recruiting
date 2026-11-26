import type { AutonomousSourcingStoredPersona } from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  runAutonomousSourcingSearchStep,
  type AutonomousSourcingPendingSearch,
  type AutonomousSourcingSearchStepDependencies,
  type ClaimAutonomousSourcingSearchPortResult,
  type ClaimAutonomousSourcingSearchStagePortResult,
  type ExaSourcingRunSearchOutcome,
  type ExaSourcingRunSearchPort,
  type ExaSourcingRunSearchRow,
  type MarkAutonomousSourcingSearchDispatchedPortResult,
  type PersistAutonomousSourcingResultsCommand,
  type PersistAutonomousSourcingResultsPortResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cycleId = id(1);
const claimToken = id(2);
const connectionId = id(3);
const now = new Date("2026-11-01T00:00:00.000Z");

const persona: AutonomousSourcingStoredPersona = {
  company: { providerCompanyId: "exa-company-1", targetCompanyId: id(10) },
  education: null,
  employment: "current",
  experienceYears: { max: 12, min: 5 },
  locations: ["London"],
  minTenureMonths: 12,
  rationale: "Senior engineers who run payment systems at scale.",
  schemaVersion: 1,
  sourceGroup: "mentioned",
  titles: ["Staff Engineer", "Engineering Manager"],
};

const search = (
  index: number,
  overrides: Partial<AutonomousSourcingPendingSearch> = {},
): AutonomousSourcingPendingSearch => ({
  companyDomain: "acme.example",
  companyName: `Acme ${String(index)}`,
  numResults: 12,
  persona,
  personaVersionId: id(300 + index),
  providerCompanyId: "exa-company-1",
  searchId: id(100 + index),
  targetCompanyId: id(200 + index),
  ...overrides,
});

/** One person Exa returned: at the company with the given id, in the given role. */
function person(
  n: number,
  fields: { companyId?: string; title?: string; from?: string } = {},
): ExaSourcingRunSearchRow {
  return {
    entity: {
      educationHistory: [],
      firstName: "Synthetic",
      id: `exa-person-${String(n)}`,
      lastName: `Person${String(n)}`,
      location: "London, United Kingdom",
      name: `Synthetic Person${String(n)}`,
      workHistory: [
        {
          company: { id: fields.companyId ?? "exa-company-1", name: "Acme" },
          dates: { from: fields.from ?? "2016-03-01", to: null },
          location: "London, United Kingdom",
          title: fields.title ?? "Staff Software Engineer",
        },
      ],
    },
    image: null,
    publishedDate: null,
    text: null,
    title: null,
    url: `https://www.linkedin.com/in/synthetic-person-${String(n)}`,
  };
}

const metadata = { costMicroUsd: 31_000, requestId: null, retryAfterMs: null };
const accepted = (
  rows: readonly ExaSourcingRunSearchRow[],
  costMicroUsd: number | null = 31_000,
): ExaSourcingRunSearchOutcome => ({
  dispatched: true,
  metadata: { ...metadata, costMicroUsd },
  outcome: "accepted",
  value: rows,
});

type Setup = Readonly<{
  claim?: ClaimAutonomousSourcingSearchStagePortResult;
  pending?: readonly AutonomousSourcingPendingSearch[];
  claimSearch?: (
    index: number,
  ) => ClaimAutonomousSourcingSearchPortResult["outcome"];
  mark?: (
    index: number,
  ) => MarkAutonomousSourcingSearchDispatchedPortResult["outcome"];
  outcomes?: readonly (ExaSourcingRunSearchOutcome | Error)[];
  persist?: (
    index: number,
    command: PersistAutonomousSourcingResultsCommand,
  ) => PersistAutonomousSourcingResultsPortResult | Error;
  connection?: string | null;
  admissions?: readonly (
    | { outcome: "admitted" | "waiting"; nextEligibleAt: Date }
    | { outcome: "locked" | "unavailable" }
  )[];
  release?: "released" | "stale" | "invalid_state";
  budgetMilliseconds?: number;
  clockStepMilliseconds?: number;
}>;

function setup(options: Setup = {}) {
  let claimCalls = 0;
  let markCalls = 0;
  let persistCalls = 0;
  let searchCalls = 0;
  let admissionCalls = 0;
  let clock = now.getTime();
  const pending = options.pending ?? [search(1), search(2)];
  const settle = vi.fn(async () => ({ outcome: "settled" as const }));
  const doors = {
    claimAutonomousSourcingSearch: vi.fn(async (command) => {
      if (command.skipReason !== null) {
        return { outcome: "skipped" as const };
      }
      const outcome = options.claimSearch?.(claimCalls) ?? "claimed";
      claimCalls += 1;
      return outcome === "claimed"
        ? { numResults: 12, outcome, reserveMicroUsd: 9_000 }
        : { outcome };
    }),
    claimAutonomousSourcingSearchStage: vi.fn(
      async (): Promise<ClaimAutonomousSourcingSearchStagePortResult> =>
        options.claim ?? {
          claimToken,
          leaseExpiresAt: "2026-11-01T00:11:00.000Z",
          outcome: "claimed",
          pending,
        },
    ),
    markAutonomousSourcingSearchDispatched: vi.fn(async () => {
      const outcome = options.mark?.(markCalls) ?? "dispatched";
      markCalls += 1;
      return { outcome };
    }),
    persistAutonomousSourcingResults: vi.fn(async (command) => {
      const result = options.persist?.(persistCalls, command) ?? {
        duplicateCount: 0,
        identityConflictCount: 0,
        outcome: "persisted" as const,
        persistedCount: command.rows.length,
        pipelineCount: 0,
        redactedProfileCount: 0,
        suppressedCount: 0,
      };
      persistCalls += 1;
      if (result instanceof Error) throw result;
      return result;
    }),
    releaseAutonomousSourcingCycle: vi.fn(async () => ({
      outcome: options.release ?? ("released" as const),
    })),
    settleAutonomousSourcingSearch: settle,
  };
  const searchPort: ExaSourcingRunSearchPort = {
    provider: "exa",
    search: vi.fn(async () => {
      const outcome = options.outcomes?.[searchCalls] ?? accepted([]);
      searchCalls += 1;
      if (outcome instanceof Error) throw outcome;
      return outcome;
    }),
  };
  const gate = {
    admitExaRequest: vi.fn(async () => {
      const scripted = options.admissions?.[admissionCalls];
      admissionCalls += 1;
      return scripted ?? { nextEligibleAt: now, outcome: "admitted" as const };
    }),
    ensureGlobalProviderConnectionId: vi.fn(async () =>
      options.connection === undefined ? connectionId : options.connection,
    ),
    recordExaRateCooldown: vi.fn(async () => undefined),
  };
  const sleep = vi.fn(async (milliseconds: number) => {
    clock += milliseconds;
  });
  const dependencies: AutonomousSourcingSearchStepDependencies = {
    ...(options.budgetMilliseconds === undefined
      ? {}
      : { budgetMilliseconds: options.budgetMilliseconds }),
    doors,
    gate,
    now: () => {
      const current = new Date(clock);
      clock += options.clockStepMilliseconds ?? 0;
      return current;
    },
    search: searchPort,
    sleep,
  };
  return { dependencies, doors, gate, searchPort, settle, sleep };
}

describe("runAutonomousSourcingSearchStep", () => {
  it("makes one call a search with the policy's result count and stores only the people who fit", async () => {
    const harness = setup({
      outcomes: [
        accepted([
          person(1),
          person(2, { companyId: "exa-company-2" }),
          person(3, { title: "Head of Sales" }),
          person(4, { from: "2026-08-01" }),
          { ...person(5), entity: null },
        ]),
        accepted([person(6)], null),
      ],
      persist: (index, command) => ({
        duplicateCount: 0,
        identityConflictCount: 0,
        outcome: "persisted",
        persistedCount: command.rows.length,
        pipelineCount: 0,
        redactedProfileCount: 0,
        suppressedCount: index === 0 ? 2 : 0,
      }),
    });
    const result = await runAutonomousSourcingSearchStep(harness.dependencies, {
      cycleId,
    });

    expect(harness.searchPort.search).toHaveBeenCalledTimes(2);
    expect(harness.searchPort.search).toHaveBeenNthCalledWith(
      1,
      {
        numResults: 12,
        query:
          "Staff Engineer or Engineering Manager currently at Acme 1 (acme.example) in London",
      },
      expect.objectContaining({ correlationId: cycleId }),
    );
    const first =
      harness.doors.persistAutonomousSourcingResults.mock.calls[0]![0];
    expect(first.rows).toHaveLength(1);
    expect(first.returnedCount).toBe(5);
    expect(first.filterCounts).toEqual({
      employer: 1,
      experience: 1,
      location: 0,
      quarantined: 1,
      tenure: 0,
      title: 1,
    });
    expect(first).toMatchObject({
      costMicroUsd: 31_000,
      costReported: true,
      providerConnectionId: connectionId,
    });
    const second =
      harness.doors.persistAutonomousSourcingResults.mock.calls[1]![0];
    expect(second).toMatchObject({ costMicroUsd: null, costReported: false });
    expect(result).toEqual({
      outcome: "searches_done",
      pending: 0,
      retryAt: null,
      searched: 2,
      stopReason: null,
      stored: 2,
      suppressed: 2,
    });
    expect(harness.doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(
      1,
    );
  });

  it("carries counts and codes only", async () => {
    const harness = setup({ outcomes: [accepted([person(1)]), accepted([])] });
    const result = await runAutonomousSourcingSearchStep(harness.dependencies, {
      cycleId,
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(/Synthetic|linkedin|Acme|exa-person/u);
  });

  it("never sends a query that mentions age or gender, and goes on", async () => {
    const harness = setup({
      pending: [
        search(1, { persona: { ...persona, titles: ["Female Engineer"] } }),
        search(2),
      ],
    });
    const result = await runAutonomousSourcingSearchStep(harness.dependencies, {
      cycleId,
    });
    expect(harness.doors.claimAutonomousSourcingSearch).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        searchId: id(101),
        skipReason: "query_refused",
      }),
    );
    expect(harness.searchPort.search).toHaveBeenCalledTimes(1);
    expect(
      harness.doors.markAutonomousSourcingSearchDispatched,
    ).toHaveBeenCalledTimes(1);
    expect(result.outcome).toBe("searches_done");
    expect(result.searched).toBe(1);
  });

  it.each([
    ["not_enabled"],
    ["role_inactive"],
    ["cycle_cap_reached"],
    ["monthly_cap_reached"],
  ] as const)("stops at the claim for %s before any call", async (reason) => {
    const harness = setup({ claimSearch: () => reason });
    const result = await runAutonomousSourcingSearchStep(harness.dependencies, {
      cycleId,
    });
    expect(harness.searchPort.search).not.toHaveBeenCalled();
    expect(harness.gate.admitExaRequest).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      outcome: "searches_done",
      pending: 2,
      stopReason: reason,
    });
    expect(harness.doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(
      1,
    );
  });

  it.each([
    ["not_enabled"],
    ["role_inactive"],
    ["cycle_cap_reached"],
    ["monthly_cap_reached"],
  ] as const)(
    "stops at the dispatch for %s before any call",
    async (reason) => {
      const harness = setup({ mark: () => reason });
      const result = await runAutonomousSourcingSearchStep(
        harness.dependencies,
        {
          cycleId,
        },
      );
      expect(harness.searchPort.search).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        outcome: "searches_done",
        stopReason: reason,
      });
    },
  );

  it("waits, releasing the claim, while a normal search is active, at the claim or the dispatch", async () => {
    const atClaim = setup({ claimSearch: () => "waiting" });
    const first = await runAutonomousSourcingSearchStep(atClaim.dependencies, {
      cycleId,
    });
    expect(first).toMatchObject({ outcome: "searches_waiting", pending: 2 });
    expect(atClaim.searchPort.search).not.toHaveBeenCalled();
    expect(atClaim.doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(
      1,
    );

    const atMark = setup({ mark: () => "waiting" });
    const second = await runAutonomousSourcingSearchStep(atMark.dependencies, {
      cycleId,
    });
    expect(second.outcome).toBe("searches_waiting");
    expect(atMark.searchPort.search).not.toHaveBeenCalled();
  });

  it("settles a call that throws as uncertain and sends the other searches", async () => {
    const harness = setup({
      outcomes: [new Error("socket hang up"), accepted([person(1)])],
    });
    const result = await runAutonomousSourcingSearchStep(harness.dependencies, {
      cycleId,
    });
    expect(harness.settle).toHaveBeenCalledWith({
      costMicroUsd: null,
      costReported: false,
      failureReason: "search_outcome_unknown",
      outcome: "ambiguous",
      searchId: id(101),
    });
    expect(harness.searchPort.search).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      outcome: "searches_done",
      searched: 2,
      stored: 1,
    });
  });

  it("settles an ambiguous answer with the cost the provider reported", async () => {
    const harness = setup({
      outcomes: [
        {
          dispatched: true,
          errorCode: "provider_timeout",
          metadata: { ...metadata, costMicroUsd: 12_000 },
          outcome: "ambiguous",
        },
        accepted([]),
      ],
    });
    await runAutonomousSourcingSearchStep(harness.dependencies, { cycleId });
    expect(harness.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        costMicroUsd: 12_000,
        costReported: true,
        outcome: "ambiguous",
      }),
    );
  });

  it("records the cooldown, settles a rate limit as not sent and stops", async () => {
    const harness = setup({
      outcomes: [
        {
          dispatched: true,
          errorCode: "provider_rate_limited",
          metadata: { ...metadata, costMicroUsd: null, retryAfterMs: 7_000 },
          outcome: "failed",
          retryable: true,
        },
      ],
    });
    const result = await runAutonomousSourcingSearchStep(harness.dependencies, {
      cycleId,
    });
    expect(harness.gate.recordExaRateCooldown).toHaveBeenCalledWith({
      admissionId: id(101),
      retryAfterMs: 7_000,
    });
    expect(harness.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        failureReason: "provider_rate_limited",
        outcome: "not_sent",
      }),
    );
    expect(harness.searchPort.search).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      outcome: "searches_done",
      stopReason: "provider_rate_limited",
    });
  });

  it("stops with provider_unavailable when the provider refuses the engine, and fails a search that reached it", async () => {
    const reached = setup({
      outcomes: [
        {
          dispatched: true,
          errorCode: "provider_authentication_failed",
          metadata: { ...metadata, costMicroUsd: null },
          outcome: "failed",
          retryable: false,
        },
      ],
    });
    const first = await runAutonomousSourcingSearchStep(reached.dependencies, {
      cycleId,
    });
    expect(reached.settle).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "failed" }),
    );
    expect(first.stopReason).toBe("provider_unavailable");

    const notSent = setup({
      outcomes: [
        {
          dispatched: false,
          errorCode: "provider_not_configured",
          metadata: { ...metadata, costMicroUsd: null },
          outcome: "failed",
          retryable: false,
        },
      ],
    });
    const second = await runAutonomousSourcingSearchStep(notSent.dependencies, {
      cycleId,
    });
    expect(notSent.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        failureReason: "provider_not_configured",
        outcome: "not_sent",
      }),
    );
    expect(second.stopReason).toBe("provider_unavailable");
  });

  it("fails any other provider error with its code and goes on", async () => {
    const harness = setup({
      outcomes: [
        {
          dispatched: true,
          errorCode: "provider_response_malformed",
          metadata: { ...metadata, costMicroUsd: 5_000 },
          outcome: "failed",
          retryable: false,
        },
        accepted([]),
      ],
    });
    const result = await runAutonomousSourcingSearchStep(harness.dependencies, {
      cycleId,
    });
    expect(harness.settle).toHaveBeenCalledWith({
      costMicroUsd: 5_000,
      costReported: true,
      failureReason: "provider_response_malformed",
      outcome: "failed",
      searchId: id(101),
    });
    expect(result).toMatchObject({ outcome: "searches_done", searched: 2 });
  });

  it("stops without a call when Exa has no connection", async () => {
    const harness = setup({ connection: null });
    const result = await runAutonomousSourcingSearchStep(harness.dependencies, {
      cycleId,
    });
    expect(harness.searchPort.search).not.toHaveBeenCalled();
    expect(
      harness.doors.markAutonomousSourcingSearchDispatched,
    ).not.toHaveBeenCalled();
    expect(result.stopReason).toBe("provider_unavailable");
  });

  it("settles a paid call whose people were not kept, so it is never sent again", async () => {
    const stale = setup({
      outcomes: [accepted([person(1)])],
      persist: () => ({ outcome: "stale" }),
    });
    const result = await runAutonomousSourcingSearchStep(stale.dependencies, {
      cycleId,
    });
    expect(stale.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        costMicroUsd: 31_000,
        failureReason: "results_not_stored",
        outcome: "failed",
      }),
    );
    expect(result.outcome).toBe("busy");
    expect(stale.searchPort.search).toHaveBeenCalledTimes(1);
    expect(stale.doors.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();

    const unavailable = setup({
      outcomes: [accepted([person(1)])],
      persist: () => ({ outcome: "connection_unavailable" }),
    });
    const second = await runAutonomousSourcingSearchStep(
      unavailable.dependencies,
      {
        cycleId,
      },
    );
    expect(unavailable.settle).toHaveBeenCalledWith(
      expect.objectContaining({ failureReason: "configuration_unavailable" }),
    );
    expect(second.stopReason).toBe("provider_unavailable");

    const refused = setup({
      outcomes: [accepted([person(1)])],
      persist: () => ({ outcome: "invalid_request" }),
    });
    await expect(
      runAutonomousSourcingSearchStep(refused.dependencies, { cycleId }),
    ).rejects.toThrow("autonomous_sourcing_search_persist_refused");
    expect(refused.settle).toHaveBeenCalledTimes(1);
  });

  it("lets a throw from the persist door propagate, leaving the search dispatched", async () => {
    const harness = setup({
      outcomes: [accepted([person(1)])],
      persist: () => new Error("database unavailable"),
    });
    await expect(
      runAutonomousSourcingSearchStep(harness.dependencies, { cycleId }),
    ).rejects.toThrow("database unavailable");
    expect(harness.settle).not.toHaveBeenCalled();
    expect(harness.searchPort.search).toHaveBeenCalledTimes(1);
  });

  it("yields and releases when the time budget cannot cover another search", async () => {
    const harness = setup({
      budgetMilliseconds: 100_000,
      clockStepMilliseconds: 40_000,
      outcomes: [accepted([]), accepted([])],
    });
    const result = await runAutonomousSourcingSearchStep(harness.dependencies, {
      cycleId,
    });
    expect(result.outcome).toBe("searches_yielded");
    expect(result.pending).toBeGreaterThan(0);
    expect(harness.doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(
      1,
    );
  });

  it("waits a short gate interval and yields with a time when the gate asks for longer", async () => {
    const soon = new Date(now.getTime() + 500);
    const short = setup({
      admissions: [{ nextEligibleAt: soon, outcome: "waiting" }],
      outcomes: [accepted([]), accepted([])],
    });
    const first = await runAutonomousSourcingSearchStep(short.dependencies, {
      cycleId,
    });
    expect(short.sleep).toHaveBeenCalledWith(500);
    expect(first.outcome).toBe("searches_done");

    const later = new Date(now.getTime() + 60_000);
    const long = setup({
      admissions: [{ nextEligibleAt: later, outcome: "waiting" }],
    });
    const second = await runAutonomousSourcingSearchStep(long.dependencies, {
      cycleId,
    });
    expect(second).toMatchObject({
      outcome: "searches_yielded",
      retryAt: later.toISOString(),
    });
    expect(long.searchPort.search).not.toHaveBeenCalled();
    expect(
      long.doors.markAutonomousSourcingSearchDispatched,
    ).not.toHaveBeenCalled();
    expect(long.doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
  });

  it("bounds the gate wait to a few attempts", async () => {
    const soon = new Date(now.getTime() + 10);
    const harness = setup({
      admissions: Array.from({ length: 10 }, () => ({
        nextEligibleAt: soon,
        outcome: "waiting" as const,
      })),
    });
    const result = await runAutonomousSourcingSearchStep(harness.dependencies, {
      cycleId,
    });
    expect(harness.gate.admitExaRequest).toHaveBeenCalledTimes(5);
    expect(result.outcome).toBe("searches_yielded");
  });

  it("stops when the shared gate is unavailable", async () => {
    const harness = setup({ admissions: [{ outcome: "unavailable" }] });
    const result = await runAutonomousSourcingSearchStep(harness.dependencies, {
      cycleId,
    });
    expect(harness.searchPort.search).not.toHaveBeenCalled();
    expect(result.stopReason).toBe("provider_unavailable");
  });

  it("skips a search already settled and never claims past a stale lease", async () => {
    const settled = setup({
      claimSearch: (index) => (index === 0 ? "already_settled" : "claimed"),
    });
    const first = await runAutonomousSourcingSearchStep(settled.dependencies, {
      cycleId,
    });
    expect(first.searched).toBe(1);

    const stale = setup({ mark: () => "stale" });
    const second = await runAutonomousSourcingSearchStep(stale.dependencies, {
      cycleId,
    });
    expect(second.outcome).toBe("stale");
    expect(stale.searchPort.search).not.toHaveBeenCalled();
  });

  it("returns the claim's own refusals without searching", async () => {
    for (const claim of [
      { outcome: "busy", retryAt: "2026-11-01T00:11:00.000Z" },
      { outcome: "stale" },
      { outcome: "not_found" },
    ] as const) {
      const harness = setup({ claim });
      const result = await runAutonomousSourcingSearchStep(
        harness.dependencies,
        {
          cycleId,
        },
      );
      expect(result.outcome).toBe(claim.outcome);
      expect(result.retryAt).toBe(
        claim.outcome === "busy" ? claim.retryAt : null,
      );
      expect(harness.searchPort.search).not.toHaveBeenCalled();
    }
    const invalid = setup({ claim: { outcome: "invalid_state" } });
    const done = await runAutonomousSourcingSearchStep(invalid.dependencies, {
      cycleId,
    });
    expect(done.outcome).toBe("searches_done");
  });

  it("is stale when the claim cannot be released", async () => {
    const harness = setup({ release: "stale" });
    const result = await runAutonomousSourcingSearchStep(harness.dependencies, {
      cycleId,
    });
    expect(result.outcome).toBe("stale");
  });
});
