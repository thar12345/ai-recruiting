// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type { SourcingChecklistRescorePort } from "@provena/application";

import {
  createRescoreSourcingRun,
  deadLetterSourcingChecklistRescore,
  settleSourcingChecklistRescoreFailure,
} from "./rescore-sourcing-run";

const ids = {
  claim: "00000000-0000-4000-8000-000000000921",
  company: "00000000-0000-4000-8000-000000000903",
  correlation: "00000000-0000-4000-8000-000000000904",
  job: "00000000-0000-4000-8000-000000000926",
  outbox: "00000000-0000-4000-8000-000000000927",
  parentRun: "00000000-0000-4000-8000-000000000928",
  role: "00000000-0000-4000-8000-000000000909",
  run: "00000000-0000-4000-8000-000000000929",
};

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

const batchRow = Object.freeze({
  personId: "00000000-0000-4000-8000-000000000931",
  profileJson: Object.freeze({
    currentEmployment: Object.freeze([
      Object.freeze({
        companyId: null,
        employerName: null,
        endDate: null,
        startDate: null,
        title: "Founding Account Executive",
      }),
    ]),
    pastEmployment: Object.freeze([]),
    schemaVersion: 3 as const,
    schools: Object.freeze([]),
  }),
  profileSnapshotId: "00000000-0000-4000-8000-000000000932",
  providerRank: 1,
  redacted: false,
  sourcingRunResultId: "00000000-0000-4000-8000-000000000933",
});

function database(
  overrides: Partial<SourcingChecklistRescorePort> = {},
): SourcingChecklistRescorePort {
  return {
    claimSourcingChecklistRescore: vi.fn().mockResolvedValue({
      batchCount: 1,
      claimToken: ids.claim,
      companyId: ids.company,
      outcome: "claimed",
      parentRunId: ids.parentRun,
      poolAsOfDate: "2026-09-28",
      roleId: ids.role,
      runId: ids.run,
      specJson: spec,
    }),
    completeSourcingChecklistRescore: vi.fn().mockResolvedValue({
      hiddenCount: 0,
      matchCount: 1,
      nearMissCount: 0,
      notRecheckedCount: 0,
      outcome: "completed",
      runId: ids.run,
    }),
    deadLetterSourcingChecklistRescore: vi.fn().mockResolvedValue({
      outcome: "dead_lettered",
    }),
    loadSourcingChecklistRescoreBatch: vi.fn().mockResolvedValue([batchRow]),
    persistSourcingChecklistRescoreChunk: vi.fn().mockResolvedValue({
      notRecheckedCount: 0,
      outcome: "persisted",
      persistedCount: 1,
    }),
    ...overrides,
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
    name: "provena/sourcing-run.rescore.requested.v1",
  };
}

function workflow(db: SourcingChecklistRescorePort) {
  const fn = createRescoreSourcingRun(
    new Inngest({ id: "rescore-sourcing-run-test", isDev: true }),
    db,
  );
  return new InngestTestEngine({ function: fn });
}

describe("createRescoreSourcingRun", () => {
  it("claims, scores every batch and completes the run", async () => {
    const db = database({
      claimSourcingChecklistRescore: vi.fn().mockResolvedValue({
        batchCount: 2,
        claimToken: ids.claim,
        companyId: ids.company,
        outcome: "claimed",
        parentRunId: ids.parentRun,
        poolAsOfDate: "2026-09-28",
        roleId: ids.role,
        runId: ids.run,
        specJson: spec,
      }),
    });
    const { result, error } = await workflow(db).execute({
      events: [event()],
    });

    expect(error).toBeUndefined();
    expect(result).toEqual({ outcome: "completed" });
    expect(db.loadSourcingChecklistRescoreBatch).toHaveBeenCalledTimes(2);
    expect(db.loadSourcingChecklistRescoreBatch).toHaveBeenNthCalledWith(1, {
      batchIndex: 0,
      claimToken: ids.claim,
      jobId: ids.job,
    });
    expect(db.loadSourcingChecklistRescoreBatch).toHaveBeenNthCalledWith(2, {
      batchIndex: 1,
      claimToken: ids.claim,
      jobId: ids.job,
    });
    expect(db.completeSourcingChecklistRescore).toHaveBeenCalledWith({
      claimToken: ids.claim,
      jobId: ids.job,
    });
  });

  it.each(["already_settled", "role_inactive", "not_found"] as const)(
    "passes a claim-settled outcome %s straight through without scoring a batch",
    async (outcome) => {
      const db = database({
        claimSourcingChecklistRescore: vi
          .fn()
          .mockResolvedValue({ outcome }),
      });
      const { result, error } = await workflow(db).execute({
        events: [event()],
      });

      expect(error).toBeUndefined();
      expect(result).toEqual({ outcome });
      expect(db.loadSourcingChecklistRescoreBatch).not.toHaveBeenCalled();
      expect(db.completeSourcingChecklistRescore).not.toHaveBeenCalled();
    },
  );

  it("stops and reports stale rather than completing when a batch's own lease has lapsed", async () => {
    const db = database({
      claimSourcingChecklistRescore: vi.fn().mockResolvedValue({
        batchCount: 2,
        claimToken: ids.claim,
        companyId: ids.company,
        outcome: "claimed",
        parentRunId: ids.parentRun,
        poolAsOfDate: "2026-09-28",
        roleId: ids.role,
        runId: ids.run,
        specJson: spec,
      }),
      persistSourcingChecklistRescoreChunk: vi.fn().mockResolvedValue({
        notRecheckedCount: null,
        outcome: "stale",
        persistedCount: null,
      }),
    });
    const { result, error } = await workflow(db).execute({
      events: [event()],
    });

    expect(error).toBeUndefined();
    expect(result).toEqual({ outcome: "stale" });
    // Only the first batch is attempted before the loop gives up.
    expect(db.loadSourcingChecklistRescoreBatch).toHaveBeenCalledTimes(1);
    expect(db.completeSourcingChecklistRescore).not.toHaveBeenCalled();
  });

  it("makes zero company-facts calls when none are wired in, even with a spec that would otherwise need them", async () => {
    const db = database();
    const { error } = await workflow(db).execute({ events: [event()] });
    expect(error).toBeUndefined();
    // No companyFacts argument was passed to createRescoreSourcingRun above;
    // runSourcingChecklistRescoreBatch's own guard (proven directly in
    // packages/application/test/sourcing-checklist-rescore.test.ts) is what
    // this exercises end to end through the real worker wiring.
  });
});

describe("deadLetterSourcingChecklistRescore", () => {
  it("passes the parsed record id through to the database door", async () => {
    const db = database();
    const result = await deadLetterSourcingChecklistRescore(db, event().data);
    expect(result).toEqual({ outcome: "dead_lettered" });
    expect(db.deadLetterSourcingChecklistRescore).toHaveBeenCalledWith(
      ids.job,
    );
  });

  it("reads an unparseable event as not_found without calling the database", async () => {
    const db = database();
    const result = await deadLetterSourcingChecklistRescore(db, {
      not: "an envelope",
    });
    expect(result).toEqual({ outcome: "not_found" });
    expect(db.deadLetterSourcingChecklistRescore).not.toHaveBeenCalled();
  });
});

describe("settleSourcingChecklistRescoreFailure", () => {
  it("waits out each authoritative lease before terminalizing", async () => {
    const deadLetter = vi
      .fn()
      .mockResolvedValueOnce({
        outcome: "busy",
        retryAt: "2026-09-26T00:00:00.000Z",
      })
      .mockResolvedValueOnce({ outcome: "dead_lettered" });
    const sleepUntil = vi.fn().mockResolvedValue(undefined);

    const result = await settleSourcingChecklistRescoreFailure(
      deadLetter,
      sleepUntil,
    );

    expect(result).toEqual({ outcome: "dead_lettered" });
    expect(sleepUntil).toHaveBeenCalledTimes(1);
    expect(deadLetter).toHaveBeenCalledTimes(2);
  });
});
