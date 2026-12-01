import {
  findPersonalDataMatches,
  findUnsafeEventValues,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  runAutonomousSourcingPersonaSearchStep,
  type AutonomousSourcingClaimedPersonaSearch,
  type AutonomousSourcingPersonaSearchStepDependencies,
  type AutonomousSourcingPersonaSearchWorkerPort,
  type ClaimAutonomousSourcingPersonaSearchResult,
  type ExaSourcingRunSearchOutcome,
  type ExaSourcingRunSearchPort,
  type ExaSourcingRunSearchRow,
  type MarkAutonomousSourcingPersonaSearchDispatchedResult,
  type PersistAutonomousSourcingPersonaResultsCommand,
  type PersistAutonomousSourcingPersonaResultsResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cycleId = id(1);
const claimToken = id(2);
const connectionId = id(3);
const now = new Date("2026-11-29T00:00:00.000Z");
const reserve = 17_000;

const criteria: AutonomousSourcingClaimedPersonaSearch["criteria"] = {
  blockedEmployers: [
    {
      domain: "client.example.test",
      name: "Client Company",
      providerCompanyId: null,
      targetCompanyId: null,
    },
  ],
  educationLevel: "bachelor",
  employment: "current",
  experienceYears: { max: 12, min: 3 },
  locations: ["London"],
  minTenureMonths: 12,
  pastEmployerProviderIds: ["exa-past"],
  pastEmployersNamed: true,
  sourceCompanies: [
    { providerCompanyId: "exa-company-1", targetCompanyId: id(201) },
    { providerCompanyId: "exa-company-2", targetCompanyId: id(202) },
  ],
  titles: ["Payments Engineer"],
};

const companySearch = (
  index: number,
  overrides: Partial<AutonomousSourcingClaimedPersonaSearch> = {},
): AutonomousSourcingClaimedPersonaSearch => ({
  criteria,
  numResults: 20,
  queryText: `Payments Engineer currently at Company ${String(index)}`,
  reserveMicroUsd: reserve,
  scope: "company",
  searchId: id(100 + index),
  targetCompanyId: id(201),
  ...overrides,
});

type PersonFields = {
  companyId?: string;
  companyName?: string;
  title?: string;
  from?: string;
  degree?: string | null;
  /** A job the person held and left at this company. */
  formerAt?: string;
};

/** One person Exa returned: at the given company now, with a past job at the named past employer. */
function person(n: number, fields: PersonFields = {}): ExaSourcingRunSearchRow {
  return {
    entity: {
      educationHistory: [
        {
          dates: { from: "2012-09-01", to: "2016-06-01" },
          degree:
            fields.degree === undefined ? "B.Sc. Computing" : fields.degree,
          institution: { id: null, name: "Synthetic University" },
        },
      ],
      firstName: "Synthetic",
      id: `exa-person-${String(n)}`,
      lastName: `Person${String(n)}`,
      location: "London, United Kingdom",
      name: `Synthetic Person${String(n)}`,
      workHistory: [
        {
          company: {
            id: fields.companyId ?? "exa-company-1",
            name: fields.companyName ?? "Company One",
          },
          dates: { from: fields.from ?? "2020-03-01", to: null },
          location: "London, United Kingdom",
          title: fields.title ?? "Senior Payments Engineer",
        },
        {
          company: { id: "exa-past", name: "Past Company" },
          dates: { from: "2016-07-01", to: "2020-02-01" },
          location: "Leeds, United Kingdom",
          title: "Software Engineer",
        },
        ...(fields.formerAt === undefined
          ? []
          : [
              {
                company: { id: fields.formerAt, name: "Former Company" },
                dates: { from: "2012-01-01", to: "2016-06-01" },
                location: "London, United Kingdom",
                title: "Payments Engineer",
              },
            ]),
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

type Doors = AutonomousSourcingPersonaSearchWorkerPort;

type Setup = Readonly<{
  claims?: readonly ClaimAutonomousSourcingPersonaSearchResult[];
  mark?: (
    index: number,
  ) => MarkAutonomousSourcingPersonaSearchDispatchedResult["outcome"];
  outcomes?: readonly (ExaSourcingRunSearchOutcome | Error)[];
  persist?: (
    index: number,
    command: PersistAutonomousSourcingPersonaResultsCommand,
  ) => PersistAutonomousSourcingPersonaResultsResult | Error;
  connection?: string | null;
  admissions?: readonly (
    | { outcome: "admitted" | "waiting"; nextEligibleAt: Date }
    | { outcome: "locked" | "unavailable" }
  )[];
  enabled?: boolean;
  budgetMilliseconds?: number;
  clockStepMilliseconds?: number;
}>;

const claimed = (
  index: number,
  overrides: Partial<AutonomousSourcingClaimedPersonaSearch> = {},
): ClaimAutonomousSourcingPersonaSearchResult => ({
  outcome: "claimed",
  search: companySearch(index, overrides),
});

function setup(options: Setup = {}) {
  let claimCalls = 0;
  let markCalls = 0;
  let persistCalls = 0;
  let searchCalls = 0;
  let admissionCalls = 0;
  let clock = now.getTime();
  const claims = options.claims ?? [claimed(1), claimed(2)];
  const settle = vi.fn<Doors["settleAutonomousSourcingPersonaSearch"]>(
    async () => ({ outcome: "settled" }),
  );
  const doors = {
    claimAutonomousSourcingPersonaSearch: vi.fn<
      Doors["claimAutonomousSourcingPersonaSearch"]
    >(async () => {
      const next = claims[claimCalls] ?? { outcome: "done" as const };
      claimCalls += 1;
      return next;
    }),
    markAutonomousSourcingPersonaSearchDispatched: vi.fn<
      Doors["markAutonomousSourcingPersonaSearchDispatched"]
    >(async () => {
      const outcome = options.mark?.(markCalls) ?? "dispatched";
      markCalls += 1;
      return outcome === "dispatched"
        ? {
            claimToken,
            leaseExpiresAt: "2026-11-29T00:11:00.000Z",
            numResults: 20,
            outcome,
          }
        : { outcome };
    }),
    persistAutonomousSourcingPersonaResults: vi.fn<
      Doors["persistAutonomousSourcingPersonaResults"]
    >(async (command) => {
      const result = options.persist?.(persistCalls, command) ?? {
        duplicateCount: 0,
        excludedEmployerCount: 0,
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
    settleAutonomousSourcingPersonaSearch: settle,
  };
  const searchMock = vi.fn<ExaSourcingRunSearchPort["search"]>(async () => {
    const outcome = options.outcomes?.[searchCalls] ?? accepted([]);
    searchCalls += 1;
    if (outcome instanceof Error) throw outcome;
    return outcome;
  });
  const searchPort: ExaSourcingRunSearchPort = {
    provider: "exa",
    search: searchMock,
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
  const dependencies: AutonomousSourcingPersonaSearchStepDependencies = {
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
    rolePersonasEnabled: options.enabled ?? true,
    search: searchPort,
    sleep,
  };
  return { dependencies, doors, gate, searchMock, searchPort, settle, sleep };
}

describe("runAutonomousSourcingPersonaSearchStep", () => {
  it("makes one call a search with the stored text and stores only the people who pass the code check", async () => {
    const harness = setup({
      outcomes: [
        accepted([
          person(1),
          person(2, { companyId: "exa-company-2", companyName: "Company Two" }),
          person(3, { title: "Head of Sales" }),
          person(4, { degree: null }),
          person(5, { companyId: "exa-other", companyName: "Another Company" }),
          person(6, { companyId: "exa-client", companyName: "Client Company" }),
          { ...person(7), entity: null },
        ]),
        accepted([person(8)], null),
      ],
      persist: (index, command) => ({
        duplicateCount: index === 0 ? 1 : 0,
        excludedEmployerCount: 0,
        identityConflictCount: 0,
        outcome: "persisted",
        persistedCount: command.rows.length,
        pipelineCount: 0,
        redactedProfileCount: 0,
        suppressedCount: index === 0 ? 2 : 0,
      }),
    });
    const result = await runAutonomousSourcingPersonaSearchStep(
      harness.dependencies,
      { cycleId },
    );

    expect(harness.searchMock).toHaveBeenCalledTimes(2);
    expect(harness.searchMock).toHaveBeenNthCalledWith(
      1,
      {
        numResults: 20,
        query: "Payments Engineer currently at Company 1",
      },
      expect.objectContaining({ correlationId: cycleId }),
    );
    expect(
      harness.doors.markAutonomousSourcingPersonaSearchDispatched,
    ).toHaveBeenNthCalledWith(1, {
      queryText: "Payments Engineer currently at Company 1",
      searchId: id(101),
    });
    const first =
      harness.doors.persistAutonomousSourcingPersonaResults.mock.calls[0]![0];
    expect(first.rows).toHaveLength(2);
    expect(
      first.rows.map((row) => [
        row.providerPersonId,
        row.matchedTargetCompanyId,
      ]),
    ).toEqual([
      ["exa-person-1", id(201)],
      ["exa-person-2", id(202)],
    ]);
    expect(first.returnedCount).toBe(7);
    expect(first.filterCounts).toEqual({
      education: 1,
      employer: 2,
      excludedEmployer: 0,
      experience: 0,
      location: 0,
      pastEmployer: 0,
      quarantined: 1,
      tenure: 0,
      title: 1,
    });
    expect(first).toMatchObject({
      claimToken,
      costMicroUsd: 31_000,
      costReported: true,
      providerConnectionId: connectionId,
      searchId: id(101),
    });
    const second =
      harness.doors.persistAutonomousSourcingPersonaResults.mock.calls[1]![0];
    expect(second).toMatchObject({ costMicroUsd: null, costReported: false });
    expect(result).toEqual({
      duplicates: 1,
      outcome: "searches_done",
      retryAt: null,
      searched: 2,
      stopReason: null,
      stored: 3,
      suppressed: 2,
    });
    expect(harness.settle).not.toHaveBeenCalled();
  });

  it("counts a person now at the client as an excluded employer even when they once worked at a source company", async () => {
    const harness = setup({
      claims: [claimed(1, { criteria: { ...criteria, employment: "either" } })],
      outcomes: [
        accepted([
          person(1),
          person(2, {
            companyId: "exa-client",
            companyName: "Client Company Ltd",
            formerAt: "exa-company-1",
          }),
        ]),
      ],
    });
    await runAutonomousSourcingPersonaSearchStep(harness.dependencies, {
      cycleId,
    });
    const command =
      harness.doors.persistAutonomousSourcingPersonaResults.mock.calls[0]![0];
    expect(command.rows).toHaveLength(1);
    expect(command.filterCounts.excludedEmployer).toBe(1);
    expect(command.filterCounts.employer).toBe(0);
  });

  it("stores a market find with no target company", async () => {
    const harness = setup({
      claims: [claimed(1, { scope: "market", targetCompanyId: null })],
      outcomes: [
        accepted([
          person(1, { companyId: "exa-elsewhere", companyName: "Elsewhere" }),
          person(2, { companyId: "exa-client", companyName: "Client Company" }),
        ]),
      ],
    });
    const result = await runAutonomousSourcingPersonaSearchStep(
      harness.dependencies,
      { cycleId },
    );
    const command =
      harness.doors.persistAutonomousSourcingPersonaResults.mock.calls[0]![0];
    expect(command.rows.map((row) => row.matchedTargetCompanyId)).toEqual([
      null,
    ]);
    expect(command.filterCounts.excludedEmployer).toBe(1);
    expect(result.stored).toBe(1);
  });

  it("stops before any door when the role persona gate is off", async () => {
    const harness = setup({ enabled: false });
    const result = await runAutonomousSourcingPersonaSearchStep(
      harness.dependencies,
      { cycleId },
    );
    expect(result).toMatchObject({
      outcome: "searches_done",
      searched: 0,
      stopReason: "not_enabled",
    });
    expect(
      harness.doors.claimAutonomousSourcingPersonaSearch,
    ).not.toHaveBeenCalled();
    expect(harness.searchMock).not.toHaveBeenCalled();
    expect(
      harness.gate.ensureGlobalProviderConnectionId,
    ).not.toHaveBeenCalled();
  });

  it("settles a thrown call and an ambiguous one as ambiguous, never repeats them, and goes on", async () => {
    const harness = setup({
      claims: [claimed(1), claimed(2), claimed(3)],
      outcomes: [
        new Error("socket hang up"),
        {
          dispatched: true,
          errorCode: "provider_timeout",
          metadata: { ...metadata, costMicroUsd: 2_500 },
          outcome: "ambiguous",
        },
        accepted([person(1)]),
      ],
    });
    const result = await runAutonomousSourcingPersonaSearchStep(
      harness.dependencies,
      { cycleId },
    );
    expect(harness.searchMock).toHaveBeenCalledTimes(3);
    expect(harness.settle.mock.calls.map(([command]) => command)).toEqual([
      {
        costMicroUsd: null,
        costReported: false,
        failureReason: "search_outcome_unknown",
        outcome: "ambiguous",
        searchId: id(101),
      },
      {
        costMicroUsd: 2_500,
        costReported: true,
        failureReason: "search_outcome_unknown",
        outcome: "ambiguous",
        searchId: id(102),
      },
    ]);
    expect(result).toMatchObject({
      outcome: "searches_done",
      searched: 3,
      stored: 1,
    });
    expect(
      harness.doors.persistAutonomousSourcingPersonaResults,
    ).toHaveBeenCalledTimes(1);
  });

  it("settles a failed call at its reported cost and goes on to the next search", async () => {
    const harness = setup({
      outcomes: [
        {
          dispatched: true,
          errorCode: "provider_response_malformed",
          metadata: { ...metadata, costMicroUsd: 3_300 },
          outcome: "failed",
          retryable: false,
        },
        accepted([person(1)]),
      ],
    });
    const result = await runAutonomousSourcingPersonaSearchStep(
      harness.dependencies,
      { cycleId },
    );
    expect(harness.settle).toHaveBeenCalledWith({
      costMicroUsd: 3_300,
      costReported: true,
      failureReason: "provider_response_malformed",
      outcome: "failed",
      searchId: id(101),
    });
    expect(result).toMatchObject({
      outcome: "searches_done",
      searched: 2,
      stopReason: null,
    });
  });

  it("records a cooldown when the provider rate limits, settles the search failed and stops", async () => {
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
    const result = await runAutonomousSourcingPersonaSearchStep(
      harness.dependencies,
      { cycleId },
    );
    expect(harness.gate.recordExaRateCooldown).toHaveBeenCalledWith({
      admissionId: id(101),
      retryAfterMs: 7_000,
    });
    expect(harness.settle).toHaveBeenCalledWith({
      costMicroUsd: null,
      costReported: false,
      failureReason: "provider_rate_limited",
      outcome: "failed",
      searchId: id(101),
    });
    expect(harness.searchMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      outcome: "searches_done",
      stopReason: "provider_rate_limited",
    });
  });

  it.each([
    "provider_not_configured",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_not_entitled",
  ] as const)(
    "stops the round on %s after settling the search",
    async (code) => {
      const harness = setup({
        outcomes: [
          {
            dispatched: false,
            errorCode: code,
            metadata,
            outcome: "failed",
            retryable: false,
          },
        ],
      });
      const result = await runAutonomousSourcingPersonaSearchStep(
        harness.dependencies,
        { cycleId },
      );
      expect(harness.settle).toHaveBeenCalledWith(
        expect.objectContaining({ failureReason: code, outcome: "failed" }),
      );
      expect(harness.searchMock).toHaveBeenCalledTimes(1);
      expect(result.stopReason).toBe("provider_unavailable");
    },
  );

  it("settles a search whose people were refused as failed so it is never sent again", async () => {
    const connection = setup({
      claims: [claimed(1), claimed(2)],
      outcomes: [accepted([person(1)]), accepted([person(2)])],
      persist: () => ({ outcome: "connection_unavailable" }),
    });
    const stopped = await runAutonomousSourcingPersonaSearchStep(
      connection.dependencies,
      { cycleId },
    );
    expect(connection.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        failureReason: "configuration_unavailable",
        outcome: "failed",
        searchId: id(101),
      }),
    );
    expect(connection.searchMock).toHaveBeenCalledTimes(1);
    expect(stopped.stopReason).toBe("provider_unavailable");

    for (const outcome of [
      "stale",
      "lease_expired",
      "already_settled",
    ] as const) {
      const lapsed = setup({
        outcomes: [accepted([person(1)]), accepted([person(2)])],
        persist: () => ({ outcome }),
      });
      const result = await runAutonomousSourcingPersonaSearchStep(
        lapsed.dependencies,
        { cycleId },
      );
      expect(lapsed.settle).toHaveBeenCalledWith(
        expect.objectContaining({
          failureReason: "results_not_stored",
          outcome: "failed",
        }),
      );
      expect(lapsed.searchMock).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ outcome: "stale", searched: 1 });
    }

    const refused = setup({
      outcomes: [accepted([person(1)])],
      persist: () => ({ outcome: "invalid_request" }),
    });
    await expect(
      runAutonomousSourcingPersonaSearchStep(refused.dependencies, { cycleId }),
    ).rejects.toThrow("autonomous_sourcing_persona_search_persist_refused");
    expect(refused.settle).toHaveBeenCalledTimes(1);
  });

  it("lets a throw from the persist door propagate so the next claim interrupts the search", async () => {
    const harness = setup({
      outcomes: [accepted([person(1)])],
      persist: () => new Error("connection reset"),
    });
    await expect(
      runAutonomousSourcingPersonaSearchStep(harness.dependencies, { cycleId }),
    ).rejects.toThrow("connection reset");
    expect(harness.settle).not.toHaveBeenCalled();
  });

  it.each([
    ["claim", "not_enabled"],
    ["claim", "role_inactive"],
    ["claim", "cycle_cap_reached"],
    ["claim", "monthly_cap_reached"],
    ["mark", "not_enabled"],
    ["mark", "role_inactive"],
    ["mark", "cycle_cap_reached"],
    ["mark", "monthly_cap_reached"],
  ] as const)(
    "stops with the door's reason when the %s door answers %s",
    async (door, reason) => {
      const harness = setup({
        ...(door === "claim"
          ? { claims: [{ outcome: reason }, claimed(1)] }
          : { mark: () => reason }),
      });
      const result = await runAutonomousSourcingPersonaSearchStep(
        harness.dependencies,
        { cycleId },
      );
      expect(result).toMatchObject({
        outcome: "searches_done",
        searched: 0,
        stopReason: reason,
      });
      expect(harness.searchMock).not.toHaveBeenCalled();
    },
  );

  it("waits when a normal sourcing search is active, at the claim or the dispatch", async () => {
    for (const options of [
      { claims: [{ outcome: "waiting" as const }] },
      { mark: () => "waiting" as const },
    ]) {
      const harness = setup(options);
      const result = await runAutonomousSourcingPersonaSearchStep(
        harness.dependencies,
        { cycleId },
      );
      expect(result.outcome).toBe("searches_waiting");
      expect(harness.searchMock).not.toHaveBeenCalled();
    }
  });

  it("finishes at once when the cycle has no search, no plan or another mode", async () => {
    for (const outcome of [
      "done",
      "not_planned",
      "not_role_personas",
    ] as const) {
      const harness = setup({ claims: [{ outcome }] });
      const result = await runAutonomousSourcingPersonaSearchStep(
        harness.dependencies,
        { cycleId },
      );
      expect(result).toMatchObject({ outcome: "searches_done", searched: 0 });
      expect(harness.gate.admitExaRequest).not.toHaveBeenCalled();
    }
  });

  it("reports a cycle that is stale or unknown", async () => {
    const stale = setup({ claims: [{ outcome: "stale" }] });
    expect(
      (
        await runAutonomousSourcingPersonaSearchStep(stale.dependencies, {
          cycleId,
        })
      ).outcome,
    ).toBe("stale");
    const missing = setup({ claims: [{ outcome: "not_found" }] });
    expect(
      (
        await runAutonomousSourcingPersonaSearchStep(missing.dependencies, {
          cycleId,
        })
      ).outcome,
    ).toBe("not_found");
    const invalid = setup({ claims: [{ outcome: "invalid_request" }] });
    expect(
      (
        await runAutonomousSourcingPersonaSearchStep(invalid.dependencies, {
          cycleId,
        })
      ).outcome,
    ).toBe("stale");
    const unknownSearch = setup({ mark: () => "not_found" });
    expect(
      (
        await runAutonomousSourcingPersonaSearchStep(
          unknownSearch.dependencies,
          { cycleId },
        )
      ).outcome,
    ).toBe("not_found");
    const refusedText = setup({ mark: () => "invalid_request" });
    expect(
      (
        await runAutonomousSourcingPersonaSearchStep(refusedText.dependencies, {
          cycleId,
        })
      ).outcome,
    ).toBe("stale");
  });

  it.each([
    "already_dispatched",
    "already_settled",
    "persona_retired",
    "company_skipped",
  ] as const)(
    "makes no call for a search the dispatch door answers %s and goes on to the next",
    async (answer) => {
      const harness = setup({
        claims: [claimed(1), claimed(2)],
        mark: (index) => (index === 0 ? answer : "dispatched"),
        outcomes: [accepted([person(1)])],
      });
      const result = await runAutonomousSourcingPersonaSearchStep(
        harness.dependencies,
        { cycleId },
      );
      expect(harness.searchMock).toHaveBeenCalledTimes(1);
      expect(
        harness.doors.markAutonomousSourcingPersonaSearchDispatched,
      ).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({
        outcome: "searches_done",
        searched: 1,
        stored: 1,
      });
    },
  );

  it("stops without a call when there is no Exa connection or the gate refuses the engine", async () => {
    const noConnection = setup({ connection: null });
    expect(
      (
        await runAutonomousSourcingPersonaSearchStep(
          noConnection.dependencies,
          { cycleId },
        )
      ).stopReason,
    ).toBe("provider_unavailable");
    expect(
      noConnection.doors.markAutonomousSourcingPersonaSearchDispatched,
    ).not.toHaveBeenCalled();
    const unavailable = setup({ admissions: [{ outcome: "unavailable" }] });
    expect(
      (
        await runAutonomousSourcingPersonaSearchStep(unavailable.dependencies, {
          cycleId,
        })
      ).stopReason,
    ).toBe("provider_unavailable");
    expect(unavailable.searchMock).not.toHaveBeenCalled();
  });

  it("yields before marking a search when the shared gate asks for a long wait", async () => {
    const retry = new Date(now.getTime() + 60_000);
    const harness = setup({
      admissions: [{ nextEligibleAt: retry, outcome: "waiting" }],
    });
    const result = await runAutonomousSourcingPersonaSearchStep(
      harness.dependencies,
      { cycleId },
    );
    expect(result).toMatchObject({
      outcome: "searches_yielded",
      retryAt: retry.toISOString(),
      searched: 0,
    });
    expect(
      harness.doors.markAutonomousSourcingPersonaSearchDispatched,
    ).not.toHaveBeenCalled();
  });

  it("yields when the budget is spent and leaves the rest planned", async () => {
    const harness = setup({
      budgetMilliseconds: 100_000,
      claims: [claimed(1), claimed(2), claimed(3)],
      clockStepMilliseconds: 30_000,
      outcomes: [
        accepted([person(1)]),
        accepted([person(2)]),
        accepted([person(3)]),
      ],
    });
    const result = await runAutonomousSourcingPersonaSearchStep(
      harness.dependencies,
      { cycleId },
    );
    expect(result.outcome).toBe("searches_yielded");
    expect(harness.searchMock.mock.calls.length).toBeLessThan(3);
  });

  it("carries counts and codes only: no step result or port call but the persisted rows holds personal data", async () => {
    const dirty = (n: number): ExaSourcingRunSearchRow => ({
      ...person(n),
      entity: {
        ...person(n).entity!,
        name: `Priya Raghunathan${String(n)}`,
      },
      text: `Reach Priya at priya${String(n)}@example.com or +44 20 7946 0958`,
    });
    const harness = setup({
      claims: [claimed(1)],
      outcomes: [
        accepted([dirty(1), dirty(2), person(3, { title: "Head of Sales" })]),
      ],
      persist: (_index, command) => ({
        duplicateCount: 0,
        excludedEmployerCount: 0,
        identityConflictCount: 0,
        outcome: "persisted",
        persistedCount: command.rows.length,
        pipelineCount: 0,
        redactedProfileCount: 0,
        suppressedCount: 0,
      }),
    });
    const result = await runAutonomousSourcingPersonaSearchStep(
      harness.dependencies,
      { cycleId },
    );
    expect(findUnsafeEventValues(result)).toEqual([]);
    expect(findPersonalDataMatches(JSON.stringify(result))).toEqual([]);
    const calls = [
      ...harness.doors.claimAutonomousSourcingPersonaSearch.mock.calls,
      ...harness.doors.markAutonomousSourcingPersonaSearchDispatched.mock.calls,
      ...harness.doors.settleAutonomousSourcingPersonaSearch.mock.calls,
      ...harness.gate.admitExaRequest.mock.calls,
      ...harness.gate.recordExaRateCooldown.mock.calls,
    ];
    expect(findPersonalDataMatches(JSON.stringify(calls))).toEqual([]);
    expect(
      findUnsafeEventValues([
        ...harness.doors.claimAutonomousSourcingPersonaSearch.mock.calls,
        ...harness.doors.settleAutonomousSourcingPersonaSearch.mock.calls,
        ...harness.gate.admitExaRequest.mock.calls,
        ...harness.gate.recordExaRateCooldown.mock.calls,
      ]),
    ).toEqual([]);
    const persisted =
      harness.doors.persistAutonomousSourcingPersonaResults.mock.calls[0]![0];
    expect(
      findPersonalDataMatches(
        JSON.stringify({
          ...persisted,
          rows: undefined,
          claimToken: undefined,
        }),
      ),
    ).toEqual([]);
    // The canary can fire: the stored rows are where a profile link legitimately is.
    expect(
      findPersonalDataMatches(JSON.stringify(persisted.rows)).length,
    ).toBeGreaterThan(0);
    expect(persisted.rows).toHaveLength(2);
  });
});
