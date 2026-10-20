// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { LinkedInImportRunPort } from "@provena/application";
import { FakeCrustPersonEnrich } from "@provena/testkit";

import {
  createImportLinkedInProfiles,
  deadLetterLinkedInImport,
  runLinkedInImportStep,
  settleLinkedInImportFailure,
} from "./import-linkedin-profiles";

const ids = {
  claim: "00000000-0000-4000-8000-000000000911",
  company: "00000000-0000-4000-8000-000000000903",
  correlation: "00000000-0000-4000-8000-000000000904",
  job: "00000000-0000-4000-8000-000000000906",
  outbox: "00000000-0000-4000-8000-000000000907",
  role: "00000000-0000-4000-8000-000000000909",
  row1: "00000000-0000-4000-8000-000000000921",
  row2: "00000000-0000-4000-8000-000000000922",
  run: "00000000-0000-4000-8000-000000000915",
} as const;

const urls = [
  "https://www.linkedin.com/in/jane-doe",
  "https://www.linkedin.com/in/john-roe",
] as const;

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

function rowClaim(ordinal: number) {
  return {
    claimToken: ids.claim,
    companyId: ids.company,
    importRowId: ordinal === 1 ? ids.row1 : ids.row2,
    jobId: ids.job,
    linkedinUrl: urls[ordinal - 1] ?? urls[0],
    outcome: "row" as const,
    poolAsOfDate: "2026-10-01",
    remainingCreditMilli: 250_000,
    roleId: ids.role,
    rowOrdinal: ordinal,
    runId: ids.run,
    specJson: spec,
  };
}

function database(rowCount = 2): LinkedInImportRunPort {
  return {
    claimLinkedInImportRow: vi.fn(async (_jobId: string, ordinal: number) =>
      ordinal <= rowCount
        ? rowClaim(ordinal)
        : {
            claimToken: ids.claim,
            jobId: ids.job,
            outcome: "stop" as const,
            runId: ids.run,
          },
    ),
    completeLinkedInImport: vi.fn().mockResolvedValue({
      netNewCount: rowCount,
      outcome: "completed",
      runId: ids.run,
    }),
    deadLetterLinkedInImport: vi
      .fn()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    persistSourcingRunChunk: vi.fn().mockResolvedValue({
      identityConflictCount: 0,
      outcome: "persisted",
      persistedCount: 1,
      runDuplicateCount: 0,
    }),
    settleLinkedInImportRow: vi.fn().mockResolvedValue({ outcome: "settled" }),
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
    name: "provena/linkedin-import.requested.v1",
  };
}

function workflow(db: LinkedInImportRunPort, enrich: FakeCrustPersonEnrich) {
  const fn = createImportLinkedInProfiles(
    new Inngest({ id: "import-linkedin-profiles-test", isDev: true }),
    db,
    enrich,
  );
  return new InngestTestEngine({ function: fn });
}

let db: LinkedInImportRunPort;

beforeEach(() => {
  db = database();
});

describe("import-linkedin-profiles-v1", () => {
  it("settles each row in its own step, then completes at the stop", async () => {
    const enrich = new FakeCrustPersonEnrich("matched");
    const result = await workflow(db, enrich).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "completed", runId: ids.run });
    expect(enrich.requests.map(({ request }) => request.profileUrl)).toEqual(
      urls,
    );
    expect(db.persistSourcingRunChunk).toHaveBeenCalledTimes(2);
    expect(db.settleLinkedInImportRow).toHaveBeenCalledTimes(2);
    expect(db.claimLinkedInImportRow).toHaveBeenLastCalledWith(ids.job, 3);
    expect(db.completeLinkedInImport).toHaveBeenCalledWith({
      claimToken: ids.claim,
      jobId: ids.job,
    });
  });

  it("carries only identifiers and the outcome out of the function", async () => {
    const enrich = new FakeCrustPersonEnrich("matched");
    const result = await workflow(db, enrich).execute({ events: [event()] });

    const serialized = JSON.stringify(result.result);
    expect(serialized).not.toContain("Jane");
    expect(serialized).not.toContain("linkedin.com");
  });

  it("settles a failed profile on its own row and still imports the next", async () => {
    const enrich = new FakeCrustPersonEnrich("matched");
    enrich.setScenarioFor(urls[0], "not_found");
    const result = await workflow(db, enrich).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "completed", runId: ids.run });
    expect(db.settleLinkedInImportRow).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        errorCode: "profile_not_found",
        outcome: "failed",
      }),
    );
    expect(db.settleLinkedInImportRow).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ errorCode: null, outcome: "imported" }),
    );
    expect(db.persistSourcingRunChunk).toHaveBeenCalledTimes(1);
  });

  it("makes no paid call for a person the claim door skipped", async () => {
    vi.mocked(db.claimLinkedInImportRow).mockImplementation(
      async (_jobId: string, ordinal: number) =>
        ordinal === 1
          ? { outcome: "duplicate" as const }
          : ordinal === 2
            ? { outcome: "suppressed" as const }
            : {
                claimToken: ids.claim,
                jobId: ids.job,
                outcome: "stop" as const,
                runId: ids.run,
              },
    );
    const enrich = new FakeCrustPersonEnrich("matched");
    const result = await workflow(db, enrich).execute({ events: [event()] });

    expect(result.result).toEqual({ outcome: "completed", runId: ids.run });
    expect(enrich.requests).toHaveLength(0);
    expect(db.persistSourcingRunChunk).not.toHaveBeenCalled();
    expect(db.settleLinkedInImportRow).not.toHaveBeenCalled();
  });

  it("ends without work on an import another delivery already settled", async () => {
    vi.mocked(db.claimLinkedInImportRow).mockResolvedValue({
      outcome: "already_settled",
    });
    const enrich = new FakeCrustPersonEnrich("matched");
    const result = await workflow(db, enrich).execute({ events: [event()] });

    expect(result.result).toEqual({ outcome: "already_settled" });
    expect(enrich.requests).toHaveLength(0);
  });

  it("ends when the Role went inactive at the stop", async () => {
    vi.mocked(db.completeLinkedInImport).mockResolvedValue({
      netNewCount: null,
      outcome: "role_inactive",
      runId: null,
    });
    const enrich = new FakeCrustPersonEnrich("matched");
    const result = await workflow(db, enrich).execute({ events: [event()] });

    expect(result.result).toEqual({ outcome: "role_inactive" });
  });

  // As in execute-sourcing-scan.test.ts, the wait-and-retry loop is covered by
  // the exported helpers; the horizon check below reaches no sleep.
  it("gives up the import once the gate's wait exceeds ten minutes", async () => {
    vi.mocked(db.claimLinkedInImportRow).mockResolvedValue({
      nextEligibleAt: new Date(Date.now() + 11 * 60 * 1000).toISOString(),
      outcome: "waiting",
    });
    const enrich = new FakeCrustPersonEnrich("matched");
    const result = await workflow(db, enrich).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "failed" });
    expect(db.deadLetterLinkedInImport).toHaveBeenCalledTimes(1);
    expect(db.deadLetterLinkedInImport).toHaveBeenCalledWith(
      ids.job,
      "provider_rate_limited",
    );
    expect(db.completeLinkedInImport).not.toHaveBeenCalled();
    expect(enrich.requests).toHaveLength(0);
  });
});

describe("an import is never left in flight with no retry pending", () => {
  it("retries the step when the lease is lost after the paid fetch", async () => {
    vi.mocked(db.persistSourcingRunChunk).mockResolvedValue({
      identityConflictCount: 0,
      outcome: "lease_expired",
      persistedCount: 0,
      runDuplicateCount: 0,
    });
    const enrich = new FakeCrustPersonEnrich("matched");

    const result = await workflow(db, enrich).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "linkedin_import_step_busy",
    });
    expect(result.result).toBeUndefined();
    expect(enrich.requests).toHaveLength(1);
    expect(db.settleLinkedInImportRow).not.toHaveBeenCalled();
    expect(db.completeLinkedInImport).not.toHaveBeenCalled();
  });

  it("retries the step when the settlement is refused after the profile was persisted", async () => {
    vi.mocked(db.settleLinkedInImportRow).mockResolvedValue({
      outcome: "stale",
    });
    const enrich = new FakeCrustPersonEnrich("matched");

    const result = await workflow(db, enrich).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "linkedin_import_step_busy",
    });
    expect(db.persistSourcingRunChunk).toHaveBeenCalledTimes(1);
  });

  it.each(["stale", "lease_expired", "rows_unsettled"] as const)(
    "retries the step when the completion answers %s",
    async (outcome) => {
      vi.mocked(db.claimLinkedInImportRow).mockImplementation(async () => ({
        claimToken: ids.claim,
        jobId: ids.job,
        outcome: "stop" as const,
        runId: ids.run,
      }));
      vi.mocked(db.completeLinkedInImport).mockResolvedValue({
        netNewCount: null,
        outcome,
        runId: null,
      });

      const result = await workflow(
        db,
        new FakeCrustPersonEnrich("matched"),
      ).execute({ events: [event()] });

      expect(result.error).toMatchObject({
        message: "linkedin_import_step_failed",
      });
    },
  );

  it("settles the same job once the failed attempt is retried", async () => {
    vi.mocked(db.persistSourcingRunChunk).mockResolvedValueOnce({
      identityConflictCount: 0,
      outcome: "stale",
      persistedCount: 0,
      runDuplicateCount: 0,
    });
    const engine = workflow(db, new FakeCrustPersonEnrich("matched"));

    const first = await engine.execute({ events: [event()] });
    expect(first.error).toBeDefined();

    // The retry claims the row again: the database settles it from whatever
    // reached it, and the import goes on to its stop.
    vi.mocked(db.claimLinkedInImportRow).mockImplementation(
      async (_jobId: string, ordinal: number) =>
        ordinal === 1
          ? { outcome: "row_settled" as const }
          : ordinal === 2
            ? { outcome: "ambiguous" as const }
            : {
                claimToken: ids.claim,
                jobId: ids.job,
                outcome: "stop" as const,
                runId: ids.run,
              },
    );
    const second = await engine.execute({ events: [event()] });

    expect(second.error).toBeUndefined();
    expect(second.result).toEqual({ outcome: "completed", runId: ids.run });
  });

  it("dead-letters the import under the retries-exhausted code once retries run out", async () => {
    const fn = createImportLinkedInProfiles(
      new Inngest({
        id: "import-linkedin-profiles-on-failure-test",
        isDev: true,
      }),
      db,
      new FakeCrustPersonEnrich("matched"),
    );
    type FailureHandler = (input: {
      event: { data: { event: { data: ReturnType<typeof event>["data"] } } };
      step: {
        run: <T>(name: string, callback: () => Promise<T>) => Promise<T>;
        sleepUntil: (name: string, date: Date) => Promise<void>;
      };
    }) => Promise<unknown>;
    const handler = fn.opts.onFailure as unknown as FailureHandler;

    const result = await handler({
      event: { data: { event: { data: event().data } } },
      step: { run: async (_name, callback) => callback(), sleepUntil: vi.fn() },
    });

    expect(result).toEqual({ outcome: "dead_lettered" });
    expect(db.deadLetterLinkedInImport).toHaveBeenCalledWith(ids.job);
  });

  it("waits out a live lease before dead-lettering an import whose step kept failing", async () => {
    vi.mocked(db.deadLetterLinkedInImport)
      .mockResolvedValueOnce({
        outcome: "busy",
        retryAt: "2026-10-19T12:00:00.000Z",
      })
      .mockResolvedValueOnce({ outcome: "dead_lettered" });
    const sleepUntil = vi.fn().mockResolvedValue(undefined);
    const fn = createImportLinkedInProfiles(
      new Inngest({
        id: "import-linkedin-profiles-on-failure-test",
        isDev: true,
      }),
      db,
      new FakeCrustPersonEnrich("matched"),
    );
    const handler = fn.opts.onFailure as unknown as (
      input: unknown,
    ) => Promise<unknown>;

    const result = await handler({
      event: { data: { event: { data: event().data } } },
      step: {
        run: async (_name: string, callback: () => Promise<unknown>) =>
          callback(),
        sleepUntil,
      },
    });

    expect(result).toEqual({ outcome: "dead_lettered" });
    expect(sleepUntil).toHaveBeenCalledTimes(1);
    expect(db.deadLetterLinkedInImport).toHaveBeenCalledTimes(2);
  });
});

describe("runLinkedInImportStep", () => {
  it.each(["busy", "failed"] as const)(
    "throws for %s so Inngest retries",
    async (outcome) => {
      await expect(
        runLinkedInImportStep(async () => ({ outcome })),
      ).rejects.toThrow(`linkedin_import_step_${outcome}`);
    },
  );

  it.each([
    { outcome: "continue" as const },
    { outcome: "completed" as const, runId: ids.run },
    { outcome: "already_settled" as const },
    { outcome: "not_found" as const },
    { outcome: "role_inactive" as const },
    { nextEligibleAt: "2026-10-19T12:00:00.000Z", outcome: "waiting" as const },
  ])("passes $outcome through", async (result) => {
    await expect(runLinkedInImportStep(async () => result)).resolves.toEqual(
      result,
    );
  });
});

describe("deadLetterLinkedInImport", () => {
  it("passes the parsed record id through to the database door", async () => {
    await expect(deadLetterLinkedInImport(db, event().data)).resolves.toEqual({
      outcome: "dead_lettered",
    });
    expect(db.deadLetterLinkedInImport).toHaveBeenCalledWith(ids.job);
  });

  it("reads an unparseable event as not_found without calling the database", async () => {
    await expect(
      deadLetterLinkedInImport(db, { not: "an envelope" }),
    ).resolves.toEqual({ outcome: "not_found" });
    expect(db.deadLetterLinkedInImport).not.toHaveBeenCalled();
  });

  it("refuses an envelope that carries a profile", async () => {
    await expect(
      deadLetterLinkedInImport(db, { ...event().data, profileUrl: urls[0] }),
    ).resolves.toEqual({ outcome: "not_found" });
  });
});

describe("settleLinkedInImportFailure", () => {
  it("waits out each authoritative lease before terminalizing", async () => {
    const deadLetter = vi
      .fn()
      .mockResolvedValueOnce({
        outcome: "busy",
        retryAt: "2026-10-19T12:00:00.000Z",
      })
      .mockResolvedValueOnce({ outcome: "dead_lettered" });
    const sleepUntil = vi.fn().mockResolvedValue(undefined);

    await expect(
      settleLinkedInImportFailure(deadLetter, sleepUntil),
    ).resolves.toEqual({ outcome: "dead_lettered" });
    expect(sleepUntil).toHaveBeenCalledWith(
      new Date("2026-10-19T12:00:01.000Z"),
      0,
    );
    expect(deadLetter).toHaveBeenCalledTimes(2);
  });

  it("terminalizes at once when no lease is live", async () => {
    const deadLetter = vi.fn().mockResolvedValue({ outcome: "replayed" });
    const sleepUntil = vi.fn();

    await expect(
      settleLinkedInImportFailure(deadLetter, sleepUntil),
    ).resolves.toEqual({ outcome: "replayed" });
    expect(sleepUntil).not.toHaveBeenCalled();
  });
});
