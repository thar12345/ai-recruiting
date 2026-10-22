// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SourcingRunPort } from "@provena/application";
import { FakeSourcingRunSearch } from "@provena/testkit";

import {
  createExecuteSourcingRun,
  deadLetterSourcingRun,
  settleSourcingRunFailure,
} from "./execute-sourcing-run";

const ids = {
  claim: "00000000-0000-4000-8000-000000000811",
  company: "00000000-0000-4000-8000-000000000803",
  correlation: "00000000-0000-4000-8000-000000000804",
  job: "00000000-0000-4000-8000-000000000806",
  outbox: "00000000-0000-4000-8000-000000000807",
  role: "00000000-0000-4000-8000-000000000809",
  run: "00000000-0000-4000-8000-000000000812",
} as const;

function database(): SourcingRunPort {
  return {
    claimSourcingRun: vi.fn().mockResolvedValue({
      claim: {
        claimToken: ids.claim,
        companyId: ids.company,
        jobId: ids.job,
        requestedBatchSize: 300,
        roleId: ids.role,
        runId: ids.run,
        specJson: {
          filters: [
            {
              companyIds: null,
              field: "current_title",
              max: null,
              min: null,
              mode: "include",
              radiusKm: null,
              values: ["Founding Account Executive"],
            },
          ],
          ranking: [],
          sort: "stable",
        },
      },
      outcome: "claimed",
    }),
    completeSourcingRun: vi.fn().mockResolvedValue({
      netNewCount: 2,
      outcome: "completed",
      runId: ids.run,
    }),
    deadLetterSourcingRun: vi
      .fn()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    failSourcingRun: vi.fn().mockResolvedValue({ outcome: "failed" }),
    loadSourcingRunResultsPage: vi.fn(),
    persistSourcingRunChunk: vi.fn().mockResolvedValue({
      identityConflictCount: 0,
      outcome: "persisted",
      persistedCount: 2,
      runDuplicateCount: 0,
    }),
    requestSourcingRun: vi.fn(),
    requestSourcingRunRescore: vi.fn(),
    stopSourcingRun: vi.fn(),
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
    name: "provena/sourcing-run.requested.v1",
  };
}

function workflow(db: SourcingRunPort, search: FakeSourcingRunSearch) {
  const fn = createExecuteSourcingRun(
    new Inngest({ id: "execute-sourcing-run-test", isDev: true }),
    db,
    search,
  );
  return new InngestTestEngine({ function: fn });
}

let db: SourcingRunPort;

beforeEach(() => {
  db = database();
});

describe("execute-sourcing-run-v1", () => {
  it("calls the search adapter exactly once and completes on an accepted response", async () => {
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      netNewCount: 2,
      outcome: "completed",
      runId: ids.run,
    });
    expect(search.requests).toHaveLength(1);
    expect(db.failSourcingRun).not.toHaveBeenCalled();

    // Inngest persists step outputs; the attempt's result names identifiers
    // and counts, never a filter value or a profile.
    const serialized = JSON.stringify(result.result);
    expect(serialized).not.toContain("Founding Account Executive");
  });

  it("fails terminally with a named code when the search adapter refuses", async () => {
    const search = new FakeSourcingRunSearch({
      errorCode: "provider_credits_exhausted",
      kind: "failure",
    });
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      failureCode: "provider_credits_exhausted",
      outcome: "failed",
    });
    expect(db.failSourcingRun).toHaveBeenCalledWith({
      claimToken: ids.claim,
      creditsUsedMilli: expect.any(Number),
      errorCode: "provider_credits_exhausted",
      jobId: ids.job,
    });
    expect(db.completeSourcingRun).not.toHaveBeenCalled();
  });

  it("maps an ambiguous outcome to sourcing_search_outcome_unknown", async () => {
    const search = new FakeSourcingRunSearch("ambiguous");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.result).toMatchObject({
      failureCode: "sourcing_search_outcome_unknown",
      outcome: "failed",
    });
  });

  it("throws after an incomplete chunk write so onFailure dead-letters it", async () => {
    vi.mocked(db.persistSourcingRunChunk).mockResolvedValue({
      identityConflictCount: 0,
      outcome: "lease_expired",
      persistedCount: 0,
      runDuplicateCount: 0,
    });
    const search = new FakeSourcingRunSearch("accepted");
    const engine = workflow(db, search);
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeDefined();
    expect(db.completeSourcingRun).not.toHaveBeenCalled();
  });

  it.each([
    ["already_settled"],
    ["not_found"],
    ["busy"],
    ["abandoned"],
    ["rate_limited"],
    ["role_inactive"],
  ] as const)(
    "returns %s without calling the search adapter",
    async (outcome) => {
      vi.mocked(db.claimSourcingRun).mockResolvedValue({ outcome });
      const search = new FakeSourcingRunSearch("accepted");
      const engine = workflow(db, search);
      const result = await engine.execute({ events: [event()] });

      expect(result.result).toMatchObject({ outcome });
      expect(search.requests).toHaveLength(0);
      expect(db.completeSourcingRun).not.toHaveBeenCalled();
    },
  );

  it("dead-letters the run when the retry budget is spent", async () => {
    const result = await deadLetterSourcingRun(db, event().data);

    expect(result).toStrictEqual({ outcome: "dead_lettered" });
    expect(db.deadLetterSourcingRun).toHaveBeenCalledWith(ids.job);
  });

  it("dead-letters nothing when the original envelope no longer parses", async () => {
    const result = await deadLetterSourcingRun(db, { recordId: "not-a-uuid" });

    expect(result).toStrictEqual({ outcome: "not_found" });
    expect(db.deadLetterSourcingRun).not.toHaveBeenCalled();
  });

  it("waits out a busy final claim before terminalizing retries exhausted", async () => {
    const retryAt = "2026-09-18T00:03:00.000Z";
    const deadLetter = vi
      .fn()
      .mockResolvedValueOnce({ outcome: "busy", retryAt })
      .mockResolvedValueOnce({ outcome: "dead_lettered" });
    const sleepUntil = vi.fn().mockResolvedValue(undefined);

    await expect(
      settleSourcingRunFailure(deadLetter, sleepUntil),
    ).resolves.toStrictEqual({ outcome: "dead_lettered" });
    expect(deadLetter).toHaveBeenCalledTimes(2);
    expect(sleepUntil).toHaveBeenCalledExactlyOnceWith(
      new Date("2026-09-18T00:03:01.000Z"),
      0,
    );
  });
});
