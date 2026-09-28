import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type {
  SourcingRunSearchCallContext,
  SourcingRunSearchOutcome,
  SourcingRunSearchPort,
  SourcingRunSearchRequest,
} from "@provena/application";

import {
  createInMemoryRescore,
  createInMemoryScanRun,
  runInMemoryRescore,
  runInMemoryScan,
} from "./sourcing-canary-scan.js";
import {
  composeLocalCompanyFacts,
  createInMemoryCompanyFactsStore,
} from "./sourcing-local-company-facts.js";
import { createSourcingCanaryCreditLedger } from "./sourcing-canary-core.js";

const titleSpec = Object.freeze({
  definitions: [] as const,
  filters: [
    {
      companyIds: null,
      field: "current_title" as const,
      max: null,
      min: null,
      mode: "include" as const,
      radiusKm: null,
      values: ["Founding Account Executive"],
    },
  ],
  kind: "checklist" as const,
  notes: { answers: [], assumptions: [] },
  ranking: [],
  requirements: [
    {
      allowance: { max: null, min: null },
      id: "r1",
      label: "Held a founding title",
      origin: "member" as const,
      rule: {
        kind: "title_held" as const,
        scope: "any" as const,
        values: ["Founding Account Executive"],
      },
    },
  ],
  schemaVersion: 1 as const,
  sort: "stable" as const,
});

function profile(
  personId: string,
  title: string,
  pastCompanyIds: readonly number[] = [],
) {
  return {
    basic_profile: {
      current_title: title,
      headline: "Synthetic headline",
      name: `Synthetic Person ${personId}`,
    },
    crustdata_person_id: personId,
    education: { schools: [] },
    experience: {
      employment_details: {
        current: [
          {
            crustdata_company_id: 1,
            end_date: null,
            name: "Synthetic Current Co",
            start_date: "2022-01-01T00:00:00",
            title,
          },
        ],
        past: pastCompanyIds.map((id) => ({
          crustdata_company_id: id,
          end_date: "2021-12-01T00:00:00",
          name: `Synthetic Past Co ${id}`,
          start_date: "2019-01-01T00:00:00",
          title: "Sales Development Representative",
        })),
      },
    },
    professional_network: {},
    social_handles: {
      professional_network_identifier: {
        profile_url: `https://www.linkedin.com/in/synthetic-${personId}`,
      },
    },
  };
}

interface FakePage {
  readonly creditsUsedMilli: number | null;
  readonly cursorState: "more_available" | "provider_exhausted" | "unreported";
  readonly nextCursor: string | null;
  readonly people: readonly string[];
  readonly pastCompanyIds?: readonly number[];
}

function pagedSearch(pages: readonly FakePage[]): SourcingRunSearchPort & {
  readonly requests: SourcingRunSearchRequest[];
} {
  const requests: SourcingRunSearchRequest[] = [];
  return {
    provider: "crust",
    requests,
    search: async (
      request: SourcingRunSearchRequest,
      context: SourcingRunSearchCallContext,
    ): Promise<SourcingRunSearchOutcome> => {
      assert.equal(typeof context.correlationId, "string");
      requests.push(request);
      const page = pages[requests.length - 1];
      if (page === undefined) {
        return Object.freeze({
          cursorState: "provider_exhausted" as const,
          dispatched: true as const,
          metadata: Object.freeze({ creditsUsedMilli: 0 }),
          nextCursor: null,
          outcome: "accepted" as const,
          profiles: [],
          totalCount: 0,
        });
      }
      return Object.freeze({
        cursorState: page.cursorState,
        dispatched: true as const,
        metadata: Object.freeze({ creditsUsedMilli: page.creditsUsedMilli }),
        nextCursor: page.nextCursor,
        outcome: "accepted" as const,
        profiles: page.people.map((person) =>
          profile(person, "Founding Account Executive", page.pastCompanyIds),
        ),
        totalCount: 500,
      });
    },
  };
}

const clock = {
  now: () => new Date("2026-09-28T00:00:00.000Z"),
  sleepUntil: async () => undefined,
};

const storeClock = {
  now: () => new Date("2026-09-28T00:00:00.000Z"),
  sleep: async () => undefined,
};

function scanRun(
  overrides: Partial<Parameters<typeof createInMemoryScanRun>[0]> = {},
) {
  return createInMemoryScanRun({
    creditCapMilli: 30_000,
    jobId: "job-1",
    pageSize: 3,
    poolAsOfDate: "2026-09-28",
    requestedMatchCount: 5,
    runId: "run-1",
    specJson: titleSpec,
    ...overrides,
  });
}

describe("in-memory scan port", () => {
  it("scans page by page, forwarding each page's cursor, until the requested Matches", async () => {
    const run = scanRun();
    const search = pagedSearch([
      {
        creditsUsedMilli: 90,
        cursorState: "more_available",
        nextCursor: "c1",
        people: ["a", "b", "c"],
      },
      {
        creditsUsedMilli: 90,
        cursorState: "more_available",
        nextCursor: "c2",
        people: ["d", "e", "f"],
      },
      {
        creditsUsedMilli: 90,
        cursorState: "more_available",
        nextCursor: "c3",
        people: ["g", "h", "i"],
      },
    ]);
    const outcome = await runInMemoryScan(
      run,
      search,
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, {
      outcome: "completed",
      stopReason: "target_reached",
    });
    // Six Matches on two pages reach the target of five; a third is never asked for.
    assert.equal(search.requests.length, 2);
    assert.equal(search.requests[0]?.cursor, null);
    assert.equal(search.requests[1]?.cursor, "c1");
    const snapshot = run.snapshot();
    assert.equal(snapshot.matchCount, 6);
    assert.equal(snapshot.scannedCount, 6);
    assert.equal(snapshot.pageCount, 2);
    assert.equal(snapshot.peopleCreditsUsedMilli, 180);
    assert.equal(snapshot.stopReason, "target_reached");
    assert.equal(snapshot.completed, true);
  });

  it("stops on pool_exhausted when the provider reports no more pages", async () => {
    const run = scanRun({ requestedMatchCount: 50 });
    const search = pagedSearch([
      {
        creditsUsedMilli: 90,
        cursorState: "provider_exhausted",
        nextCursor: null,
        people: ["a", "b", "c"],
      },
    ]);
    const outcome = await runInMemoryScan(
      run,
      search,
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, {
      outcome: "completed",
      stopReason: "pool_exhausted",
    });
    assert.equal(search.requests.length, 1);
  });

  it("stops on pool_exhausted after a short page even with a cursor", async () => {
    const run = scanRun({ requestedMatchCount: 50 });
    const search = pagedSearch([
      {
        creditsUsedMilli: 60,
        cursorState: "more_available",
        nextCursor: "c1",
        people: ["a", "b"],
      },
    ]);
    const outcome = await runInMemoryScan(
      run,
      search,
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, {
      outcome: "completed",
      stopReason: "pool_exhausted",
    });
  });

  it("stops on credit_cap when another page's price no longer fits under the cap", async () => {
    // Two 2,000-milli pages leave 1,000 of a 5,000 cap, below one more price.
    const run = scanRun({ creditCapMilli: 5_000, requestedMatchCount: 500 });
    const search = pagedSearch([
      {
        creditsUsedMilli: 2_000,
        cursorState: "more_available",
        nextCursor: "c1",
        people: ["a", "b", "c"],
      },
      {
        creditsUsedMilli: 2_000,
        cursorState: "more_available",
        nextCursor: "c2",
        people: ["d", "e", "f"],
      },
      {
        creditsUsedMilli: 2_000,
        cursorState: "more_available",
        nextCursor: "c3",
        people: ["g", "h", "i"],
      },
    ]);
    const outcome = await runInMemoryScan(
      run,
      search,
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, {
      outcome: "completed",
      stopReason: "credit_cap",
    });
    assert.equal(search.requests.length, 2);
    assert(run.snapshot().peopleCreditsUsedMilli <= 5_000);
  });

  it("charges a page whose cost the provider never reported one conservative price", async () => {
    // Page size 3 prices an unreported page at 90 milli; a 200 cap holds two.
    const run = scanRun({ creditCapMilli: 200, requestedMatchCount: 500 });
    const search = pagedSearch([
      {
        creditsUsedMilli: null,
        cursorState: "more_available",
        nextCursor: "c1",
        people: ["a", "b", "c"],
      },
      {
        creditsUsedMilli: null,
        cursorState: "more_available",
        nextCursor: "c2",
        people: ["d", "e", "f"],
      },
      {
        creditsUsedMilli: null,
        cursorState: "more_available",
        nextCursor: "c3",
        people: ["g", "h", "i"],
      },
    ]);
    const outcome = await runInMemoryScan(
      run,
      search,
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, {
      outcome: "completed",
      stopReason: "credit_cap",
    });
    assert.equal(search.requests.length, 2);
    assert.equal(run.snapshot().peopleCreditsUsedMilli, 180);
  });

  it("stops on page_cap after ten pages", async () => {
    const run = scanRun({ pageSize: 2, requestedMatchCount: 500 });
    const search = pagedSearch(
      Array.from({ length: 12 }, (_, page) => ({
        creditsUsedMilli: 1,
        cursorState: "more_available" as const,
        nextCursor: `c${page + 1}`,
        people: [`p${page}a`, `p${page}b`],
      })),
    );
    const outcome = await runInMemoryScan(
      run,
      search,
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, { outcome: "completed", stopReason: "page_cap" });
    assert.equal(search.requests.length, 10);
  });

  it("skips a person already persisted on an earlier page rather than counting them twice", async () => {
    const run = scanRun({ requestedMatchCount: 50 });
    const search = pagedSearch([
      {
        creditsUsedMilli: 90,
        cursorState: "more_available",
        nextCursor: "c1",
        people: ["a", "b", "c"],
      },
      {
        creditsUsedMilli: 90,
        cursorState: "provider_exhausted",
        nextCursor: null,
        people: ["c", "d", "e"],
      },
    ]);
    await runInMemoryScan(run, search, undefined, clock, "job-1");
    const snapshot = run.snapshot();
    assert.equal(snapshot.matchCount, 5);
    assert.equal(run.persistedRows().length, 5);
    // Scanned counts what the provider returned, duplicates included.
    assert.equal(snapshot.scannedCount, 6);
  });

  it("claims a page with the headroom left before that page's own search", async () => {
    const run = scanRun({ creditCapMilli: 10_000, requestedMatchCount: 50 });
    const first = await run.claimSourcingScanPage("job-1", 1);
    assert.equal(first.outcome, "page");
    if (first.outcome !== "page") return;
    assert.equal(first.remainingCreditMilli, 10_000);
    assert.equal(first.poolAsOfDate, "2026-09-28");
    assert.equal(first.pageSize, 3);
    // Company-facts spend recorded against the run comes off the next claim.
    assert.equal(
      await run.recordCompanyCreditsUsed({
        claimToken: first.claimToken,
        companyCreditsUsedMilli: 2_500,
        jobId: "job-1",
        pageId: first.pageId,
      }),
      true,
    );
    assert.equal(
      await run
        .markSourcingScanPageDispatched({
          claimToken: first.claimToken,
          jobId: "job-1",
          pageId: first.pageId,
        })
        .then((result) => result.outcome),
      "dispatched",
    );
    await run.settleSourcingScanPage({
      claimToken: first.claimToken,
      creditsUsedMilli: 1_000,
      cursorOut: "c1",
      cursorState: "more_available",
      failureCode: null,
      jobId: "job-1",
      outcome: "persisted",
      pageId: first.pageId,
      poolTotalCount: 100,
      requirementPassCounts: [],
      returnedCount: 3,
    });
    const second = await run.claimSourcingScanPage("job-1", 2);
    assert.equal(second.outcome, "page");
    if (second.outcome !== "page") return;
    assert.equal(second.remainingCreditMilli, 10_000 - 1_000 - 2_500);
    assert.equal(second.cursorIn, "c1");
  });

  it("refuses a stale claim token, an unknown job and an out-of-order ordinal", async () => {
    const run = scanRun();
    assert.equal(
      (await run.claimSourcingScanPage("other-job", 1)).outcome,
      "not_found",
    );
    assert.equal(
      (await run.claimSourcingScanPage("job-1", 2)).outcome,
      "not_found",
    );
    const first = await run.claimSourcingScanPage("job-1", 1);
    assert.equal(first.outcome, "page");
    if (first.outcome !== "page") return;
    assert.equal(
      (
        await run.markSourcingScanPageDispatched({
          claimToken: "stale-token",
          jobId: "job-1",
          pageId: first.pageId,
        })
      ).outcome,
      "stale",
    );
  });

  it("settles a page whose search failed as a failed run with no further page", async () => {
    const run = scanRun();
    const failing: SourcingRunSearchPort = {
      provider: "crust",
      search: async () =>
        Object.freeze({
          dispatched: true,
          errorCode: "provider_unavailable" as const,
          metadata: Object.freeze({ creditsUsedMilli: null }),
          outcome: "failed" as const,
        }),
    };
    const outcome = await runInMemoryScan(
      run,
      failing,
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, { outcome: "failed" });
    assert.equal(run.snapshot().failed, true);
    assert.equal(run.snapshot().stopReason, "failed");
  });
});

// A definition measured today needs each employer's snapshot, which is what
// exercises the company-facts budget the scan hands `ensureCompanyFacts`.
const definitionSpec = Object.freeze({
  ...titleSpec,
  definitions: Object.freeze([
    Object.freeze({
      id: "hg",
      kind: "company_class" as const,
      name: "High growth",
      predicate: Object.freeze({
        foundedAfter: null,
        measured: "today" as const,
        minHeadcountGrowthPctPerYear: 10,
        minTotalRaisedUsd: 0,
        notAcquired: false,
        notPublic: false,
      }),
    }),
  ]),
  requirements: Object.freeze([
    Object.freeze({
      allowance: { max: null, min: 10 },
      id: "high-growth",
      label: "Worked at a high-growth company",
      origin: "member" as const,
      rule: Object.freeze({
        definitionId: "hg",
        kind: "employer_definition" as const,
        quantifier: "any" as const,
      }),
    }),
  ]),
});

function fakeCompanyProvider() {
  const calls = { enrich: 0, search: 0 };
  return {
    calls,
    provider: {
      enrich: async () => {
        calls.enrich += 1;
        return { creditsUsedMilli: 0, results: [] };
      },
      searchByIds: async (ids: readonly number[]) => {
        calls.search += 1;
        return {
          creditsUsedMilli: ids.length * 30,
          results: ids.map((id) => ({
            acquisitionStatus: null,
            growthPctTwelveMonthToday: 25,
            ipoOn: null,
            providerCompanyId: id,
            totalInvestmentUsd: null,
            yearFounded: null,
          })),
        };
      },
    },
  };
}

describe("in-memory scan with company facts", () => {
  it("hands company facts the headroom left after the page's own search, never spending past it", async () => {
    // 1,000 of cap, a 900-milli search: 100 remain, room for three 30-milli
    // snapshots of the page's six employers.
    const run = scanRun({
      creditCapMilli: 1_000,
      requestedMatchCount: 50,
      specJson: definitionSpec,
    });
    const search = pagedSearch([
      {
        creditsUsedMilli: 900,
        cursorState: "provider_exhausted",
        nextCursor: null,
        pastCompanyIds: [11, 12, 13, 14, 15],
        people: ["a"],
      },
    ]);
    const fake = fakeCompanyProvider();
    const ledger = createSourcingCanaryCreditLedger(50);
    const facts = composeLocalCompanyFacts(fake.provider, ledger, {
      now: () => new Date("2026-09-28T00:00:00.000Z"),
      sleep: async () => undefined,
    });
    const outcome = await runInMemoryScan(
      run,
      search,
      facts.ports,
      clock,
      "job-1",
    );
    assert.equal(outcome.outcome, "completed");
    const snapshot = run.snapshot();
    assert(
      snapshot.companyCreditsUsedMilli <= 100,
      `company spend ${snapshot.companyCreditsUsedMilli} exceeded the 100 headroom`,
    );
    assert.equal(snapshot.companyCreditsUsedMilli, 90);
    assert.equal(facts.counters.snapshotCalls(), 1);
    assert(
      snapshot.peopleCreditsUsedMilli + snapshot.companyCreditsUsedMilli <=
        1_000,
    );
  });
});

describe("in-memory rescore", () => {
  it("re-checks every persisted row from its stored profile and the cache with no provider", async () => {
    const run = scanRun({ requestedMatchCount: 50 });
    const search = pagedSearch([
      {
        creditsUsedMilli: 90,
        cursorState: "provider_exhausted",
        nextCursor: null,
        people: ["a", "b", "c"],
      },
    ]);
    await runInMemoryScan(run, search, undefined, clock, "job-1");
    const rows = run.persistedRows();
    assert.equal(rows.length, 3);

    const store = createInMemoryCompanyFactsStore(storeClock);
    const rescore = createInMemoryRescore(rows, "rescore-token");
    assert.equal(rescore.batchCount(), 1);
    const persisted = await runInMemoryRescore(
      rescore,
      { loadCompanyFacts: store.loadCompanyFacts },
      "job-2",
      "rescore-token",
      titleSpec,
      "2026-09-28",
    );
    assert.equal(persisted, true);
    assert.deepEqual(rescore.rescoredBands(), { match: 3 });
    // Only the search the scan itself made: the rescore issued none.
    assert.equal(search.requests.length, 1);
  });

  it("refuses a batch under a stale claim token", async () => {
    const run = scanRun({ requestedMatchCount: 50 });
    await runInMemoryScan(
      run,
      pagedSearch([
        {
          creditsUsedMilli: 90,
          cursorState: "provider_exhausted",
          nextCursor: null,
          people: ["a"],
        },
      ]),
      undefined,
      clock,
      "job-1",
    );
    const rescore = createInMemoryRescore(run.persistedRows(), "rescore-token");
    const store = createInMemoryCompanyFactsStore(storeClock);
    assert.equal(
      await runInMemoryRescore(
        rescore,
        { loadCompanyFacts: store.loadCompanyFacts },
        "job-2",
        "a-different-token",
        titleSpec,
        "2026-09-28",
      ),
      false,
    );
  });
});
