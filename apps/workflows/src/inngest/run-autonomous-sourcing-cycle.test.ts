// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const logged = vi.hoisted(
  () => [] as { fields: Record<string, unknown>; message: string }[],
);
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn((fields: Record<string, unknown>, message: string) => {
      logged.push({ fields, message });
    }),
    warn: vi.fn(),
  },
}));

import type {
  AutonomousSourcingCycleWorkerPort,
  ClaimAutonomousSourcingCyclePortResult,
  SourcingChatExaAdmission,
  SourcingChatExaAdmissionResult,
  SourcingCompanyLookupCompany,
} from "@provena/application";
import { assertNoPersonalData, FakeExaCompanySearch } from "@provena/testkit";

import {
  createRunAutonomousSourcingCycle,
  settleAutonomousSourcingCycleFailure,
} from "./run-autonomous-sourcing-cycle";

const ids = {
  claim: "00000000-0000-4000-8000-000000000801",
  company: "00000000-0000-4000-8000-000000000802",
  correlation: "00000000-0000-4000-8000-000000000803",
  cycle: "00000000-0000-4000-8000-000000000804",
  outbox: "00000000-0000-4000-8000-000000000805",
  role: "00000000-0000-4000-8000-000000000806",
  targetOne: "00000000-0000-4000-8000-000000000811",
  targetTwo: "00000000-0000-4000-8000-000000000812",
} as const;

const secretCompany = "Quillfeather Analytics";

type Store = AutonomousSourcingCycleWorkerPort & SourcingChatExaAdmission;

const claimed = (
  names: readonly string[] = [secretCompany, "Northwind Synthetic"],
): ClaimAutonomousSourcingCyclePortResult => ({
  claimToken: ids.claim,
  companyId: ids.company,
  cycleId: ids.cycle,
  leaseExpiresAt: "2026-11-19T12:11:00.000Z",
  outcome: "claimed",
  pendingLookups: names.map((queryText, index) => ({
    queryText,
    targetCompanyId: index === 0 ? ids.targetOne : ids.targetTwo,
  })),
  roleId: ids.role,
});

function database(overrides: Partial<Store> = {}): Store {
  return {
    admitExaCompanyLookup: vi
      .fn<Store["admitExaCompanyLookup"]>()
      .mockResolvedValue({ admissionId: ids.outbox, outcome: "admitted" }),
    beginAutonomousSourcingTargetLookup: vi
      .fn<Store["beginAutonomousSourcingTargetLookup"]>()
      .mockResolvedValue({ lookupId: ids.outbox, outcome: "admitted" }),
    claimAutonomousSourcingCycle: vi
      .fn<Store["claimAutonomousSourcingCycle"]>()
      .mockResolvedValue(claimed()),
    deadLetterAutonomousSourcingCycle: vi
      .fn<Store["deadLetterAutonomousSourcingCycle"]>()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    failAutonomousSourcingCycle: vi
      .fn<Store["failAutonomousSourcingCycle"]>()
      .mockResolvedValue({ outcome: "failed" }),
    finalizeAutonomousSourcingCycle: vi
      .fn<Store["finalizeAutonomousSourcingCycle"]>()
      .mockResolvedValue({
        outcome: "completed",
        pendingCount: 0,
        resolvedCount: 1,
        targetsCount: 2,
        unresolvedCount: 1,
      }),
    recordAutonomousSourcingTargetLookup: vi
      .fn<Store["recordAutonomousSourcingTargetLookup"]>()
      .mockResolvedValue({ outcome: "recorded" }),
    recordExaCompanyLookupCooldown: vi
      .fn<Store["recordExaCompanyLookupCooldown"]>()
      .mockResolvedValue(undefined),
    releaseAutonomousSourcingCycle: vi
      .fn<Store["releaseAutonomousSourcingCycle"]>()
      .mockResolvedValue({ outcome: "released" }),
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
      recordId: ids.cycle,
      roleId: ids.role,
      schemaVersion: 1,
    },
    name: "provena/autonomous-sourcing-cycle.requested.v1",
  };
}

const company = (
  name: string,
  providerCompanyId: string,
): SourcingCompanyLookupCompany => ({
  description: null,
  foundedYear: null,
  fundingTotalUsd: null,
  headcount: null,
  headquarters: null,
  latestRound: null,
  name,
  providerCompanyId,
  website: null,
});

function workflow(db: Store, lookup: FakeExaCompanySearch) {
  const fn = createRunAutonomousSourcingCycle(
    new Inngest({ id: "run-autonomous-sourcing-cycle-test", isDev: true }),
    db,
    lookup,
  );
  return new InngestTestEngine({ function: fn });
}

const fakeLookup = () =>
  new FakeExaCompanySearch({
    kind: "ok",
    rows: [
      company(secretCompany, "exa-quill"),
      company("Northwind Synthetic", "exa-northwind"),
    ],
  });

let db: Store;

beforeEach(() => {
  db = database();
  logged.length = 0;
});

describe("run autonomous sourcing cycle workflow", () => {
  it("declares one cycle per Role, three crash retries and the cycle event", () => {
    const fn = createRunAutonomousSourcingCycle(
      new Inngest({ id: "run-autonomous-sourcing-cycle-test", isDev: true }),
      db,
      fakeLookup(),
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          retries: number;
          triggers: { event: string }[];
        };
      }
    ).opts;

    expect(options.id).toBe("run-autonomous-sourcing-cycle-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([
      { limit: 2 },
      { key: "event.data.roleId", limit: 1 },
    ]);
    expect(options.triggers.map((trigger) => trigger.event)).toEqual([
      "provena/autonomous-sourcing-cycle.requested.v1",
    ]);
  });

  it("looks each company up once, releases, then claims again to finalize", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle)
      .mockResolvedValueOnce(claimed())
      .mockResolvedValueOnce(claimed([]));
    const lookup = fakeLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(lookup.requests.map(({ request }) => request.query)).toEqual([
      secretCompany,
      "Northwind Synthetic",
    ]);
    expect(db.recordAutonomousSourcingTargetLookup).toHaveBeenCalledTimes(2);
    expect(db.releaseAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
    });
    expect(db.claimAutonomousSourcingCycle).toHaveBeenCalledTimes(2);
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
      stopReason: null,
    });
    expect(result.result).toEqual({
      cycleId: ids.cycle,
      outcome: "completed",
      pendingCount: 0,
      resolvedCount: 1,
      stopReason: null,
      targetsCount: 2,
      unresolvedCount: 1,
    });
  });

  it("carries no company text or claim token in its output", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle)
      .mockResolvedValueOnce(claimed())
      .mockResolvedValueOnce(claimed([]));
    const result = await workflow(db, fakeLookup()).execute({
      events: [event()],
    });

    const durable = await Promise.all(Object.values(result.state));
    expect(durable.length).toBeGreaterThan(0);
    const serialized = JSON.stringify({ result: result.result, durable });
    expect(serialized).not.toContain(secretCompany);
    expect(serialized).not.toContain("Northwind");
    expect(serialized).not.toContain(ids.claim);
    assertNoPersonalData("autonomous sourcing cycle result", result.result);
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain(secretCompany);
    expect(JSON.stringify(logged)).not.toContain(ids.claim);
    assertNoPersonalData("autonomous sourcing cycle log records", logged);
  });

  it("keeps rounds going while a step yields, then finalizes with the stop reason of a spent budget", async () => {
    const waiting: SourcingChatExaAdmissionResult = {
      outcome: "waiting",
      retryAfterMs: 1,
    };
    vi.mocked(db.admitExaCompanyLookup).mockResolvedValue(waiting);
    const lookup = fakeLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(lookup.requests).toHaveLength(0);
    // Four rounds claim and release, and the finalize step claims once more.
    expect(db.claimAutonomousSourcingCycle).toHaveBeenCalledTimes(5);
    expect(db.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(4);
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
      stopReason: "lookup_budget_exhausted",
    });
  });

  it("finishes after a yield when the next round does the rest", async () => {
    const waiting: SourcingChatExaAdmissionResult = {
      outcome: "waiting",
      retryAfterMs: 1,
    };
    const admitted: SourcingChatExaAdmissionResult = {
      admissionId: ids.outbox,
      outcome: "admitted",
    };
    vi.mocked(db.admitExaCompanyLookup)
      .mockResolvedValueOnce(waiting)
      .mockResolvedValueOnce(waiting)
      .mockResolvedValueOnce(waiting)
      .mockResolvedValueOnce(waiting)
      .mockResolvedValueOnce(waiting)
      .mockResolvedValue(admitted);
    const lookup = fakeLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(lookup.requests).toHaveLength(2);
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
      stopReason: null,
    });
  });

  it("finalizes a cycle a cap stopped with that reason and leaves the rest waiting", async () => {
    vi.mocked(db.beginAutonomousSourcingTargetLookup).mockResolvedValue({
      outcome: "monthly_cap_reached",
    });
    const lookup = fakeLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(lookup.requests).toHaveLength(0);
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
      stopReason: "monthly_cap_reached",
    });
  });

  it("retries a busy claim after the lease without reaching the provider", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle).mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-11-19T12:11:00.000Z",
    });
    const lookup = fakeLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "autonomous_sourcing_cycle_claim_busy",
      name: "RetryAfterError",
    });
    expect(lookup.requests).toHaveLength(0);
    expect(db.beginAutonomousSourcingTargetLookup).not.toHaveBeenCalled();
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it("retries a busy finalize claim after the lease", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle)
      .mockResolvedValueOnce(claimed([]))
      .mockResolvedValueOnce({
        outcome: "busy",
        retryAt: "2026-11-19T12:11:00.000Z",
      });

    const result = await workflow(db, fakeLookup()).execute({
      events: [event()],
    });

    expect(result.error).toMatchObject({
      message: "autonomous_sourcing_cycle_claim_busy",
      name: "RetryAfterError",
    });
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it.each(["stale", "not_found"] as const)(
    "returns a %s claim without reaching the provider or finalizing",
    async (outcome) => {
      vi.mocked(db.claimAutonomousSourcingCycle).mockResolvedValue({ outcome });
      const lookup = fakeLookup();

      const result = await workflow(db, lookup).execute({ events: [event()] });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        cycleId: ids.cycle,
        outcome,
        stopReason: null,
      });
      expect(lookup.requests).toHaveLength(0);
      expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    },
  );

  it("ends without finalizing when the provider refuses the engine itself", async () => {
    const lookup = new FakeExaCompanySearch({
      errorCode: "provider_credits_exhausted",
      kind: "failure",
      retryable: false,
    });

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      cycleId: ids.cycle,
      outcome: "cycle_failed",
      stopReason: null,
    });
    expect(lookup.requests).toHaveLength(1);
    expect(db.failAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
      errorCode: "provider_credits_exhausted",
    });
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it("stops with the provider's rate limit and finalizes with it", async () => {
    const lookup = new FakeExaCompanySearch("rate_limited");

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(lookup.requests).toHaveLength(1);
    expect(db.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
      admissionId: ids.outbox,
      retryAfterMs: 7_000,
    });
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledWith(
      expect.objectContaining({ stopReason: "provider_rate_limited" }),
    );
  });

  it("finalizes with provider_unavailable when no provider is configured", async () => {
    const lookup = new FakeExaCompanySearch("unavailable");

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledWith(
      expect.objectContaining({ stopReason: "provider_unavailable" }),
    );
  });

  it("lets a throwing record port fail the attempt for an Inngest retry, finalizing nothing", async () => {
    vi.mocked(db.recordAutonomousSourcingTargetLookup).mockRejectedValue(
      new Error("Autonomous sourcing database unavailable."),
    );
    const lookup = fakeLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "Autonomous sourcing database unavailable.",
    });
    expect(lookup.requests).toHaveLength(1);
    expect(db.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    expect(db.deadLetterAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it("returns a replayed finalize without failing", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle)
      .mockResolvedValueOnce(claimed([]))
      .mockResolvedValueOnce(claimed([]));
    vi.mocked(db.finalizeAutonomousSourcingCycle).mockResolvedValue({
      outcome: "replayed",
      pendingCount: 0,
      resolvedCount: 1,
      targetsCount: 1,
      unresolvedCount: 0,
    });

    const result = await workflow(db, fakeLookup()).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "replayed" });
  });

  it("dead-letters nothing for a Member-visible cycle until the retry budget is spent", async () => {
    // The failure handler is reached only through its named helper.
    const deadLetter = vi.fn().mockResolvedValue({ outcome: "dead_lettered" });
    const sleepUntil = vi.fn();
    await expect(
      settleAutonomousSourcingCycleFailure(deadLetter, sleepUntil),
    ).resolves.toStrictEqual({ outcome: "dead_lettered" });
    expect(sleepUntil).not.toHaveBeenCalled();
  });

  it("polls past each live lease before dead-lettering", async () => {
    const deadLetter = vi
      .fn()
      .mockResolvedValueOnce({
        outcome: "busy",
        retryAt: "2026-11-19T12:11:00.000Z",
      })
      .mockResolvedValueOnce({
        outcome: "busy",
        retryAt: "2026-11-19T12:22:00.000Z",
      })
      .mockResolvedValueOnce({ outcome: "dead_lettered" });
    const sleepUntil = vi.fn().mockResolvedValue(undefined);

    await expect(
      settleAutonomousSourcingCycleFailure(deadLetter, sleepUntil),
    ).resolves.toStrictEqual({ outcome: "dead_lettered" });
    expect(sleepUntil.mock.calls).toEqual([
      [new Date("2026-11-19T12:11:01.000Z"), 0],
      [new Date("2026-11-19T12:22:01.000Z"), 1],
    ]);
  });

  it("settles a replayed or missing cycle without waiting", async () => {
    for (const outcome of ["replayed", "not_found"] as const) {
      const sleepUntil = vi.fn();
      await expect(
        settleAutonomousSourcingCycleFailure(
          vi.fn().mockResolvedValue({ outcome }),
          sleepUntil,
        ),
      ).resolves.toStrictEqual({ outcome });
      expect(sleepUntil).not.toHaveBeenCalled();
    }
  });
});
