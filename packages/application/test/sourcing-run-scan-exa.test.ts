import { describe, expect, it, vi } from "vitest";

import {
  sourcingChecklistSpecV2Schema,
  sourcingQueryPlanBaseCostMicroUsd,
  type SourcingChatComponent,
  type SourcingRunScoredRow,
} from "@provena/contracts";

import type { CompanyFactsView } from "../src/sourcing-company-facts.ts";
import type { SourcingCompanyLookupPort } from "../src/sourcing-company-lookup-port.ts";
import type { SourcingEvidenceWarningSink } from "../src/sourcing-evidence-warning.ts";
import type {
  ExaScanAdmission,
  ExaScanPersistChunkResult,
  SettleExaScanPageCommand,
  SourcingExaRunScanStore,
} from "../src/sourcing-run-scan-exa.ts";
import {
  runSourcingScanPage,
  type ClaimSourcingScanPagePortResult,
  type RunSourcingScanPageOutcome,
  type SourcingRunScanCompanyFactsPorts,
  type SourcingRunScanPort,
} from "../src/sourcing-run-scan.ts";
import type {
  ExaCallOutcome,
  ExaSourcingRunSearchPort,
  ExaSourcingRunSearchRow,
  SourcingRunSearchPort,
} from "../src/sourcing-run-search-port.ts";

const ids = Object.freeze({
  claim: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  company: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  connection: "99999999-9999-4999-8999-999999999999",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  role: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  run: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
});

const never: SourcingRunSearchPort = {
  provider: "crust",
  search: async () => {
    throw new Error("The Crust search is never called for an Exa run.");
  },
};

const requirement = (id: string, rule: Record<string, unknown>) => ({
  allowance: { max: null, min: null },
  id,
  label: id,
  origin: "agent",
  rule,
});

function specFor(
  variants: readonly { numResults: number; query: string }[],
  options: {
    definitions?: readonly Record<string, unknown>[];
    requirements?: readonly ReturnType<typeof requirement>[];
  } = {},
) {
  return sourcingChecklistSpecV2Schema.parse({
    definitions: options.definitions ?? [],
    kind: "checklist",
    notes: { answers: [], assumptions: [] },
    queryPlan: { schemaVersion: 1, variants },
    ranking: [],
    requirements: options.requirements ?? [
      requirement("tenure", { kind: "role_tenure_months", max: null, min: 1 }),
    ],
    schemaVersion: 2,
  });
}

const threeVariants = [
  { numResults: 10, query: "senior sales development representatives" },
  { numResults: 10, query: "sales development leads at funded startups" },
  { numResults: 10, query: "outbound sales specialists in fintech" },
];

function personRow(number: number): ExaSourcingRunSearchRow {
  return {
    image: null,
    entity: {
      educationHistory: [],
      firstName: "Synthetic",
      id: `synthetic-person-${String(number)}`,
      lastName: `Person${String(number)}`,
      location: "Synthetic City, Nowhere",
      name: `Synthetic Person${String(number)}`,
      workHistory: [
        {
          company: { id: "synthetic-company-1", name: "Northwind Synthetic" },
          dates: { from: "2025-01-01", to: null },
          location: null,
          title: "Senior SDR",
        },
      ],
    },
    publishedDate: null,
    text: null,
    title: `Synthetic Person${String(number)}`,
    url: `https://www.linkedin.com/in/synthetic-person-${String(number)}`,
  };
}

const rows = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => personRow(from + index));

const accepted = (
  value: readonly ExaSourcingRunSearchRow[],
  costMicroUsd: number | null = 7_000,
): ExaCallOutcome<readonly ExaSourcingRunSearchRow[]> => ({
  dispatched: true,
  metadata: { costMicroUsd, requestId: null, retryAfterMs: null },
  outcome: "accepted",
  value,
});

function scriptedSearch(
  ...outcomes: (ExaCallOutcome<readonly ExaSourcingRunSearchRow[]> | Error)[]
): ExaSourcingRunSearchPort & {
  requests: { numResults: number; query: string }[];
} {
  const requests: { numResults: number; query: string }[] = [];
  return {
    provider: "exa",
    requests,
    search: async (request) => {
      requests.push({ ...request });
      const next =
        outcomes[Math.min(requests.length - 1, outcomes.length - 1)]!;
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

type Page = {
  costMicroUsd: number | null;
  cursorOut: string | null;
  cursorState: string | null;
  id: string;
  index: number;
  ordinal: number;
  status: "ambiguous" | "claimed" | "dispatched" | "failed" | "persisted";
};

/**
 * A scan job's database, answering the claim the way the amended
 * `claim_sourcing_run_page_v2` does: a page's variant follows the previous
 * page's, a previous page that reported provider_exhausted stops the run
 * before any cap, and the dollar cap is checked against the variant's price.
 */
function createDatabase(
  spec: ReturnType<typeof specFor>,
  options: {
    costCapMicroUsd?: number;
    connectionId?: string | null;
    persistChunk?: (
      rows: readonly SourcingRunScoredRow[],
    ) => ExaScanPersistChunkResult | undefined;
    suppressedUrls?: readonly string[];
    variantCap?: number;
  } = {},
) {
  const variants = spec.queryPlan.variants;
  const state = {
    admissions: [] as ExaScanAdmission[],
    admitCalls: [] as { endpoint: string; queriesPerSecond: number }[],
    completed: [] as { stopReason: string | null }[],
    cooldowns: [] as { admissionId: string; retryAfterMs: number }[],
    costMicroUsd: 0,
    failureCode: null as string | null,
    pages: [] as Page[],
    persisted: [] as SourcingRunScoredRow[],
    persistedPeople: new Set<string>(),
    running: true,
    settles: [] as SettleExaScanPageCommand[],
    suppressedTotal: 0,
    turns: [] as SourcingChatComponent[],
  };
  const costCap = options.costCapMicroUsd ?? 2_500_000;
  const variantCap = options.variantCap ?? variants.length;
  const price = (index: number) =>
    sourcingQueryPlanBaseCostMicroUsd +
    Math.max(0, variants[index]!.numResults - 10) * 1_000;
  let tokens = 0;
  const token = () =>
    `aaaaaaaa-aaaa-4aaa-8aaa-${String(++tokens).padStart(12, "0")}`;

  const exaClaim = (page: Page): ClaimSourcingScanPagePortResult => ({
    claimToken: token(),
    companyId: ids.company,
    cursorIn: null,
    jobId: ids.job,
    outcome: "page",
    pageId: page.id,
    pageOrdinal: page.ordinal,
    pageSize: 100,
    poolAsOfDate: "2026-10-15",
    remainingCostMicroUsd: Math.max(0, costCap - state.costMicroUsd),
    remainingCreditMilli: null,
    roleId: ids.role,
    runId: ids.run,
    specJson: spec,
    variant: { ...variants[page.index]!, index: page.index },
  });

  const port = {
    claimSourcingScanPage: vi.fn(
      async (
        _jobId: string,
        ordinal: number,
      ): Promise<ClaimSourcingScanPagePortResult> => {
        if (!state.running) return { outcome: "already_settled" };
        const existing = state.pages.find((page) => page.ordinal === ordinal);
        if (existing !== undefined) {
          if (existing.status === "persisted")
            return { outcome: "already_persisted" };
          if (existing.status === "failed" || existing.status === "ambiguous") {
            return { outcome: "already_settled" };
          }
          if (existing.status === "dispatched") {
            existing.status = "ambiguous";
            state.running = false;
            state.failureCode = "sourcing_search_outcome_unknown";
            return { outcome: "ambiguous" };
          }
          return exaClaim(existing);
        }
        const previous = state.pages[state.pages.length - 1];
        let stopReason: string | null = null;
        if (previous?.cursorState === "provider_exhausted") {
          stopReason = "pool_exhausted";
        }
        const index = previous === undefined ? 0 : previous.index + 1;
        if (
          stopReason === null &&
          (ordinal > variantCap || index >= variants.length)
        ) {
          stopReason = "page_cap";
        }
        if (
          stopReason === null &&
          state.costMicroUsd + price(index) > costCap
        ) {
          stopReason = "credit_cap";
        }
        if (stopReason !== null) {
          return {
            claimToken: token(),
            jobId: ids.job,
            outcome: "stop",
            runId: ids.run,
            specJson: spec,
            stopReason: stopReason as never,
          };
        }
        const page: Page = {
          costMicroUsd: null,
          cursorOut: null,
          cursorState: null,
          id: `cccccccc-cccc-4ccc-8ccc-${String(ordinal).padStart(12, "0")}`,
          index,
          ordinal,
          status: "claimed",
        };
        state.pages.push(page);
        return exaClaim(page);
      },
    ),
    completeSourcingRun: vi.fn(
      async (command: { stopReason?: string | null }) => {
        state.running = false;
        state.completed.push({ stopReason: command.stopReason ?? null });
        return {
          netNewCount: 0,
          outcome: "completed" as const,
          runId: ids.run,
        };
      },
    ),
    deadLetterSourcingScan: vi.fn(),
    markSourcingScanPageDispatched: vi.fn(
      async (command: {
        claimToken: string;
        jobId: string;
        pageId: string;
      }) => {
        const page = state.pages.find(
          (candidate) => candidate.id === command.pageId,
        )!;
        page.status = "dispatched";
        return { outcome: "dispatched" as const };
      },
    ),
    persistSourcingRunChunk: vi.fn(),
    recordCompanyCreditsUsed: vi.fn(),
    settleSourcingScanPage: vi.fn(
      async (command: { failureCode: string | null; pageId: string }) => {
        const page = state.pages.find(
          (candidate) => candidate.id === command.pageId,
        )!;
        page.status = "failed";
        state.running = false;
        state.failureCode = command.failureCode;
        return {
          hiddenCount: null,
          matchCount: null,
          nearMissCount: null,
          outcome: "failed" as const,
          scannedCount: null,
        };
      },
    ),
  } satisfies SourcingRunScanPort;

  const store: SourcingExaRunScanStore = {
    admitExaRequest: vi.fn(async (command): Promise<ExaScanAdmission> => {
      state.admitCalls.push({
        endpoint: command.endpoint,
        queriesPerSecond: command.queriesPerSecond,
      });
      return (
        state.admissions.shift() ?? {
          nextEligibleAt: new Date("2026-10-15T00:00:00.100Z"),
          outcome: "admitted",
        }
      );
    }),
    ensureGlobalProviderConnectionId: vi.fn(async () =>
      options.connectionId === undefined
        ? ids.connection
        : options.connectionId,
    ),
    persistExaSourcingRunChunk: vi.fn(async (command) => {
      const forced = options.persistChunk?.(command.rows);
      if (forced !== undefined) return forced;
      let persisted = 0;
      let duplicates = 0;
      let suppressed = 0;
      for (const row of command.rows) {
        if (options.suppressedUrls?.includes(row.linkedinUrl ?? "")) {
          suppressed += 1;
        } else if (state.persistedPeople.has(row.providerPersonId ?? "")) {
          duplicates += 1;
        } else {
          state.persistedPeople.add(row.providerPersonId ?? "");
          state.persisted.push(row);
          persisted += 1;
        }
      }
      state.suppressedTotal += suppressed;
      return {
        identityConflictCount: 0,
        outcome: "persisted" as const,
        persistedCount: persisted,
        runDuplicateCount: duplicates,
        suppressedBeforeStorageCount: suppressed,
      };
    }),
    recordExaRateCooldown: vi.fn(async (command) => {
      state.cooldowns.push({ ...command });
    }),
    recordSourcingSystemTurn: vi.fn(async (command) => {
      state.turns.push(...command.components);
      return "99999999-9999-4999-8999-000000000001";
    }),
    settleExaSourcingRunPage: vi.fn(async (command) => {
      state.settles.push(command);
      const page = state.pages.find(
        (candidate) => candidate.id === command.pageId,
      )!;
      const charged =
        command.costMicroUsd ??
        (command.outcome === "failed" ? 0 : price(page.index));
      page.costMicroUsd = charged;
      state.costMicroUsd += charged;
      if (command.outcome === "persisted") {
        page.status = "persisted";
        page.cursorOut = command.cursorOut;
        page.cursorState = command.cursorState;
      } else {
        page.status = command.outcome;
        state.running = false;
        state.failureCode = command.failureCode;
      }
      return {
        hiddenCount: 0,
        matchCount: state.persisted.length,
        nearMissCount: 0,
        outcome: command.outcome,
        scannedCount: state.persisted.length,
      };
    }),
  };
  return { port, state, store };
}

const clock = { now: () => new Date("2026-10-15T00:00:00.000Z") };

const lookupNever: SourcingCompanyLookupPort = {
  lookup: async () => {
    throw new Error("No company lookup expected.");
  },
  provider: "exa",
};

async function scan(
  database: ReturnType<typeof createDatabase>,
  search: ExaSourcingRunSearchPort,
  options: {
    companyFacts?: SourcingRunScanCompanyFactsPorts;
    companyLookup?: SourcingCompanyLookupPort;
    maximumOrdinal?: number;
    warn?: SourcingEvidenceWarningSink;
  } = {},
) {
  const results: RunSourcingScanPageOutcome[] = [];
  for (
    let ordinal = 1;
    ordinal <= (options.maximumOrdinal ?? 8);
    ordinal += 1
  ) {
    const result = await runSourcingScanPage(
      database.port,
      never,
      ids.job,
      ordinal,
      clock,
      undefined,
      options.companyFacts,
      {
        companyLookup: options.companyLookup ?? lookupNever,
        search,
        store: database.store,
        ...(options.warn === undefined ? {} : { warn: options.warn }),
      },
    );
    results.push(result);
    if (result.outcome !== "continue") break;
  }
  return results;
}

const codes = (turns: readonly SourcingChatComponent[]) =>
  turns.map((turn) =>
    turn.kind === "run_status"
      ? `${turn.steps[0]!.code}:${String(turn.steps[0]!.detailCount)}`
      : turn.kind,
  );

describe("an Exa scan across its query variants", () => {
  it("settles three pages at seven thousand micro-dollars each, exhausts the third and stops pool_exhausted", async () => {
    const database = createDatabase(specFor(threeVariants));
    const search = scriptedSearch(
      accepted(rows(1, 10)),
      accepted(rows(11, 10)),
      accepted([]),
    );

    const results = await scan(database, search);

    expect(search.requests.map((request) => request.query)).toEqual(
      threeVariants.map((variant) => variant.query),
    );
    expect(database.state.settles.map((settle) => settle.costMicroUsd)).toEqual(
      [7_000, 7_000, 7_000],
    );
    expect(database.state.settles.map((settle) => settle.cursorState)).toEqual([
      "more_available",
      "more_available",
      "provider_exhausted",
    ]);
    expect(database.state.settles.map((settle) => settle.cursorOut)).toEqual([
      "1",
      "2",
      null,
    ]);
    expect(database.state.costMicroUsd).toBe(21_000);
    expect(results.map((result) => result.outcome)).toEqual([
      "continue",
      "continue",
      "continue",
      "completed",
    ]);
    expect(results[3]).toMatchObject({
      outcome: "completed",
      stopReason: "pool_exhausted",
    });
    expect(database.state.completed).toEqual([
      { stopReason: "pool_exhausted" },
    ]);
  });

  it("tries the next variant when a query only returns profiles already seen this run", async () => {
    const database = createDatabase(specFor(threeVariants));
    const search = scriptedSearch(
      accepted(rows(1, 10)),
      accepted(rows(1, 10)),
      accepted(rows(11, 5)),
    );

    const results = await scan(database, search);

    expect(search.requests).toHaveLength(3);
    expect(database.state.settles[1]).toMatchObject({
      cursorOut: "2",
      cursorState: "more_available",
      returnedCount: 10,
    });
    expect(database.state.persisted).toHaveLength(15);
    expect(results[results.length - 1]).toMatchObject({
      stopReason: "pool_exhausted",
    });
  });

  it("records the evidence as v7 naming Exa, with the page's own rank offset", async () => {
    const database = createDatabase(specFor(threeVariants));
    const search = scriptedSearch(accepted(rows(1, 2)), accepted(rows(3, 2)));
    await scan(database, search, { maximumOrdinal: 2 });
    expect(database.state.persisted.map((row) => row.providerRank)).toEqual([
      1, 2, 101, 102,
    ]);
    for (const row of database.state.persisted) {
      expect(row.checklistEvidence).toMatchObject({
        evaluatorVersion: 4,
        profileSchemaVersion: 5,
        provider: "exa",
        schemaVersion: 7,
      });
      expect(row.band).toBe("match");
    }
  });

  it("stops on the dollar cap before any request when the next variant would pass it", async () => {
    const spec = specFor([
      { numResults: 100, query: "first hundred" },
      { numResults: 100, query: "second hundred" },
    ]);
    const database = createDatabase(spec, { costCapMicroUsd: 100_000 });
    const search = scriptedSearch(accepted(rows(1, 3), 97_000));

    const results = await scan(database, search);

    expect(search.requests).toHaveLength(1);
    expect(results[results.length - 1]).toMatchObject({
      outcome: "completed",
      stopReason: "credit_cap",
    });
    expect(database.state.costMicroUsd).toBe(97_000);
  });

  it("stops on the variant cap", async () => {
    const database = createDatabase(specFor(threeVariants), { variantCap: 1 });
    const search = scriptedSearch(accepted(rows(1, 3)));
    const results = await scan(database, search);
    expect(search.requests).toHaveLength(1);
    expect(results[results.length - 1]).toMatchObject({
      stopReason: "page_cap",
    });
  });
});

describe("a refused or lost Exa request", () => {
  it("records the cooldown and fails the page and run on a 429, with one request and no retry", async () => {
    const database = createDatabase(specFor(threeVariants));
    const search = scriptedSearch({
      dispatched: true,
      errorCode: "provider_rate_limited",
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: 5_000 },
      outcome: "failed",
      retryable: true,
    });

    const results = await scan(database, search);

    expect(results).toEqual([{ outcome: "failed" }]);
    expect(search.requests).toHaveLength(1);
    expect(database.state.cooldowns).toEqual([
      { admissionId: database.state.pages[0]!.id, retryAfterMs: 5_000 },
    ]);
    expect(database.state.settles).toEqual([
      expect.objectContaining({
        costMicroUsd: null,
        failureCode: "provider_rate_limited",
        outcome: "failed",
      }),
    ]);
    // The refused request is not billed, and the same ordinal never reissues.
    expect(database.state.costMicroUsd).toBe(0);
    const again = await runSourcingScanPage(
      database.port,
      never,
      ids.job,
      1,
      clock,
      undefined,
      undefined,
      { companyLookup: lookupNever, search, store: database.store },
    );
    expect(again).toEqual({ outcome: "already_settled" });
    expect(search.requests).toHaveLength(1);
    expect(codes(database.state.turns)).toEqual([
      "searching:null",
      "failed:null",
    ]);
  });

  it("settles an ambiguous response as unknown, charges the variant and never reissues it", async () => {
    const database = createDatabase(specFor(threeVariants));
    const search = scriptedSearch({
      dispatched: true,
      errorCode: "provider_timeout",
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
      outcome: "ambiguous",
    });
    const results = await scan(database, search);
    expect(results).toEqual([{ outcome: "failed" }]);
    expect(database.state.settles[0]).toMatchObject({
      costMicroUsd: null,
      failureCode: "sourcing_search_outcome_unknown",
      outcome: "ambiguous",
    });
    expect(database.state.costMicroUsd).toBe(7_000);
    expect(search.requests).toHaveLength(1);
  });

  it("settles a thrown search as ambiguous, since the request may have been sent", async () => {
    const database = createDatabase(specFor(threeVariants));
    const search = scriptedSearch(new Error("connection reset"));
    await scan(database, search);
    expect(database.state.settles[0]).toMatchObject({
      failureCode: "sourcing_search_outcome_unknown",
      outcome: "ambiguous",
    });
  });

  it("answers a page found dispatched after a crash as ambiguous, without a request", async () => {
    const database = createDatabase(specFor(threeVariants));
    const search = scriptedSearch(accepted(rows(1, 3)));
    // The first attempt dispatched, then the worker was lost before settling.
    const claim = await database.port.claimSourcingScanPage(ids.job, 1);
    expect(claim.outcome).toBe("page");
    await database.port.markSourcingScanPageDispatched({
      claimToken: ids.claim,
      jobId: ids.job,
      pageId: database.state.pages[0]!.id,
    });
    const retried = await runSourcingScanPage(
      database.port,
      never,
      ids.job,
      1,
      clock,
      undefined,
      undefined,
      { companyLookup: lookupNever, search, store: database.store },
    );
    expect(retried).toEqual({ outcome: "failed" });
    expect(search.requests).toHaveLength(0);
    expect(database.state.failureCode).toBe("sourcing_search_outcome_unknown");
  });

  it("fails a plain provider refusal with the code the failure maps to", async () => {
    const database = createDatabase(specFor(threeVariants));
    const search = scriptedSearch({
      dispatched: true,
      errorCode: "provider_authentication_failed",
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
      outcome: "failed",
      retryable: false,
    });
    await scan(database, search);
    expect(database.state.settles[0]).toMatchObject({
      failureCode: "provider_authentication_failed",
      outcome: "failed",
    });
    expect(database.state.cooldowns).toEqual([]);
  });
});

describe("admission through the shared Exa gate", () => {
  it("sleeps on a waiting answer and then issues the same variant under the re-claimed page", async () => {
    const database = createDatabase(specFor(threeVariants));
    database.state.admissions.push({
      nextEligibleAt: new Date("2026-10-15T00:00:02.000Z"),
      outcome: "waiting",
    });
    const search = scriptedSearch(accepted(rows(1, 2)));

    const first = await runSourcingScanPage(
      database.port,
      never,
      ids.job,
      1,
      clock,
      undefined,
      undefined,
      { companyLookup: lookupNever, search, store: database.store },
    );
    expect(first).toEqual({
      nextEligibleAt: "2026-10-15T00:00:02.000Z",
      outcome: "waiting",
    });
    expect(search.requests).toHaveLength(0);
    expect(database.port.markSourcingScanPageDispatched).not.toHaveBeenCalled();

    const second = await runSourcingScanPage(
      database.port,
      never,
      ids.job,
      1,
      clock,
      undefined,
      undefined,
      { companyLookup: lookupNever, search, store: database.store },
    );
    expect(second.outcome).toBe("continue");
    expect(search.requests).toEqual([
      { numResults: 10, query: threeVariants[0]!.query },
    ]);
    expect(database.state.pages).toHaveLength(1);
    expect(database.state.admitCalls).toEqual([
      { endpoint: "search", queriesPerSecond: 10 },
      { endpoint: "search", queriesPerSecond: 10 },
    ]);
  });

  it("fails a page whose admission the gate cannot answer, without a request", async () => {
    const database = createDatabase(specFor(threeVariants));
    database.state.admissions.push({ outcome: "unavailable" });
    const search = scriptedSearch(accepted(rows(1, 2)));
    const results = await scan(database, search);
    expect(results).toEqual([{ outcome: "failed" }]);
    expect(search.requests).toHaveLength(0);
    expect(database.state.settles[0]).toMatchObject({
      failureCode: "configuration_unavailable",
      outcome: "failed",
    });
    // The settlement door only settles a dispatched page.
    expect(database.port.markSourcingScanPageDispatched).toHaveBeenCalledTimes(
      1,
    );
  });
});

describe("refusals before any request", () => {
  it("refuses a query variant that asks for an age or a gender", async () => {
    const database = createDatabase(
      specFor([
        { numResults: 10, query: "female sales leaders under 30" },
        { numResults: 10, query: "sales leaders" },
      ]),
    );
    const search = scriptedSearch(accepted(rows(1, 2)));
    const results = await scan(database, search);
    expect(results).toEqual([{ outcome: "failed" }]);
    expect(search.requests).toHaveLength(0);
    expect(database.state.settles[0]).toMatchObject({
      failureCode: "sourcing_run_spec_invalid",
    });
  });

  it("fails the page when the claim carries a spec that is not a checklist v2", async () => {
    const database = createDatabase(specFor(threeVariants));
    const original =
      database.port.claimSourcingScanPage.getMockImplementation()!;
    database.port.claimSourcingScanPage.mockImplementation(
      async (jobId, ordinal) => {
        const claim = await original(jobId, ordinal);
        return claim.outcome === "page"
          ? { ...claim, specJson: { kind: "legacy" } }
          : claim;
      },
    );
    const search = scriptedSearch(accepted(rows(1, 2)));
    const results = await scan(database, search);
    expect(results).toEqual([{ outcome: "failed" }]);
    expect(search.requests).toHaveLength(0);
    expect(database.state.settles[0]).toMatchObject({
      failureCode: "sourcing_run_spec_invalid",
    });
  });

  it("fails the page when the Exa connection is unavailable", async () => {
    const database = createDatabase(specFor(threeVariants), {
      connectionId: null,
    });
    const search = scriptedSearch(accepted(rows(1, 2)));
    const results = await scan(database, search);
    expect(results).toEqual([{ outcome: "failed" }]);
    expect(search.requests).toHaveLength(0);
    expect(database.state.settles[0]).toMatchObject({
      failureCode: "configuration_unavailable",
    });
  });

  it("fails the page of an Exa run on a worker with no Exa ports, without a request", async () => {
    const database = createDatabase(specFor(threeVariants));
    const result = await runSourcingScanPage(
      database.port,
      never,
      ids.job,
      1,
      clock,
    );
    expect(result).toEqual({ outcome: "failed" });
    expect(database.port.markSourcingScanPageDispatched).toHaveBeenCalledTimes(
      1,
    );
    expect(database.port.settleSourcingScanPage).toHaveBeenCalledWith(
      expect.objectContaining({
        failureCode: "configuration_unavailable",
        outcome: "failed",
      }),
    );
  });
});

describe("persistence and suppression before storage", () => {
  it("sums the rows the door dropped across chunks and passes the count to the settlement", async () => {
    const database = createDatabase(specFor(threeVariants), {
      suppressedUrls: [
        "https://www.linkedin.com/in/synthetic-person-3",
        "https://www.linkedin.com/in/synthetic-person-110",
      ],
    });
    const search = scriptedSearch(accepted(rows(1, 120), 11_000));
    await scan(database, search, { maximumOrdinal: 1 });
    expect(database.store.persistExaSourcingRunChunk).toHaveBeenCalledTimes(2);
    expect(
      vi
        .mocked(database.store.persistExaSourcingRunChunk)
        .mock.calls.map((call) => call[0].rows.length),
    ).toEqual([100, 20]);
    expect(database.state.settles[0]).toMatchObject({
      costMicroUsd: 11_000,
      returnedCount: 120,
      suppressedBeforeStorageCount: 2,
    });
    // No row is written for a suppressed profile.
    expect(database.state.persisted).toHaveLength(118);
  });

  it("treats a page whose rows were all suppressed as having found new people", async () => {
    const database = createDatabase(specFor(threeVariants), {
      suppressedUrls: rows(1, 2).map((row) => row.url ?? ""),
    });
    const search = scriptedSearch(accepted(rows(1, 2)));
    await scan(database, search, { maximumOrdinal: 1 });
    expect(database.state.settles[0]).toMatchObject({
      cursorState: "more_available",
      suppressedBeforeStorageCount: 2,
    });
  });

  it("counts the same person on two variants as a cross-page duplicate, not a new person", async () => {
    const database = createDatabase(specFor(threeVariants));
    const search = scriptedSearch(accepted(rows(1, 3)), accepted(rows(2, 3)));
    await scan(database, search, { maximumOrdinal: 2 });
    expect(database.state.persisted).toHaveLength(4);
    expect(database.state.settles[1]).toMatchObject({
      cursorState: "more_available",
    });
  });

  it("fails a page, keeping its cost, when the door answers connection_unavailable", async () => {
    const database = createDatabase(specFor(threeVariants), {
      persistChunk: () => ({
        identityConflictCount: null,
        outcome: "connection_unavailable",
        persistedCount: null,
        runDuplicateCount: null,
        suppressedBeforeStorageCount: null,
      }),
    });
    const search = scriptedSearch(accepted(rows(1, 3)));
    const results = await scan(database, search);
    expect(results).toEqual([{ outcome: "failed" }]);
    expect(database.state.settles[0]).toMatchObject({
      costMicroUsd: 7_000,
      failureCode: "configuration_unavailable",
      outcome: "failed",
    });
  });

  it("offers the settlement for a stopped run, and answers busy, when the claim went stale mid-page", async () => {
    const database = createDatabase(specFor(threeVariants), {
      persistChunk: () => ({
        identityConflictCount: null,
        outcome: "stale",
        persistedCount: null,
        runDuplicateCount: null,
        suppressedBeforeStorageCount: null,
      }),
    });
    const search = scriptedSearch(accepted(rows(1, 3), 9_000));
    const results = await scan(database, search);
    expect(results).toEqual([{ outcome: "busy" }]);
    expect(database.state.settles[0]).toMatchObject({
      costMicroUsd: 9_000,
      cursorState: "unreported",
      outcome: "persisted",
    });
  });
});

describe("a lease that runs out after the request was sent", () => {
  it("reports the cost the worker knows when the persist answers lease_expired, and answers busy", async () => {
    const database = createDatabase(specFor(threeVariants), {
      persistChunk: () => ({
        identityConflictCount: null,
        outcome: "lease_expired",
        persistedCount: null,
        runDuplicateCount: null,
        suppressedBeforeStorageCount: null,
      }),
    });
    const results = await scan(
      database,
      scriptedSearch(accepted(rows(1, 3), 9_000)),
    );
    expect(results).toEqual([{ outcome: "busy" }]);
    expect(database.state.settles).toHaveLength(1);
    expect(database.state.settles[0]).toMatchObject({
      costMicroUsd: 9_000,
      cursorState: "unreported",
      outcome: "persisted",
    });
  });
});

describe("what a step returns", () => {
  it("carries counts per quarantine reason and nothing from a profile", async () => {
    const database = createDatabase(specFor(threeVariants));
    const bad: ExaSourcingRunSearchRow = {
      ...personRow(7),
      url: "https://www.linkedin.com/pub/synthetic/1/2/3",
    };
    const search = scriptedSearch(
      accepted([personRow(1), { ...personRow(2), entity: null }, bad]),
    );
    const results = await scan(database, search, { maximumOrdinal: 1 });
    expect(results[0]).toEqual({
      exaPage: {
        persistedCount: 1,
        quarantinedByReason: {
          duplicate_identity: 0,
          invalid_identity: 1,
          invalid_profile: 0,
          invalid_row_shape: 1,
          missing_identity: 0,
        },
        returnedCount: 3,
        suppressedCount: 0,
      },
      outcome: "continue",
    });
    const serialized = JSON.stringify([results, database.state.turns]);
    for (const secret of [
      "Synthetic Person1",
      "synthetic-person-1",
      "linkedin.com",
      "Northwind",
      "Senior SDR",
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });
});

describe("the run's lifecycle turns", () => {
  it("records searching once, reading_profiles after each page, and done last, each carrying ids and counts only", async () => {
    const database = createDatabase(specFor(threeVariants));
    const search = scriptedSearch(
      accepted(rows(1, 4)),
      accepted(rows(5, 3)),
      accepted([]),
    );
    await scan(database, search);
    expect(codes(database.state.turns)).toEqual([
      "searching:null",
      "reading_profiles:4",
      "reading_profiles:7",
      "reading_profiles:7",
      "done:null",
    ]);
    for (const turn of database.state.turns) {
      expect(turn).toMatchObject({ kind: "run_status", runId: ids.run });
    }
    expect(JSON.stringify(database.state.turns)).not.toMatch(
      /Synthetic|linkedin|Northwind/u,
    );
  });

  it("records failed before the settlement that ends the claim", async () => {
    const database = createDatabase(specFor(threeVariants));
    const order: string[] = [];
    vi.mocked(database.store.recordSourcingSystemTurn).mockImplementation(
      async (command) => {
        order.push(`turn:${codes(command.components)[0]!}`);
        return "99999999-9999-4999-8999-000000000001";
      },
    );
    const original = vi
      .mocked(database.store.settleExaSourcingRunPage)
      .getMockImplementation()!;
    vi.mocked(database.store.settleExaSourcingRunPage).mockImplementation(
      async (command) => {
        order.push(`settle:${command.outcome}`);
        return original(command);
      },
    );
    const search = scriptedSearch(new Error("connection reset"));
    await scan(database, search);
    expect(order).toEqual([
      "turn:searching:null",
      "turn:failed:null",
      "settle:ambiguous",
    ]);
  });

  it("leaves the run's last turn to the judgement stage when the spec has a judgement criterion", async () => {
    const database = createDatabase(
      specFor(threeVariants, {
        requirements: [
          requirement("payments", {
            kind: "judgement",
            text: "Has worked on payments infrastructure",
          }),
        ],
      }),
    );
    const search = scriptedSearch(
      accepted(rows(1, 2)),
      accepted([]),
      accepted([]),
    );
    await scan(database, search);
    expect(codes(database.state.turns)).not.toContain("done:null");
  });
});

describe("company facts for an Exa page", () => {
  const recentlyFunded = {
    id: "recently-funded",
    kind: "company_class",
    name: "Raised in the last year",
    predicate: {
      foundedAfter: null,
      fundingStages: null,
      maxHeadcount: null,
      minHeadcount: null,
      minTotalRaisedUsd: 0,
      raisedWithinMonths: 12,
    },
  };
  const fundedSpec = () =>
    specFor(threeVariants, {
      definitions: [recentlyFunded],
      requirements: [
        requirement("funded", {
          definitionId: "recently-funded",
          kind: "employer_definition",
          minMonths: null,
          quantifier: "current",
        }),
      ],
    });

  function companyFactsPorts() {
    const cache = new Map<string, CompanyFactsView>();
    const providers: string[] = [];
    const reservationKinds: string[] = [];
    const storeNow = "2026-10-15T00:00:00.000Z";
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;
    const ports: SourcingRunScanCompanyFactsPorts = {
      clock: {
        now: () => new Date("2026-10-15T00:00:00.000Z"),
        sleep: async () => undefined,
      },
      provider: {
        enrich: async () => ({ creditsUsedMilli: null, results: [] }),
        searchByIds: async () => ({ creditsUsedMilli: null, results: [] }),
      },
      store: {
        admitCompanyFactFetch: async () => {
          throw new Error("The Crust company admission is never used for Exa.");
        },
        loadCompanyFacts: async (provider, companyIds) => {
          providers.push(provider);
          return new Map(
            companyIds.flatMap((id) =>
              cache.has(id) ? [[id, cache.get(id)!] as const] : [],
            ),
          );
        },
        recordHistory: async () => undefined,
        recordSnapshots: async ({ snapshots }) => {
          for (const snapshot of snapshots) {
            const existing = cache.get(snapshot.providerCompanyId);
            // The store's rule: a lookup that found no entity, for a company
            // whose facts are fresh, records that the description was looked
            // up and leaves the facts alone.
            if (
              snapshot.matched === false &&
              existing?.snapshotObservedAt != null &&
              Date.parse(existing.snapshotObservedAt) >
                Date.parse(storeNow) - thirtyDays
            ) {
              cache.set(snapshot.providerCompanyId, {
                ...existing,
                descriptionObservedAt: storeNow,
              });
              continue;
            }
            cache.set(snapshot.providerCompanyId, {
              acquisitionStatus: snapshot.acquisitionStatus,
              description: snapshot.description ?? null,
              descriptionObservedAt:
                snapshot.provider === "exa" ? storeNow : null,
              fundingRounds: [],
              growthPctTwelveMonthToday: null,
              headcountTotal: snapshot.headcountTotal,
              history: [],
              historyStatus: "none",
              ipoOn: null,
              lastFundraiseOn: snapshot.lastFundraiseOn,
              lastRoundType: snapshot.lastRoundType,
              provider: snapshot.provider,
              providerCompanyId: snapshot.providerCompanyId,
              snapshotObservedAt: storeNow,
              totalInvestmentUsd: snapshot.totalInvestmentUsd,
              yearFounded: snapshot.yearFounded,
            });
          }
        },
        reserveHistory: async () => new Map(),
        reserveSnapshots: async ({ companyIds, kind }) => {
          reservationKinds.push(kind ?? "snapshot");
          return new Map(
            companyIds.map((id) => {
              const view = cache.get(id);
              const observed =
                kind === "description"
                  ? view?.descriptionObservedAt
                  : view?.snapshotObservedAt;
              const fresh =
                observed != null &&
                Date.parse(observed) > Date.parse(storeNow) - thirtyDays;
              return [id, fresh ? "fresh" : "reserve"] as const;
            }),
          );
        },
      },
    };
    return { cache, ports, providers, reservationKinds };
  }

  const lookupFunded = (requests: string[]): SourcingCompanyLookupPort => ({
    lookup: async (request) => {
      requests.push(request.query);
      return {
        dispatched: true,
        metadata: { costMicroUsd: 7_000, requestId: null, retryAfterMs: null },
        outcome: "accepted",
        value: [
          {
            description: null,
            fundingTotalUsd: 4_717_125_000,
            foundedYear: 2018,
            headcount: 120,
            headquarters: null,
            latestRound: {
              amountUsd: 9_000_000,
              date: "2026-09-01",
              name: "Series B",
            },
            name: "Northwind Synthetic",
            providerCompanyId: "synthetic-company-1",
          },
        ],
      };
    },
    provider: "exa",
  });

  it("looks the employer up once through the Exa gate, bills it with the page and bands on it", async () => {
    const database = createDatabase(fundedSpec());
    const requests: string[] = [];
    const { ports, providers } = companyFactsPorts();
    const search = scriptedSearch(accepted(rows(1, 3)), accepted(rows(4, 3)));

    await scan(database, search, {
      companyFacts: ports,
      companyLookup: lookupFunded(requests),
      maximumOrdinal: 2,
    });

    // Both pages name the same employer; the second reads the cache.
    expect(requests).toEqual(["Northwind Synthetic"]);
    expect(
      database.state.admitCalls.filter(
        (call) => call.endpoint === "company_search",
      ),
    ).toHaveLength(1);
    expect(database.state.settles.map((settle) => settle.costMicroUsd)).toEqual(
      [14_000, 7_000],
    );
    expect(providers.every((provider) => provider === "exa")).toBe(true);
    for (const row of database.state.persisted) {
      expect(row.band).toBe("match");
    }
  });

  it("stops the page's lookups at a refused one, settles the page persisted and reads the unlooked employers as unverified", async () => {
    const database = createDatabase(fundedSpec());
    const requests: string[] = [];
    const { ports } = companyFactsPorts();
    const refused: SourcingCompanyLookupPort = {
      lookup: async (request) => {
        requests.push(request.query);
        return {
          dispatched: true,
          errorCode: "provider_rate_limited",
          metadata: {
            costMicroUsd: null,
            requestId: null,
            retryAfterMs: 4_000,
          },
          outcome: "failed",
          retryable: true,
        };
      },
      provider: "exa",
    };
    // Three people, three employers. The scan keeps lookups in flight, so the
    // second was admitted before the first refusal came back; the halt stops
    // it from sending a request and the third from being admitted at all.
    const people = [1, 2, 3].map((number) => {
      const row = personRow(number);
      return {
        ...row,
        entity: {
          ...row.entity!,
          workHistory: [
            {
              ...row.entity!.workHistory![0]!,
              company: {
                id: `synthetic-company-${String(number)}`,
                name: `Employer ${String(number)} Synthetic`,
              },
            },
          ],
        },
      };
    });

    const results = await scan(database, scriptedSearch(accepted(people)), {
      companyFacts: ports,
      companyLookup: refused,
      maximumOrdinal: 1,
    });

    expect(requests).toEqual(["Employer 1 Synthetic"]);
    expect(
      database.state.admitCalls.filter(
        (call) => call.endpoint === "company_search",
      ),
    ).toHaveLength(2);
    expect(database.state.cooldowns).toEqual([
      { admissionId: database.state.pages[0]!.id, retryAfterMs: 4_000 },
    ]);
    // The refusal fails the lookups, not the run: the page settles with the
    // search's price and its rows are kept, none confirmed on an employer fact
    // that was never read.
    expect(results).toEqual([expect.objectContaining({ outcome: "continue" })]);
    expect(database.state.settles).toEqual([
      expect.objectContaining({ costMicroUsd: 7_000, outcome: "persisted" }),
    ]);
    expect(database.state.persisted).toHaveLength(3);
    for (const row of database.state.persisted) {
      expect(row.band).not.toBe("match");
    }
  });

  it("spends nothing on lookups when the dollar cap leaves no room after the search and the variants still to come", async () => {
    const database = createDatabase(fundedSpec(), { costCapMicroUsd: 100_000 });
    const requests: string[] = [];
    const { ports } = companyFactsPorts();
    const search = scriptedSearch(accepted(rows(1, 3)));

    await scan(database, search, {
      companyFacts: ports,
      companyLookup: lookupFunded(requests),
      maximumOrdinal: 1,
    });

    // 100,000 - 7,000 for this search leaves 93,000, and the two variants
    // still to come reserve 14,000, so a lookup is affordable here...
    expect(requests).toHaveLength(1);

    const tight = createDatabase(fundedSpec(), { costCapMicroUsd: 100_000 });
    tight.state.costMicroUsd = 80_000;
    const tightRequests: string[] = [];
    await scan(tight, scriptedSearch(accepted(rows(1, 3))), {
      companyFacts: companyFactsPorts().ports,
      companyLookup: lookupFunded(tightRequests),
      maximumOrdinal: 1,
    });
    // ...but at 80,000 spent only 13,000 is left: the search and the reserve
    // for the variants to come take it all.
    expect(tightRequests).toEqual([]);
  });

  it("makes no company call for a spec with no employer definition", async () => {
    const database = createDatabase(specFor(threeVariants));
    const requests: string[] = [];
    await scan(database, scriptedSearch(accepted(rows(1, 3))), {
      companyFacts: companyFactsPorts().ports,
      companyLookup: lookupFunded(requests),
      maximumOrdinal: 1,
    });
    expect(requests).toEqual([]);
  });

  describe("a page whose employers are looked up together", () => {
    const startMs = Date.parse("2026-10-15T00:00:00.000Z");
    const latencyMs = 1_200;
    const judgedFundedSpec = () =>
      specFor(threeVariants, {
        definitions: [recentlyFunded],
        requirements: [
          requirement("funded", {
            definitionId: "recently-funded",
            kind: "employer_definition",
            minMonths: null,
            quantifier: "current",
          }),
          requirement("cold-calling", {
            kind: "judgement",
            text: "Is comfortable with cold calling",
          }),
        ],
      });

    /** `count` people at `employers` distinct current employers. */
    function pageOfPeople(count: number, employers: number) {
      return Array.from({ length: count }, (_, index) => {
        const row = personRow(index + 1);
        const employer = (index % employers) + 1;
        return {
          ...row,
          entity: {
            ...row.entity!,
            workHistory: [
              {
                ...row.entity!.workHistory![0]!,
                company: {
                  id: `synthetic-company-${String(employer)}`,
                  name: `Employer ${String(employer)} Synthetic`,
                },
              },
            ],
          },
        };
      });
    }

    /** Runs one page in virtual time behind a gate that admits one request
     * per 100 ms and a lookup that answers after 1.2 s. */
    async function pageInVirtualTime(
      database: ReturnType<typeof createDatabase>,
      people: ReturnType<typeof pageOfPeople>,
    ) {
      vi.useFakeTimers();
      vi.setSystemTime(startMs);
      try {
        const requests: string[] = [];
        const admittedAt: number[] = [];
        let nextEligibleMs = 0;
        vi.mocked(database.store.admitExaRequest).mockImplementation(
          async () => {
            const nowMs = Date.now();
            if (nowMs < nextEligibleMs) {
              return {
                nextEligibleAt: new Date(nextEligibleMs),
                outcome: "waiting",
              };
            }
            nextEligibleMs = nowMs + 100;
            admittedAt.push(nowMs);
            return {
              nextEligibleAt: new Date(nextEligibleMs),
              outcome: "admitted",
            };
          },
        );
        const lookup: SourcingCompanyLookupPort = {
          lookup: async (request) => {
            requests.push(request.query);
            await new Promise((resolve) => setTimeout(resolve, latencyMs));
            const employer = /Employer (\d+) Synthetic/u.exec(
              request.query,
            )![1]!;
            return {
              dispatched: true,
              metadata: {
                costMicroUsd: 7_000,
                requestId: null,
                retryAfterMs: null,
              },
              outcome: "accepted",
              value: [
                {
                  description: `Employer ${employer} sells synthetic software.`,
                  foundedYear: 2018,
                  fundingTotalUsd: 4_717_125_000,
                  headcount: 120,
                  headquarters: null,
                  latestRound: {
                    amountUsd: 9_000_000,
                    date: "2026-09-01",
                    name: "Series B",
                  },
                  name: `Employer ${employer} Synthetic`,
                  providerCompanyId: `synthetic-company-${employer}`,
                },
              ],
            };
          },
          provider: "exa",
        };
        const wiring = companyFactsPorts();
        const loads: (readonly string[])[] = [];
        const companyFacts: SourcingRunScanCompanyFactsPorts = {
          ...wiring.ports,
          clock: {
            now: () => new Date(),
            sleep: (milliseconds) =>
              new Promise((resolve) => setTimeout(resolve, milliseconds)),
          },
          store: {
            ...wiring.ports.store,
            loadCompanyFacts: async (provider, companyIds) => {
              loads.push(companyIds);
              return wiring.ports.store.loadCompanyFacts(provider, companyIds);
            },
          },
        };
        const pending = scan(database, scriptedSearch(accepted(people)), {
          companyFacts,
          companyLookup: lookup,
          maximumOrdinal: 1,
        });
        let settled = false;
        void pending.finally(() => {
          settled = true;
        });
        while (!settled) await vi.runAllTimersAsync();
        const results = await pending;
        return {
          admittedAt,
          elapsedMs: Date.now() - startMs,
          loads,
          requests,
          reservationKinds: wiring.reservationKinds,
          results,
        };
      } finally {
        vi.useRealTimers();
      }
    }

    it("looks 60 employers up at least four times faster than one at a time, once each, every request admitted", async () => {
      const database = createDatabase(judgedFundedSpec());
      const { admittedAt, elapsedMs, loads, requests, reservationKinds } =
        await pageInVirtualTime(database, pageOfPeople(100, 60));

      expect(new Set(requests).size).toBe(60);
      expect(requests).toHaveLength(60);
      // One admission for the page's search, then one per lookup.
      expect(admittedAt).toHaveLength(1 + requests.length);
      // 60 lookups one at a time take 60 x 1.2 s = 72 s; ten in flight behind
      // the gate take 8.2 s (the page's search holds the gate's first slot).
      expect(elapsedMs).toBe(8_200);
      expect(elapsedMs * 4).toBeLessThanOrEqual(60 * latencyMs);
      expect(database.state.persisted).toHaveLength(100);
      for (const row of database.state.persisted) {
        expect(row.band).toBe("match");
      }
      expect(database.state.settles).toEqual([
        expect.objectContaining({
          costMicroUsd: 7_000 + 60 * 7_000,
          outcome: "persisted",
        }),
      ]);
      // The description pass reuses what the code stage just looked up: no
      // description reservation, no further lookup, and the only cache read is
      // the code stage's own.
      expect(reservationKinds).toEqual(["snapshot", "snapshot", "snapshot"]);
      expect(loads).toHaveLength(1);
    });

    it("holds the run's cost cap with lookups in flight: the page persists having made exactly the lookups the cap affords", async () => {
      // 150,000 - 7,000 for the search - 14,000 reserved for the two variants
      // still to come leaves 129,000: eighteen lookups at 7,000.
      const database = createDatabase(judgedFundedSpec(), {
        costCapMicroUsd: 150_000,
      });
      const { admittedAt, requests, results } = await pageInVirtualTime(
        database,
        pageOfPeople(100, 60),
      );

      expect(requests).toHaveLength(18);
      expect(admittedAt).toHaveLength(1 + 18);
      expect(results).toEqual([
        expect.objectContaining({ outcome: "continue" }),
      ]);
      expect(database.state.persisted).toHaveLength(100);
      expect(database.state.settles).toEqual([
        expect.objectContaining({
          costMicroUsd: 7_000 + 18 * 7_000,
          outcome: "persisted",
        }),
      ]);
    });
  });

  describe("the current employer's description, for the judge", () => {
    const judgedSpec = () =>
      specFor(threeVariants, {
        requirements: [
          requirement("account-executive", {
            kind: "title_held",
            scope: "current",
            values: ["Account Executive"],
          }),
          requirement("cold-calling", {
            kind: "judgement",
            text: "Is comfortable with cold calling",
          }),
        ],
      });

    /** A person at a named employer with a given current title. */
    function person(number: number, employer: number, title: string) {
      const row = personRow(number);
      return {
        ...row,
        entity: {
          ...row.entity!,
          workHistory: [
            {
              ...row.entity!.workHistory![0]!,
              company: {
                id: `synthetic-company-${String(employer)}`,
                name: `Employer ${String(employer)} Synthetic`,
              },
              title,
            },
          ],
        },
      };
    }

    /** One accepted lookup per employer, each with its own description. */
    const lookupDescribed = (
      requests: string[],
    ): SourcingCompanyLookupPort => ({
      lookup: async (request) => {
        requests.push(request.query);
        const employer = /Employer (\d+) Synthetic/u.exec(request.query)![1]!;
        return {
          dispatched: true,
          metadata: {
            costMicroUsd: 7_000,
            requestId: null,
            retryAfterMs: null,
          },
          outcome: "accepted",
          value: [
            {
              description: `Employer ${employer} sells synthetic software.`,
              foundedYear: 2018,
              fundingTotalUsd: null,
              headcount: 120,
              headquarters: null,
              latestRound: null,
              name: `Employer ${employer} Synthetic`,
              providerCompanyId: `synthetic-company-${employer}`,
            },
          ],
        };
      },
      provider: "exa",
    });

    const people = [
      person(1, 1, "Account Executive"),
      person(2, 1, "Account Executive"),
      person(3, 2, "Account Executive"),
      // The code stage hides this one: its title is not Account Executive.
      person(4, 3, "Engineer"),
    ];

    it("looks up each distinct employer of the people the code stage left standing, caches its description and never an employer of a hidden row", async () => {
      const database = createDatabase(judgedSpec());
      const requests: string[] = [];
      const { cache, ports, providers } = companyFactsPorts();

      const results = await scan(database, scriptedSearch(accepted(people)), {
        companyFacts: ports,
        companyLookup: lookupDescribed(requests),
        maximumOrdinal: 1,
      });

      expect(results).toEqual([
        expect.objectContaining({ outcome: "continue" }),
      ]);
      expect(requests).toEqual([
        "Employer 1 Synthetic",
        "Employer 2 Synthetic",
      ]);
      expect(cache.get("synthetic-company-1")?.description).toBe(
        "Employer 1 sells synthetic software.",
      );
      expect(cache.get("synthetic-company-2")?.description).toBe(
        "Employer 2 sells synthetic software.",
      );
      expect(cache.has("synthetic-company-3")).toBe(false);
      expect(providers.every((provider) => provider === "exa")).toBe(true);
      // The search, plus the two lookups at the price each reported.
      expect(
        database.state.settles.map((settle) => settle.costMicroUsd),
      ).toEqual([21_000]);
      expect(
        Object.fromEntries(
          database.state.persisted.map((row) => [row.providerRank, row.band]),
        ),
      ).toEqual({ 1: "match", 2: "match", 3: "match", 4: "hidden" });
    });

    const cachedBefore = (
      descriptionObservedAt: string | null,
      description: string | null = null,
    ): CompanyFactsView => ({
      acquisitionStatus: null,
      description,
      descriptionObservedAt,
      fundingRounds: [],
      growthPctTwelveMonthToday: null,
      headcountTotal: 77,
      history: [],
      historyStatus: "none",
      ipoOn: null,
      lastFundraiseOn: null,
      lastRoundType: null,
      provider: "exa",
      providerCompanyId: "synthetic-company-1",
      snapshotObservedAt: "2026-10-10T00:00:00.000Z",
      totalInvestmentUsd: null,
      yearFounded: null,
    });

    it("looks up an employer cached before descriptions existed, once, and not again inside the window", async () => {
      const requests: string[] = [];
      const { cache, ports, reservationKinds } = companyFactsPorts();
      cache.set("synthetic-company-1", cachedBefore(null));
      await scan(
        createDatabase(judgedSpec()),
        scriptedSearch(accepted(people)),
        {
          companyFacts: ports,
          companyLookup: lookupDescribed(requests),
          maximumOrdinal: 1,
        },
      );
      expect(requests).toEqual([
        "Employer 1 Synthetic",
        "Employer 2 Synthetic",
      ]);
      // Both employers are reserved in one call; each is still its own lookup.
      expect(reservationKinds).toEqual(["description"]);
      expect(cache.get("synthetic-company-1")?.description).toBe(
        "Employer 1 sells synthetic software.",
      );
      expect(cache.get("synthetic-company-1")?.descriptionObservedAt).toBe(
        "2026-10-15T00:00:00.000Z",
      );

      const again: string[] = [];
      await scan(
        createDatabase(judgedSpec()),
        scriptedSearch(accepted(people)),
        {
          companyFacts: ports,
          companyLookup: lookupDescribed(again),
          maximumOrdinal: 1,
        },
      );
      expect(again).toEqual([]);
    });

    it("looks an employer up again once its description is older than thirty days, and not before", async () => {
      const requests: string[] = [];
      const { cache, ports } = companyFactsPorts();
      cache.set(
        "synthetic-company-1",
        cachedBefore("2026-09-10T00:00:00.000Z", "Old description."),
      );
      cache.set("synthetic-company-2", {
        ...cachedBefore("2026-10-01T00:00:00.000Z", "Recent description."),
        providerCompanyId: "synthetic-company-2",
      });
      await scan(
        createDatabase(judgedSpec()),
        scriptedSearch(accepted(people)),
        {
          companyFacts: ports,
          companyLookup: lookupDescribed(requests),
          maximumOrdinal: 1,
        },
      );
      expect(requests).toEqual(["Employer 1 Synthetic"]);
      expect(cache.get("synthetic-company-1")?.description).toBe(
        "Employer 1 sells synthetic software.",
      );
      expect(cache.get("synthetic-company-2")?.description).toBe(
        "Recent description.",
      );
    });

    it("does not pay twice for a no-match answer, and leaves the facts a code rule reads alone", async () => {
      const requests: string[] = [];
      const noEntity: SourcingCompanyLookupPort = {
        lookup: async (request) => {
          requests.push(request.query);
          return {
            dispatched: true,
            metadata: {
              costMicroUsd: 7_000,
              requestId: null,
              retryAfterMs: null,
            },
            outcome: "accepted",
            value: [],
          };
        },
        provider: "exa",
      };
      const { cache, ports } = companyFactsPorts();
      cache.set("synthetic-company-1", cachedBefore(null));
      cache.set("synthetic-company-2", {
        ...cachedBefore(null),
        providerCompanyId: "synthetic-company-2",
      });
      await scan(
        createDatabase(judgedSpec()),
        scriptedSearch(accepted(people)),
        {
          companyFacts: ports,
          companyLookup: noEntity,
          maximumOrdinal: 1,
        },
      );
      expect(requests).toHaveLength(2);
      for (const id of ["synthetic-company-1", "synthetic-company-2"]) {
        const view = cache.get(id)!;
        expect(view.description).toBeNull();
        expect(view.descriptionObservedAt).toBe("2026-10-15T00:00:00.000Z");
        expect(view.headcountTotal).toBe(77);
      }
      await scan(
        createDatabase(judgedSpec()),
        scriptedSearch(accepted(people)),
        {
          companyFacts: ports,
          companyLookup: noEntity,
          maximumOrdinal: 1,
        },
      );
      expect(requests).toHaveLength(2);
    });

    it("looks nothing up for a spec with no judgement at all", async () => {
      const plain = createDatabase(
        specFor(threeVariants, {
          requirements: [
            requirement("account-executive", {
              kind: "title_held",
              scope: "current",
              values: ["Account Executive"],
            }),
          ],
        }),
      );
      const plainRequests: string[] = [];
      await scan(plain, scriptedSearch(accepted(people)), {
        companyFacts: companyFactsPorts().ports,
        companyLookup: lookupDescribed(plainRequests),
        maximumOrdinal: 1,
      });
      expect(plainRequests).toEqual([]);
    });

    it("looks employers up for a judged preference as well as a judged requirement", async () => {
      const preferenceSpec = sourcingChecklistSpecV2Schema.parse({
        ...specFor(threeVariants, {
          requirements: [
            requirement("account-executive", {
              kind: "title_held",
              scope: "current",
              values: ["Account Executive"],
            }),
          ],
        }),
        ranking: [
          {
            companyIds: null,
            kind: "judgement",
            max: null,
            min: null,
            signal: null,
            text: "Is comfortable with cold calling",
            values: null,
            weight: "medium",
          },
        ],
      });
      const requests: string[] = [];
      await scan(
        createDatabase(preferenceSpec),
        scriptedSearch(accepted(people)),
        {
          companyFacts: companyFactsPorts().ports,
          companyLookup: lookupDescribed(requests),
          maximumOrdinal: 1,
        },
      );
      expect(requests).toEqual([
        "Employer 1 Synthetic",
        "Employer 2 Synthetic",
      ]);
    });

    it("ends the description pass when the code stage's lookups were refused, whatever the spec holds", async () => {
      const both = specFor(threeVariants, {
        definitions: [recentlyFunded],
        requirements: [
          requirement("funded", {
            definitionId: "recently-funded",
            kind: "employer_definition",
            minMonths: null,
            quantifier: "current",
          }),
          requirement("cold-calling", {
            kind: "judgement",
            text: "Is comfortable with cold calling",
          }),
        ],
      });
      for (const refusal of [
        {
          errorCode: "provider_rate_limited" as const,
          outcome: "failed" as const,
          retryable: true,
        },
        {
          errorCode: "provider_timeout" as const,
          outcome: "ambiguous" as const,
        },
        {
          errorCode: "provider_unavailable" as const,
          outcome: "failed" as const,
          retryable: true,
        },
      ]) {
        const requests: string[] = [];
        const refused: SourcingCompanyLookupPort = {
          lookup: async (request) => {
            requests.push(request.query);
            return {
              ...refusal,
              dispatched: true,
              metadata: {
                costMicroUsd: null,
                requestId: null,
                retryAfterMs: refusal.outcome === "failed" ? 4_000 : null,
              },
            } as never;
          },
          provider: "exa",
        };
        const database = createDatabase(both);
        const results = await scan(database, scriptedSearch(accepted(people)), {
          companyFacts: companyFactsPorts().ports,
          companyLookup: refused,
          maximumOrdinal: 1,
        });
        // One lookup, in the code stage; the description pass makes none.
        expect(requests, refusal.errorCode).toHaveLength(1);
        expect(results).toEqual([
          expect.objectContaining({ outcome: "continue" }),
        ]);
        expect(database.state.persisted).toHaveLength(4);
      }
    });

    describe("a failure of the description pass loses nothing paid for", () => {
      type Wiring = ReturnType<typeof companyFactsPorts>["ports"];
      const failures: readonly (readonly [
        string,
        (ports: Wiring) => Wiring,
        number,
        string,
      ])[] = [
        [
          "reading the cache",
          (ports) => ({
            ...ports,
            store: {
              ...ports.store,
              loadCompanyFacts: async () => {
                throw new Error("cache down");
              },
            },
          }),
          7_000,
          "no lookup made",
        ],
        [
          "reserving a lookup",
          (ports) => ({
            ...ports,
            store: {
              ...ports.store,
              reserveSnapshots: async () => {
                throw new Error("reservation down");
              },
            },
          }),
          7_000,
          "no lookup made",
        ],
        [
          "recording a snapshot after a paid lookup",
          (ports) => ({
            ...ports,
            store: {
              ...ports.store,
              recordSnapshots: async () => {
                throw new Error("write down");
              },
            },
          }),
          21_000,
          "both lookups in flight are still settled",
        ],
      ];

      it.each(failures)(
        "%s: the page persists, the spend is settled, and one content-free warning is emitted (%#)",
        async (_name, wire, settledCost) => {
          const database = createDatabase(judgedSpec());
          const requests: string[] = [];
          const warnings: unknown[] = [];
          const results = await scan(
            database,
            scriptedSearch(accepted(people)),
            {
              companyFacts: wire(companyFactsPorts().ports),
              companyLookup: lookupDescribed(requests),
              maximumOrdinal: 1,
              warn: (warning) => warnings.push(warning),
            },
          );
          expect(results).toEqual([
            expect.objectContaining({ outcome: "continue" }),
          ]);
          expect(database.state.persisted).toHaveLength(4);
          expect(database.state.settles).toEqual([
            expect.objectContaining({
              costMicroUsd: settledCost,
              outcome: "persisted",
            }),
          ]);
          expect(warnings).toEqual([
            {
              code: "exa_description_pass_failed",
              jobId: ids.job,
              lookupsMade: (settledCost - 7_000) / 7_000,
            },
          ]);
          expect(JSON.stringify(warnings)).not.toMatch(/Employer|synthetic-/u);
        },
      );

      it("the lookup port throwing: the page persists, nothing was spent on it, one warning", async () => {
        const database = createDatabase(judgedSpec());
        const warnings: unknown[] = [];
        const throwing: SourcingCompanyLookupPort = {
          lookup: async () => {
            throw new Error("socket closed");
          },
          provider: "exa",
        };
        const results = await scan(database, scriptedSearch(accepted(people)), {
          companyFacts: companyFactsPorts().ports,
          companyLookup: throwing,
          maximumOrdinal: 1,
          warn: (warning) => warnings.push(warning),
        });
        expect(results).toEqual([
          expect.objectContaining({ outcome: "continue" }),
        ]);
        expect(database.state.persisted).toHaveLength(4);
        expect(database.state.settles).toEqual([
          expect.objectContaining({
            costMicroUsd: 7_000,
            outcome: "persisted",
          }),
        ]);
        expect(warnings).toHaveLength(1);
      });

      it("emits nothing when no one is listening", async () => {
        const database = createDatabase(judgedSpec());
        const results = await scan(database, scriptedSearch(accepted(people)), {
          companyFacts: {
            ...companyFactsPorts().ports,
            store: {
              ...companyFactsPorts().ports.store,
              loadCompanyFacts: async () => {
                throw new Error("cache down");
              },
            },
          },
          companyLookup: lookupDescribed([]),
          maximumOrdinal: 1,
        });
        expect(results).toEqual([
          expect.objectContaining({ outcome: "continue" }),
        ]);
      });
    });

    it("looks up only as many employers as the page's dollar budget covers and still persists the page", async () => {
      // 30,000 less this search (7,000) and the two variants still to come
      // (14,000) leaves 9,000: one lookup at 7,000.
      const database = createDatabase(judgedSpec(), {
        costCapMicroUsd: 30_000,
      });
      const requests: string[] = [];
      const { cache, ports } = companyFactsPorts();

      const results = await scan(database, scriptedSearch(accepted(people)), {
        companyFacts: ports,
        companyLookup: lookupDescribed(requests),
        maximumOrdinal: 1,
      });

      expect(results).toEqual([
        expect.objectContaining({ outcome: "continue" }),
      ]);
      expect(requests).toEqual(["Employer 1 Synthetic"]);
      expect(cache.has("synthetic-company-2")).toBe(false);
      expect(database.state.settles).toEqual([
        expect.objectContaining({ costMicroUsd: 14_000, outcome: "persisted" }),
      ]);
      expect(database.state.persisted).toHaveLength(4);
    });

    it("looks nothing up when the budget is already spent, and the page persists", async () => {
      const database = createDatabase(judgedSpec(), {
        costCapMicroUsd: 21_000,
      });
      const requests: string[] = [];
      const results = await scan(database, scriptedSearch(accepted(people)), {
        companyFacts: companyFactsPorts().ports,
        companyLookup: lookupDescribed(requests),
        maximumOrdinal: 1,
      });
      expect(requests).toEqual([]);
      expect(results).toEqual([
        expect.objectContaining({ outcome: "continue" }),
      ]);
      expect(database.state.persisted).toHaveLength(4);
    });

    it("persists the page with no description when the provider refuses a lookup", async () => {
      const database = createDatabase(judgedSpec());
      const requests: string[] = [];
      const { cache, ports } = companyFactsPorts();
      const refused: SourcingCompanyLookupPort = {
        lookup: async (request) => {
          requests.push(request.query);
          return {
            dispatched: true,
            errorCode: "provider_rate_limited",
            metadata: {
              costMicroUsd: null,
              requestId: null,
              retryAfterMs: 4_000,
            },
            outcome: "failed",
            retryable: true,
          };
        },
        provider: "exa",
      };
      const results = await scan(database, scriptedSearch(accepted(people)), {
        companyFacts: ports,
        companyLookup: refused,
        maximumOrdinal: 1,
      });
      expect(requests).toEqual(["Employer 1 Synthetic"]);
      expect(cache.size).toBe(0);
      expect(results).toEqual([
        expect.objectContaining({ outcome: "continue" }),
      ]);
      expect(database.state.settles).toEqual([
        expect.objectContaining({ costMicroUsd: 7_000, outcome: "persisted" }),
      ]);
      expect(database.state.persisted).toHaveLength(4);
    });
  });
});
