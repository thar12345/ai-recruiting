import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type {
  ExaSourcingRunSearchOutcome,
  ExaSourcingRunSearchPort,
  ExaSourcingRunSearchRow,
  SourcingRunScanCompanyFactsPorts,
} from "@provena/application";
import { unavailableSourcingCompanyLookup } from "@provena/application";
import { FakeExaCompanySearch } from "@provena/testkit";

import {
  createExaSpendLedger,
  ledgerGatedPeopleSearch,
} from "./exa-spend-ledger.js";
import {
  createInMemoryCompanyFactsStore,
  createInMemoryExaScanRun,
  createInMemoryRescore,
  inMemoryExaScanContinuationRefusal,
  runInMemoryExaScan,
  runInMemoryRescore,
  systemCompanyFactsClock,
  type InMemoryExaScanContinuationSource,
  type InMemoryExaScanOptions,
} from "./sourcing-canary-exa-scan.js";

const poolDate = "2026-10-31";

function planSpec(
  variants: readonly { numResults: number; query: string }[],
  titles: readonly string[] = ["Founding Account Executive"],
) {
  return Object.freeze({
    definitions: [] as const,
    kind: "checklist" as const,
    notes: { answers: [], assumptions: [] },
    queryPlan: { schemaVersion: 1 as const, variants },
    ranking: [],
    requirements: [
      {
        allowance: { max: null, min: null },
        id: "r1",
        label: "Held a founding title",
        origin: "chosen" as const,
        rule: {
          companyIds: null,
          definitionId: null,
          kind: "title_held" as const,
          max: null,
          min: null,
          minMonths: null,
          quantifier: null,
          scope: "any" as const,
          text: null,
          value: null,
          values: [...titles],
        },
      },
    ],
    schemaVersion: 2 as const,
  });
}

const threeVariants = [
  { numResults: 10, query: "variant zero" },
  { numResults: 10, query: "variant one" },
  { numResults: 10, query: "variant two" },
  { numResults: 10, query: "variant three" },
];

function personRow(
  id: string,
  title = "Founding Account Executive",
  url: string | null = `https://www.linkedin.com/in/synthetic-${id}`,
): ExaSourcingRunSearchRow {
  return Object.freeze({
    image: null,
    text: null,
    entity: Object.freeze({
      educationHistory: Object.freeze([]),
      firstName: "Synthetic",
      id,
      lastName: id,
      location: "Synthetic City, Nowhere",
      name: `Synthetic ${id}`,
      workHistory: Object.freeze([
        Object.freeze({
          company: Object.freeze({
            id: "synthetic-company-1",
            name: "Northwind",
          }),
          dates: Object.freeze({ from: "2024-01-01", to: null }),
          location: null,
          title,
        }),
      ]),
    }),
    publishedDate: null,
    title: `Synthetic ${id}`,
    url,
  });
}

interface PageScript {
  readonly cost?: number | null;
  readonly people: readonly string[];
}

/** One scripted answer per search, in order; later calls find nobody. */
function scriptedSearch(
  pages: readonly PageScript[],
): ExaSourcingRunSearchPort & {
  readonly requests: { numResults: number; query: string }[];
} {
  const requests: { numResults: number; query: string }[] = [];
  return {
    provider: "exa",
    requests,
    search: async (request): Promise<ExaSourcingRunSearchOutcome> => {
      requests.push({ numResults: request.numResults, query: request.query });
      const page = pages[requests.length - 1] ?? { people: [] };
      return Object.freeze({
        dispatched: true as const,
        metadata: Object.freeze({
          costMicroUsd: page.cost === undefined ? 7_000 : page.cost,
          requestId: "synthetic-request",
          retryAfterMs: null,
        }),
        outcome: "accepted" as const,
        value: page.people.map((id) => personRow(id)),
      });
    },
  };
}

// The page's deadline for company lookups is this clock plus two minutes and
// is compared with the facts clock, which is the real one: a fixed instant
// would put every deadline in the past once the day moves on.
const clock = {
  now: () => new Date(),
  sleepUntil: async () => undefined,
};

function scanRun(
  overrides: Partial<InMemoryExaScanOptions> & { specJson?: unknown } = {},
) {
  return createInMemoryExaScanRun({
    costCapMicroUsd: 100_000,
    jobId: "job-1",
    pageSize: 100,
    poolAsOfDate: poolDate,
    requestedMatchCount: 25,
    runId: "11111111-1111-4111-8111-111111111111",
    specJson: planSpec(threeVariants),
    variantCap: 2,
    ...overrides,
  });
}

const exaOnly = (search: ExaSourcingRunSearchPort) => ({
  companyLookup: unavailableSourcingCompanyLookup,
  search,
});

describe("in-memory Exa scan port", () => {
  it("issues one variant per page in plan order and stores the next index as the cursor", async () => {
    const run = scanRun();
    const search = scriptedSearch([{ people: ["a", "b"] }, { people: ["c"] }]);
    const outcome = await runInMemoryExaScan(
      run,
      exaOnly(search),
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, { outcome: "completed", stopReason: "page_cap" });
    assert.deepEqual(
      search.requests.map((request) => request.query),
      ["variant zero", "variant one"],
    );
    const source = run.continuationSource();
    assert.equal(source.cursor, "2");
    assert.equal(source.cursorState, "more_available");
    assert.equal(source.completed, true);
    const snapshot = run.snapshot();
    assert.deepEqual(snapshot.variantIndices, [0, 1]);
    assert.equal(snapshot.pageCount, 2);
    assert.equal(snapshot.scannedCount, 3);
    assert.equal(snapshot.costMicroUsd, 14_000);
    assert.equal(snapshot.matchCount, 3);
    assert.deepEqual(run.systemTurnCodes().slice(0, 1), ["searching"]);
    assert.ok(run.systemTurnCodes().includes("done"));
  });

  it("stops on pool_exhausted once the plan has no variant left", async () => {
    const run = scanRun({
      specJson: planSpec(threeVariants.slice(0, 2)),
      variantCap: 5,
    });
    const search = scriptedSearch([{ people: ["a"] }, { people: ["b"] }]);
    const outcome = await runInMemoryExaScan(
      run,
      exaOnly(search),
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, {
      outcome: "completed",
      stopReason: "pool_exhausted",
    });
    assert.equal(run.continuationSource().cursor, null);
    assert.equal(run.continuationSource().cursorState, "provider_exhausted");
  });

  it("stops on pool_exhausted when a variant finds nobody the run had not seen", async () => {
    const run = scanRun({ variantCap: 4 });
    const search = scriptedSearch([{ people: ["a", "b"] }, { people: ["a"] }]);
    const outcome = await runInMemoryExaScan(
      run,
      exaOnly(search),
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, {
      outcome: "completed",
      stopReason: "pool_exhausted",
    });
    // The third variant was never issued.
    assert.equal(search.requests.length, 2);
  });

  it("stops on target_reached once Matches meet the request", async () => {
    const run = scanRun({ requestedMatchCount: 2, variantCap: 4 });
    const search = scriptedSearch([{ people: ["a", "b"] }, { people: ["c"] }]);
    const outcome = await runInMemoryExaScan(
      run,
      exaOnly(search),
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, {
      outcome: "completed",
      stopReason: "target_reached",
    });
    assert.equal(search.requests.length, 1);
    assert.equal(run.continuationSource().cursor, "1");
  });

  it("stops on credit_cap when a variant's price no longer fits under the run's cap", async () => {
    const run = scanRun({ costCapMicroUsd: 10_000, variantCap: 4 });
    const search = scriptedSearch([{ people: ["a"] }, { people: ["b"] }]);
    const outcome = await runInMemoryExaScan(
      run,
      exaOnly(search),
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, {
      outcome: "completed",
      stopReason: "credit_cap",
    });
    assert.equal(search.requests.length, 1);
    assert.equal(run.snapshot().costMicroUsd, 7_000);
  });

  it("charges a page the provider reported no cost for the variant's price", async () => {
    const run = scanRun({ variantCap: 1 });
    await runInMemoryExaScan(
      run,
      exaOnly(scriptedSearch([{ cost: null, people: ["a"] }])),
      undefined,
      clock,
      "job-1",
    );
    assert.equal(run.snapshot().costMicroUsd, 7_000);
  });

  it("does not store the same person twice, by Exa person id or by LinkedIn URL", async () => {
    const run = scanRun();
    const search: ExaSourcingRunSearchPort = {
      provider: "exa",
      search: (() => {
        let call = 0;
        return async (): Promise<ExaSourcingRunSearchOutcome> => {
          call += 1;
          const value =
            call === 1
              ? [personRow("a"), personRow("b")]
              : [
                  // The same id under another URL, and the same URL under
                  // another id.
                  personRow(
                    "a",
                    undefined,
                    "https://www.linkedin.com/in/other",
                  ),
                  personRow(
                    "c",
                    undefined,
                    "https://www.linkedin.com/in/synthetic-a",
                  ),
                  personRow("d"),
                ];
          return Object.freeze({
            dispatched: true as const,
            metadata: Object.freeze({
              costMicroUsd: 7_000,
              requestId: null,
              retryAfterMs: null,
            }),
            outcome: "accepted" as const,
            value,
          });
        };
      })(),
    };
    await runInMemoryExaScan(run, exaOnly(search), undefined, clock, "job-1");
    assert.equal(run.persistedRows().length, 3);
    assert.deepEqual(
      run.persistedRows().map((entry) => entry.row.providerPersonId),
      ["a", "b", "d"],
    );
  });

  it("settles a failed search as a failed run with no further page", async () => {
    const run = scanRun();
    const failing: ExaSourcingRunSearchPort = {
      provider: "exa",
      search: async () =>
        Object.freeze({
          dispatched: true as const,
          errorCode: "provider_unavailable" as const,
          metadata: Object.freeze({
            costMicroUsd: null,
            requestId: null,
            retryAfterMs: null,
          }),
          outcome: "failed" as const,
          retryable: true,
        }),
    };
    const outcome = await runInMemoryExaScan(
      run,
      exaOnly(failing),
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, { outcome: "failed" });
    assert.equal(run.snapshot().failed, true);
    assert.equal(run.snapshot().costMicroUsd, 0);
    assert.ok(run.systemTurnCodes().includes("failed"));
  });

  it("fails the page, not the process, when the session ledger refuses the search", async () => {
    const ledger = createExaSpendLedger(1_000);
    const inner = scriptedSearch([{ people: ["a"] }]);
    const run = scanRun();
    const outcome = await runInMemoryExaScan(
      run,
      exaOnly(ledgerGatedPeopleSearch(inner, ledger)),
      undefined,
      clock,
      "job-1",
    );
    assert.deepEqual(outcome, { outcome: "failed" });
    assert.equal(inner.requests.length, 0);
    assert.equal(ledger.refusals(), 1);
    assert.equal(run.snapshot().costMicroUsd, 0);
  });

  it("refuses a stale claim token, an unknown job and an out-of-order ordinal", async () => {
    const run = scanRun();
    assert.equal(
      (await run.claimSourcingScanPage("another-job", 1)).outcome,
      "not_found",
    );
    assert.equal(
      (await run.claimSourcingScanPage("job-1", 3)).outcome,
      "not_found",
    );
    const claim = await run.claimSourcingScanPage("job-1", 1);
    assert.equal(claim.outcome, "page");
    if (claim.outcome !== "page") throw new Error("unreachable");
    assert.equal(claim.variant?.index, 0);
    assert.equal(claim.cursorIn, "0");
    assert.equal(claim.remainingCostMicroUsd, 100_000);
    assert.equal(
      (
        await run.markSourcingScanPageDispatched({
          claimToken: "a-stale-token",
          jobId: "job-1",
          pageId: claim.pageId,
        })
      ).outcome,
      "stale",
    );
  });

  it("charges a page found dispatched at a re-claim and ends the run", async () => {
    const run = scanRun();
    const claim = await run.claimSourcingScanPage("job-1", 1);
    if (claim.outcome !== "page") throw new Error("unreachable");
    await run.markSourcingScanPageDispatched({
      claimToken: claim.claimToken,
      jobId: "job-1",
      pageId: claim.pageId,
    });
    assert.equal(
      (await run.claimSourcingScanPage("job-1", 1)).outcome,
      "ambiguous",
    );
    assert.equal(run.snapshot().costMicroUsd, 7_000);
    assert.equal(run.snapshot().failed, true);
  });
});

function continuable(
  overrides: Partial<InMemoryExaScanContinuationSource> = {},
): InMemoryExaScanContinuationSource {
  return {
    completed: true,
    cursor: "2",
    cursorState: "more_available",
    matchCount: 0,
    poolAsOfDate: poolDate,
    rows: [],
    stopReason: "page_cap",
    ...overrides,
  };
}

describe("in-memory Exa scan continuation eligibility", () => {
  const spec = planSpec(threeVariants);

  it("accepts a completed scan holding a cursor that still names a variant", () => {
    assert.equal(inMemoryExaScanContinuationRefusal(continuable(), spec), null);
  });

  it("refuses an unfinished scan", () => {
    assert.equal(
      inMemoryExaScanContinuationRefusal(
        continuable({ completed: false }),
        spec,
      ),
      "continuation_unavailable",
    );
  });

  it("reports an exhausted plan or pool, and a cursor past the plan, as plan_exhausted", () => {
    for (const source of [
      continuable({ cursor: null, cursorState: "provider_exhausted" }),
      continuable({ cursor: "9" }),
      continuable({ cursor: null }),
    ]) {
      assert.equal(
        inMemoryExaScanContinuationRefusal(source, spec),
        "plan_exhausted",
      );
    }
  });

  it("refuses a cursor that is not a variant index", () => {
    assert.equal(
      inMemoryExaScanContinuationRefusal(continuable({ cursor: "x" }), spec),
      "continuation_unavailable",
    );
    assert.throws(() =>
      scanRun({ continueFrom: continuable({ completed: false }) }),
    );
  });
});

describe("in-memory Exa scan continuation", () => {
  it("resumes at the parent's next variant with a fresh budget, carrying its rows", async () => {
    const parentRun = scanRun();
    const parentSearch = scriptedSearch([
      { people: ["a", "b"] },
      { people: ["c"] },
    ]);
    await runInMemoryExaScan(
      parentRun,
      exaOnly(parentSearch),
      undefined,
      clock,
      "job-1",
    );
    const parent = parentRun.continuationSource();
    assert.equal(parent.cursor, "2");

    const child = scanRun({
      continueFrom: parent,
      jobId: "job-2",
      poolAsOfDate: "2099-01-01",
      runId: "22222222-2222-4222-8222-222222222222",
      variantCap: 5,
    });
    const childSearch = scriptedSearch([
      { people: ["d", "a"] },
      { people: ["e"] },
    ]);
    const outcome = await runInMemoryExaScan(
      child,
      exaOnly(childSearch),
      undefined,
      clock,
      "job-2",
    );
    // Two variants remained, so the child's cap was the plan's remainder.
    assert.deepEqual(outcome, {
      outcome: "completed",
      stopReason: "pool_exhausted",
    });
    assert.deepEqual(
      childSearch.requests.map((request) => request.query),
      ["variant two", "variant three"],
    );
    const snapshot = child.snapshot();
    assert.deepEqual(snapshot.variantIndices, [2, 3]);
    assert.equal(snapshot.carriedCount, 3);
    // Only the child's own pages and dollars; the lineage's Matches.
    assert.equal(snapshot.pageCount, 2);
    assert.equal(snapshot.costMicroUsd, 14_000);
    assert.equal(snapshot.matchCount, 5);
    assert.equal(child.persistedRows().length, 5);
    assert.equal(
      child.persistedRows().filter((row) => row.carriedFromId !== null).length,
      3,
    );
    // The carried person "a" was not stored again.
    assert.equal(
      child.persistedRows().filter((row) => row.row.providerPersonId === "a")
        .length,
      1,
    );
    assert.equal(child.continuationSource().poolAsOfDate, "2099-01-01");
  });

  it("issues at least one page of its own even when the carried rows meet the target", async () => {
    const parentRun = scanRun();
    await runInMemoryExaScan(
      parentRun,
      exaOnly(scriptedSearch([{ people: ["a", "b"] }, { people: ["c"] }])),
      undefined,
      clock,
      "job-1",
    );
    const child = scanRun({
      continueFrom: parentRun.continuationSource(),
      jobId: "job-2",
      requestedMatchCount: 1,
      runId: "22222222-2222-4222-8222-222222222222",
    });
    const search = scriptedSearch([{ people: ["d"] }]);
    const outcome = await runInMemoryExaScan(
      child,
      exaOnly(search),
      undefined,
      clock,
      "job-2",
    );
    assert.deepEqual(outcome, {
      outcome: "completed",
      stopReason: "target_reached",
    });
    assert.equal(search.requests.length, 1);
  });
});

describe("in-memory Exa scan with company facts", () => {
  it("looks up the employer through the lookup port, caches it and bands the row from it", async () => {
    const store = createInMemoryCompanyFactsStore(systemCompanyFactsClock);
    const lookup = new FakeExaCompanySearch({
      kind: "ok",
      rows: [
        {
          description: null,
          fundingTotalUsd: 12_000_000,
          foundedYear: 2018,
          headcount: 120,
          headquarters: null,
          latestRound: {
            amountUsd: 9_000_000,
            date: "2024-05-01",
            name: "Series A",
          },
          name: "Northwind",
          providerCompanyId: "synthetic-company-1",
        },
      ],
    });
    const spec = Object.freeze({
      ...planSpec(threeVariants),
      definitions: [
        {
          id: "funded-startups",
          kind: "company_class" as const,
          name: "Funded startups",
          predicate: {
            foundedAfter: 2010,
            fundingStages: null,
            maxHeadcount: null,
            minHeadcount: null,
            minTotalRaisedUsd: 1_000_000,
            raisedWithinMonths: null,
          },
        },
      ],
      requirements: [
        {
          allowance: { max: null, min: null },
          id: "r1",
          label: "Has worked at a funded startup",
          origin: "chosen" as const,
          rule: {
            definitionId: "funded-startups",
            kind: "employer_definition" as const,
            minMonths: null,
            quantifier: "any" as const,
          },
        },
      ],
    });
    const run = scanRun({ specJson: spec, variantCap: 1 });
    const facts: SourcingRunScanCompanyFactsPorts = {
      clock: systemCompanyFactsClock,
      provider: {
        enrich: async () => ({ creditsUsedMilli: null, results: [] }),
        searchByIds: async () => ({ creditsUsedMilli: null, results: [] }),
      },
      store,
    };
    const outcome = await runInMemoryExaScan(
      run,
      {
        companyLookup: lookup,
        search: scriptedSearch([{ people: ["a", "b"] }]),
      },
      facts,
      clock,
      "job-1",
    );
    assert.equal(outcome.outcome, "completed");
    // Both people share one employer: one lookup, then the cache.
    assert.equal(lookup.requests.length, 1);
    assert.equal(store.snapshotCount(), 1);
    assert.equal(run.snapshot().matchCount, 2);
    // The page was charged its search and its one lookup.
    assert.equal(run.snapshot().costMicroUsd, 14_000);
  });
});

describe("in-memory rescore", () => {
  it("re-checks every persisted row from its stored profile and the cache with no provider", async () => {
    const run = scanRun({ requestedMatchCount: 50, variantCap: 1 });
    const search = scriptedSearch([{ people: ["a", "b", "c"] }]);
    await runInMemoryExaScan(run, exaOnly(search), undefined, clock, "job-1");
    const rows = run.persistedRows();
    assert.equal(rows.length, 3);

    const store = createInMemoryCompanyFactsStore(systemCompanyFactsClock);
    const rescore = createInMemoryRescore(rows, "rescore-token");
    assert.equal(rescore.batchCount(), 1);
    const persisted = await runInMemoryRescore(
      rescore,
      { loadCompanyFacts: store.loadCompanyFacts },
      "job-2",
      "rescore-token",
      planSpec(threeVariants),
      poolDate,
    );
    assert.equal(persisted, true);
    assert.deepEqual(rescore.rescoredBands(), { match: 3 });
    // Only the search the scan itself made: the rescore issued none.
    assert.equal(search.requests.length, 1);
  });

  it("refuses a batch under a stale claim token", async () => {
    const run = scanRun({ requestedMatchCount: 50 });
    await runInMemoryExaScan(
      run,
      exaOnly(scriptedSearch([{ people: ["a"] }])),
      undefined,
      clock,
      "job-1",
    );
    const rescore = createInMemoryRescore(run.persistedRows(), "rescore-token");
    const store = createInMemoryCompanyFactsStore(systemCompanyFactsClock);
    assert.equal(
      await runInMemoryRescore(
        rescore,
        { loadCompanyFacts: store.loadCompanyFacts },
        "job-2",
        "a-different-token",
        planSpec(threeVariants),
        poolDate,
      ),
      false,
    );
  });
});
