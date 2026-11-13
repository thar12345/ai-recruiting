// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  SourcingExaRunScanStore,
  SourcingRunScanPort,
} from "@provena/application";
import { sourcingChecklistSpecV2Schema } from "@provena/contracts";
import {
  FakeExaCompanySearch,
  FakeExaPeopleSearch,
  FakeSourcingRunSearch,
} from "@provena/testkit";

import {
  createExecuteSourcingScan,
  deadLetterSourcingScan,
  settleSourcingScanFailure,
} from "./execute-sourcing-scan";

const ids = {
  claim: "00000000-0000-4000-8000-000000000911",
  claim2: "00000000-0000-4000-8000-000000000912",
  company: "00000000-0000-4000-8000-000000000903",
  correlation: "00000000-0000-4000-8000-000000000904",
  job: "00000000-0000-4000-8000-000000000906",
  outbox: "00000000-0000-4000-8000-000000000907",
  page1: "00000000-0000-4000-8000-000000000913",
  page2: "00000000-0000-4000-8000-000000000914",
  role: "00000000-0000-4000-8000-000000000909",
  run: "00000000-0000-4000-8000-000000000915",
} as const;

const spec = Object.freeze({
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

function database(): SourcingRunScanPort {
  return {
    claimSourcingScanPage: vi.fn().mockResolvedValue({
      claimToken: ids.claim,
      companyId: ids.company,
      cursorIn: null,
      jobId: ids.job,
      outcome: "page",
      pageId: ids.page1,
      pageOrdinal: 1,
      pageSize: 100,
      roleId: ids.role,
      runId: ids.run,
      poolAsOfDate: null,
      remainingCostMicroUsd: null,
      remainingCreditMilli: 30_000,
      specJson: spec,
      variant: null,
    }),
    completeSourcingRun: vi.fn().mockResolvedValue({
      netNewCount: 0,
      outcome: "completed",
      runId: ids.run,
    }),
    deadLetterSourcingScan: vi
      .fn()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    markSourcingScanPageDispatched: vi
      .fn()
      .mockResolvedValue({ outcome: "dispatched" }),
    persistSourcingRunChunk: vi.fn().mockResolvedValue({
      identityConflictCount: 0,
      outcome: "persisted",
      persistedCount: 1,
      runDuplicateCount: 0,
    }),
    recordCompanyCreditsUsed: vi.fn().mockResolvedValue(true),
    settleSourcingScanPage: vi.fn().mockResolvedValue({
      hiddenCount: 0,
      matchCount: 1,
      nearMissCount: 0,
      outcome: "persisted",
      scannedCount: 1,
    }),
  };
}

function event() {
  return {
    data: {
      candidacyId: null,
      causationId: null,
      companyId: ids.company,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.job,
      roleId: ids.role,
      schemaVersion: 1,
    },
    name: "provena/sourcing-scan.requested.v1",
  };
}

function workflow(db: SourcingRunScanPort, search: FakeSourcingRunSearch) {
  const fn = createExecuteSourcingScan(
    new Inngest({ id: "execute-sourcing-scan-test", isDev: true }),
    db,
    search,
  );
  return new InngestTestEngine({ function: fn });
}

let db: SourcingRunScanPort;

beforeEach(() => {
  db = database();
});

describe("execute-sourcing-scan-v1", () => {
  it("scans one page and stops on the claim's own stop decision", async () => {
    vi.mocked(db.claimSourcingScanPage)
      .mockResolvedValueOnce({
        claimToken: ids.claim,
        companyId: ids.company,
        cursorIn: null,
        jobId: ids.job,
        outcome: "page",
        pageId: ids.page1,
        pageOrdinal: 1,
        pageSize: 100,
        roleId: ids.role,
        runId: ids.run,
        poolAsOfDate: null,
        remainingCostMicroUsd: null,
        remainingCreditMilli: 30_000,
        specJson: spec,
        variant: null,
      })
      .mockResolvedValueOnce({
        claimToken: ids.claim2,
        jobId: ids.job,
        outcome: "stop",
        runId: ids.run,
        stopReason: "pool_exhausted",
      });
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "completed",
      runId: ids.run,
      stopReason: "pool_exhausted",
    });
    expect(db.completeSourcingRun).toHaveBeenCalledWith({
      claimToken: ids.claim2,
      creditsUsedMilli: null,
      jobId: ids.job,
      quarantinedCount: 0,
      returnedCount: 0,
      stopReason: "pool_exhausted",
    });
    expect(search.requests).toHaveLength(1);
  });

  it("continues across two pages before the second page stops the scan", async () => {
    vi.mocked(db.claimSourcingScanPage)
      .mockResolvedValueOnce({
        claimToken: ids.claim,
        companyId: ids.company,
        cursorIn: null,
        jobId: ids.job,
        outcome: "page",
        pageId: ids.page1,
        pageOrdinal: 1,
        pageSize: 100,
        roleId: ids.role,
        runId: ids.run,
        poolAsOfDate: null,
        remainingCostMicroUsd: null,
        remainingCreditMilli: 30_000,
        specJson: spec,
        variant: null,
      })
      .mockResolvedValueOnce({
        claimToken: ids.claim2,
        companyId: ids.company,
        cursorIn: "cursor-2",
        jobId: ids.job,
        outcome: "page",
        pageId: ids.page2,
        pageOrdinal: 2,
        pageSize: 100,
        roleId: ids.role,
        runId: ids.run,
        poolAsOfDate: null,
        remainingCostMicroUsd: null,
        remainingCreditMilli: 30_000,
        specJson: spec,
        variant: null,
      })
      .mockResolvedValueOnce({
        claimToken: ids.claim2,
        jobId: ids.job,
        outcome: "stop",
        runId: ids.run,
        stopReason: "target_reached",
      });
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "completed",
      stopReason: "target_reached",
    });
    expect(search.requests).toHaveLength(2);
    expect(db.persistSourcingRunChunk).toHaveBeenCalledTimes(2);
    // Inngest persists step outputs; only identifiers and counts may cross.
    const serialized = JSON.stringify(result.result);
    expect(serialized).not.toContain("Acme");
  });

  it("walks the pages an earlier job persisted without searching, then scans the next fresh page", async () => {
    vi.mocked(db.claimSourcingScanPage).mockImplementation(
      async (_jobId: string, pageOrdinal: number) => {
        if (pageOrdinal <= 2) {
          return { outcome: "already_persisted" as const };
        }
        if (pageOrdinal === 3) {
          return {
            claimToken: ids.claim,
            companyId: ids.company,
            cursorIn: "cursor-3",
            jobId: ids.job,
            outcome: "page" as const,
            pageId: ids.page1,
            pageOrdinal,
            pageSize: 100,
            poolAsOfDate: null,
            remainingCostMicroUsd: null,
            remainingCreditMilli: 30_000,
            roleId: ids.role,
            runId: ids.run,
            specJson: spec,
            variant: null,
          };
        }
        return {
          claimToken: ids.claim2,
          jobId: ids.job,
          outcome: "stop" as const,
          runId: ids.run,
          stopReason: "pool_exhausted" as const,
        };
      },
    );
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "completed",
      stopReason: "pool_exhausted",
    });
    expect(vi.mocked(db.claimSourcingScanPage).mock.calls).toEqual([
      [ids.job, 1],
      [ids.job, 2],
      [ids.job, 3],
      [ids.job, 4],
    ]);
    expect(search.requests).toHaveLength(1);
    expect(db.persistSourcingRunChunk).toHaveBeenCalledTimes(1);
  });

  it("scans past twenty pages and stops on the forty-first claim", async () => {
    vi.mocked(db.claimSourcingScanPage).mockImplementation(
      async (_jobId: string, pageOrdinal: number) =>
        pageOrdinal <= 40
          ? {
              claimToken: ids.claim,
              companyId: ids.company,
              cursorIn: pageOrdinal === 1 ? null : `cursor-${pageOrdinal}`,
              jobId: ids.job,
              outcome: "page" as const,
              pageId: ids.page1,
              pageOrdinal,
              pageSize: 100,
              poolAsOfDate: null,
              remainingCostMicroUsd: null,
              remainingCreditMilli: 250_000,
              roleId: ids.role,
              runId: ids.run,
              specJson: spec,
              variant: null,
            }
          : {
              claimToken: ids.claim2,
              jobId: ids.job,
              outcome: "stop" as const,
              runId: ids.run,
              stopReason: "page_cap" as const,
            },
    );
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "completed",
      stopReason: "page_cap",
    });
    expect(search.requests).toHaveLength(40);
    expect(db.claimSourcingScanPage).toHaveBeenLastCalledWith(ids.job, 41);
  });

  it("ends the function on a claim outcome the claim itself already settled", async () => {
    vi.mocked(db.claimSourcingScanPage).mockResolvedValue({
      outcome: "already_settled",
    });
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "already_settled" });
    expect(search.requests).toHaveLength(0);
  });

  it("ends the function without a page when the requester is no longer active", async () => {
    vi.mocked(db.claimSourcingScanPage).mockResolvedValue({
      outcome: "requester_inactive",
    });
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "requester_inactive" });
    expect(search.requests).toHaveLength(0);
    expect(db.claimSourcingScanPage).toHaveBeenCalledTimes(1);
    expect(db.completeSourcingRun).not.toHaveBeenCalled();
  });

  it("stops scanning at the next page when the requester is revoked mid-run", async () => {
    vi.mocked(db.claimSourcingScanPage)
      .mockResolvedValueOnce({
        claimToken: ids.claim,
        companyId: ids.company,
        cursorIn: null,
        jobId: ids.job,
        outcome: "page",
        pageId: ids.page1,
        pageOrdinal: 1,
        pageSize: 100,
        roleId: ids.role,
        runId: ids.run,
        poolAsOfDate: null,
        remainingCostMicroUsd: null,
        remainingCreditMilli: 30_000,
        specJson: spec,
        variant: null,
      })
      .mockResolvedValueOnce({ outcome: "requester_inactive" });
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "requester_inactive" });
    expect(search.requests).toHaveLength(1);
    expect(db.claimSourcingScanPage).toHaveBeenCalledTimes(2);
    expect(db.completeSourcingRun).not.toHaveBeenCalled();
  });

  it("stops scanning after the page in flight when the run is stopped between pages", async () => {
    vi.mocked(db.claimSourcingScanPage)
      .mockResolvedValueOnce({
        claimToken: ids.claim,
        companyId: ids.company,
        cursorIn: null,
        jobId: ids.job,
        outcome: "page",
        pageId: ids.page1,
        pageOrdinal: 1,
        pageSize: 100,
        roleId: ids.role,
        runId: ids.run,
        poolAsOfDate: null,
        remainingCostMicroUsd: null,
        remainingCreditMilli: 30_000,
        specJson: spec,
        variant: null,
      })
      .mockResolvedValueOnce({ outcome: "already_settled" });
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "already_settled" });
    expect(search.requests).toHaveLength(1);
    expect(db.claimSourcingScanPage).toHaveBeenCalledTimes(2);
    expect(db.completeSourcingRun).not.toHaveBeenCalled();
  });

  it("ends without another provider call when the run is stopped during the page", async () => {
    vi.mocked(db.settleSourcingScanPage).mockResolvedValue({
      hiddenCount: null,
      matchCount: null,
      nearMissCount: null,
      outcome: "stale",
      scannedCount: null,
    });
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "busy" });
    expect(search.requests).toHaveLength(1);
    expect(db.claimSourcingScanPage).toHaveBeenCalledOnce();
  });

  it("ends on a page marked ambiguous by the resume matrix, never calling search", async () => {
    vi.mocked(db.claimSourcingScanPage).mockResolvedValue({
      outcome: "ambiguous",
    });
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.result).toEqual({ outcome: "failed" });
    expect(search.requests).toHaveLength(0);
  });

  // A within-page "waiting -> sleepUntil -> retry" loop is not exercised
  // here: this codebase's own convention (execute-sourcing-run.test.ts,
  // evaluate-sourcing-run.test.ts) tests sleep-based retry logic by calling
  // the exported helper directly with a hand-rolled fake `step`, never
  // through InngestTestEngine's `execute()`, because its `step.sleepUntil`
  // mock does not reliably resolve when driven that way. The horizon check
  // below (no sleep reached) and `runSourcingScanPage`'s own "waiting"
  // pass-through (`sourcing-run-scan.test.ts`) cover the rest of this path.
  it("gives up in one step and settles failed once the wait horizon exceeds ten minutes", async () => {
    vi.mocked(db.claimSourcingScanPage).mockResolvedValue({
      nextEligibleAt: new Date(Date.now() + 11 * 60 * 1000).toISOString(),
      outcome: "waiting",
    });
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "failed" });
    expect(db.deadLetterSourcingScan).toHaveBeenCalledTimes(1);
    expect(db.deadLetterSourcingScan).toHaveBeenCalledWith(
      ids.job,
      "provider_rate_limited",
    );
    expect(db.completeSourcingRun).not.toHaveBeenCalled();
    expect(search.requests).toHaveLength(0);
  });
});

describe("execute-sourcing-scan-v1 on an Exa run", () => {
  const exaSpec = sourcingChecklistSpecV2Schema.parse({
    definitions: [],
    kind: "checklist",
    notes: { answers: [], assumptions: [] },
    queryPlan: {
      schemaVersion: 1,
      variants: [
        { numResults: 10, query: "staff synthetic engineers" },
        { numResults: 10, query: "principal synthetic engineers" },
      ],
    },
    ranking: [],
    requirements: [
      {
        allowance: { max: null, min: null },
        id: "tenure",
        label: "Held the role for a month",
        origin: "agent",
        rule: { kind: "role_tenure_months", max: null, min: 1 },
      },
    ],
    schemaVersion: 2,
  });

  const exaClaim = {
    claimToken: ids.claim,
    companyId: ids.company,
    cursorIn: "0",
    jobId: ids.job,
    outcome: "page" as const,
    pageId: ids.page1,
    pageOrdinal: 1,
    pageSize: 100,
    poolAsOfDate: "2026-10-15",
    remainingCostMicroUsd: 2_500_000,
    remainingCreditMilli: null,
    roleId: ids.role,
    runId: ids.run,
    specJson: exaSpec,
    variant: { index: 0, numResults: 10, query: "staff synthetic engineers" },
  };

  function exaStore(): SourcingExaRunScanStore {
    return {
      admitExaRequest: vi.fn().mockResolvedValue({
        nextEligibleAt: new Date(),
        outcome: "admitted",
      }),
      ensureGlobalProviderConnectionId: vi
        .fn()
        .mockResolvedValue("12121212-1212-4212-8212-121212121212"),
      persistExaSourcingRunChunk: vi.fn().mockResolvedValue({
        identityConflictCount: 0,
        outcome: "persisted",
        persistedCount: 1,
        runDuplicateCount: 0,
        suppressedBeforeStorageCount: 0,
      }),
      recordExaRateCooldown: vi.fn().mockResolvedValue(undefined),
      recordSourcingSystemTurn: vi
        .fn()
        .mockResolvedValue("99999999-9999-4999-8999-999999999999"),
      settleExaSourcingRunPage: vi.fn().mockResolvedValue({
        hiddenCount: 0,
        matchCount: 1,
        nearMissCount: 0,
        outcome: "persisted",
        scannedCount: 1,
      }),
    };
  }

  function exaWorkflow(
    store: SourcingExaRunScanStore,
    people: FakeExaPeopleSearch,
  ) {
    const fn = createExecuteSourcingScan(
      new Inngest({ id: "execute-sourcing-scan-exa-test", isDev: true }),
      db,
      new FakeSourcingRunSearch("accepted"),
      undefined,
      {
        companyLookup: new FakeExaCompanySearch(),
        search: people,
        store,
      },
    );
    return new InngestTestEngine({ function: fn });
  }

  it("issues one request for the variant, persists what survives normalization and settles in dollars", async () => {
    vi.mocked(db.claimSourcingScanPage)
      .mockResolvedValueOnce(exaClaim)
      .mockResolvedValueOnce({
        claimToken: ids.claim2,
        jobId: ids.job,
        outcome: "stop",
        runId: ids.run,
        specJson: exaSpec,
        stopReason: "pool_exhausted",
      });
    const store = exaStore();
    const people = new FakeExaPeopleSearch("ok");

    const result = await exaWorkflow(store, people).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "completed",
      stopReason: "pool_exhausted",
    });
    // The fake returns one usable person and one row with no entity.
    expect(people.requests).toHaveLength(1);
    expect(people.requests[0]!.request).toEqual({
      numResults: 10,
      query: "staff synthetic engineers",
    });
    const persisted = vi.mocked(store.persistExaSourcingRunChunk).mock
      .calls[0]![0];
    expect(persisted.rows).toHaveLength(1);
    expect(persisted.rows[0]!.checklistEvidence).toMatchObject({
      provider: "exa",
      schemaVersion: 7,
    });
    expect(store.settleExaSourcingRunPage).toHaveBeenCalledWith(
      expect.objectContaining({
        costMicroUsd: 7_000,
        cursorOut: "1",
        cursorState: "more_available",
        outcome: "persisted",
        returnedCount: 2,
      }),
    );
    // The Crust page door is never used to settle or search an Exa page.
    expect(db.settleSourcingScanPage).not.toHaveBeenCalled();
    // Inngest persists step outputs: counts only, never a name or a URL.
    const serialized = JSON.stringify(result.result);
    expect(serialized).not.toContain("Quillfeather");
    expect(serialized).not.toContain("linkedin");
    // The run is done, with no judgement stage after it.
    const turns = vi
      .mocked(store.recordSourcingSystemTurn)
      .mock.calls.map((call) => JSON.stringify(call[0].components));
    expect(turns.some((turn) => turn.includes('"code":"done"'))).toBe(true);
  });

  it("records the cooldown, fails the page and ends the function on a 429, with a single request", async () => {
    vi.mocked(db.claimSourcingScanPage).mockResolvedValue(exaClaim);
    const store = exaStore();
    const people = new FakeExaPeopleSearch("rate_limited");

    const result = await exaWorkflow(store, people).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "failed" });
    expect(people.requests).toHaveLength(1);
    expect(store.recordExaRateCooldown).toHaveBeenCalledWith({
      admissionId: ids.page1,
      retryAfterMs: 7_000,
    });
    expect(store.settleExaSourcingRunPage).toHaveBeenCalledWith(
      expect.objectContaining({
        failureCode: "provider_rate_limited",
        outcome: "failed",
      }),
    );
    expect(db.claimSourcingScanPage).toHaveBeenCalledTimes(1);
  });

  it("never reissues a request whose outcome is lost: the retry finds the page ambiguous", async () => {
    vi.mocked(db.claimSourcingScanPage).mockResolvedValue({
      outcome: "ambiguous",
    });
    const store = exaStore();
    const people = new FakeExaPeopleSearch("ok");

    const result = await exaWorkflow(store, people).execute({
      events: [event()],
    });

    expect(result.result).toEqual({ outcome: "failed" });
    expect(people.requests).toHaveLength(0);
    expect(store.admitExaRequest).not.toHaveBeenCalled();
  });

  it("fails an Exa page on a worker composed without Exa ports, without a request", async () => {
    vi.mocked(db.claimSourcingScanPage).mockResolvedValue(exaClaim);
    const people = new FakeExaPeopleSearch("ok");

    const result = await workflow(
      db,
      new FakeSourcingRunSearch("accepted"),
    ).execute({
      events: [event()],
    });

    expect(result.result).toEqual({ outcome: "failed" });
    expect(people.requests).toHaveLength(0);
    expect(db.settleSourcingScanPage).toHaveBeenCalledWith(
      expect.objectContaining({ failureCode: "configuration_unavailable" }),
    );
  });
});

describe("deadLetterSourcingScan", () => {
  it("passes the parsed record id through to the database door", async () => {
    const result = await deadLetterSourcingScan(db, event().data);
    expect(result).toEqual({ outcome: "dead_lettered" });
    expect(db.deadLetterSourcingScan).toHaveBeenCalledWith(ids.job);
  });

  it("reads an unparseable event as not_found without calling the database", async () => {
    const result = await deadLetterSourcingScan(db, { not: "an envelope" });
    expect(result).toEqual({ outcome: "not_found" });
    expect(db.deadLetterSourcingScan).not.toHaveBeenCalled();
  });
});

describe("settleSourcingScanFailure", () => {
  it("waits out each authoritative lease before terminalizing", async () => {
    const deadLetter = vi
      .fn()
      .mockResolvedValueOnce({
        outcome: "busy",
        retryAt: "2026-09-26T00:00:00.000Z",
      })
      .mockResolvedValueOnce({ outcome: "dead_lettered" });
    const sleepUntil = vi.fn().mockResolvedValue(undefined);

    const result = await settleSourcingScanFailure(deadLetter, sleepUntil);

    expect(result).toEqual({ outcome: "dead_lettered" });
    expect(sleepUntil).toHaveBeenCalledTimes(1);
    expect(deadLetter).toHaveBeenCalledTimes(2);
  });
});
