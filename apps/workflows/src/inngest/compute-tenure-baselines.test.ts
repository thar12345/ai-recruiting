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
  ClaimedTenureBaselineGroup,
  TenureBaselineWorkerPort,
  WriteTenureBaselinesPortResult,
} from "@provena/application";
import { assertNoPersonalData } from "@provena/testkit";

import {
  createComputeTenureBaselines,
  tenureBaselinesSchedule,
} from "./compute-tenure-baselines";

type Doors = Pick<
  TenureBaselineWorkerPort,
  "claimTenureBaselineGroups" | "writeTenureBaselines"
>;

const id = (n: number) =>
  `5e1f${String(n).padStart(8, "0")}-b3c4-4d5e-9f60-a7b8c9d0e1f2`;
const keyOf = (n: number) => `company:${id(n)}:engineering`;
const now = new Date("2026-11-29T02:29:00.000Z");
const fingerprint = "a".repeat(32);

const group = (n: number): ClaimedTenureBaselineGroup => ({
  fingerprint,
  functionKey: "engineering",
  histogram: [[12, 12]],
  key: keyOf(n),
  level: "company",
  marketCompanyId: id(n),
  reason: "missing",
  sizeBand: null,
});

/**
 * The database as the doors see it: a group is due until a write stores it, so a claim after a stop or a
 * retry names what is still due and nothing else.
 */
function database(
  due: Set<string>,
  options: {
    endless?: boolean;
    failOnClaim?: number;
    policyChanges?: number;
    skip?: (key: string) => boolean;
  } = {},
) {
  let claims = 0;
  let writes = 0;
  let next = 1_000_000;
  const claim = vi.fn<Doors["claimTenureBaselineGroups"]>(async (command) => {
    claims += 1;
    if (options.failOnClaim === claims) throw new Error("database unavailable");
    const base = {
      cutoffMonth: "2020-11-01",
      policyVersion: 3,
      settings: { maxAgeYears: 6, minCompanyStints: 10, minSizeBandStints: 30 },
    };
    if (options.endless === true) {
      const groups = Array.from({ length: command.limit }, () => {
        next += 1;
        return group(next);
      });
      return { ...base, groups, outcome: "claimed" };
    }
    const left = [...due]
      .filter((key) => !command.excludedKeys.includes(key))
      .sort();
    if (left.length === 0) return { ...base, groups: [], outcome: "empty" };
    return {
      ...base,
      groups: left
        .slice(0, command.limit)
        .map((key) => group(Number(key.slice(12, 20)))),
      outcome: "claimed",
    };
  });
  const write = vi.fn<Doors["writeTenureBaselines"]>(
    async (command): Promise<WriteTenureBaselinesPortResult> => {
      writes += 1;
      if (writes <= (options.policyChanges ?? 0)) {
        return { outcome: "policy_changed" };
      }
      const skipped = command.baselines
        .filter((element) => options.skip?.(element.key) === true)
        .map((element) => ({
          key: element.key,
          reason: "older_rule" as const,
        }));
      for (const element of command.baselines) {
        if (!skipped.some((item) => item.key === element.key)) {
          due.delete(element.key);
        }
      }
      return {
        deleted: 0,
        outcome: "written",
        skipped,
        written: command.baselines.length - skipped.length,
      };
    },
  );
  return {
    claim,
    doors: {
      claimTenureBaselineGroups: claim,
      writeTenureBaselines: write,
    } satisfies Doors,
    write,
  };
}

function engine(doors: Doors) {
  return new InngestTestEngine({
    function: createComputeTenureBaselines(
      new Inngest({ id: "compute-tenure-baselines-test", isDev: true }),
      doors,
      () => now,
    ),
  });
}

const cronEvent = { data: {}, name: "inngest/scheduled.timer" };

const groups = (count: number) =>
  new Set(Array.from({ length: count }, (_, index) => keyOf(index + 1)));

beforeEach(() => {
  logged.length = 0;
});

describe("compute tenure baselines", () => {
  it("declares one run at a time, five retries, no failure handler and a weekly cron", () => {
    const fn = createComputeTenureBaselines(
      new Inngest({ id: "compute-tenure-baselines-test", isDev: true }),
      database(new Set()).doors,
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          onFailure?: unknown;
          retries: number;
          triggers: { cron?: string; event?: string }[];
        };
      }
    ).opts;
    expect(options.id).toBe("compute-tenure-baselines-v1");
    expect(options.retries).toBe(5);
    expect(options.concurrency).toEqual([{ limit: 1 }]);
    expect(options.onFailure).toBeUndefined();
    expect(options.triggers).toEqual([{ cron: "CRON_TZ=UTC 29 2 * * 1" }]);
    expect(tenureBaselinesSchedule).toBe("CRON_TZ=UTC 29 2 * * 1");
  });

  it("works everything due in rounds of 500 and ends when nothing is due", async () => {
    const due = groups(1200);
    const fake = database(due);
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      counts: { claimed: 1200, usable: 1200, written: 1200 },
      outcome: "done",
      rounds: 4,
      stopReason: "nothing_left",
    });
    expect(due.size).toBe(0);
    expect(fake.claim.mock.calls.map(([command]) => command.limit)).toEqual([
      500, 500, 500, 500,
    ]);
    expect(fake.claim.mock.calls[0]![0]).toMatchObject({
      excludedKeys: [],
      figuresAsOf: "2026-11-01",
      ruleVersion: 1,
    });
    expect(fake.write).toHaveBeenCalledTimes(3);
    expect(fake.write.mock.calls[0]![0]).toMatchObject({
      policyVersion: 3,
      ruleVersion: 1,
    });
  });

  it("is safe to stop and resume: a run that fails midway leaves the rest due, and the next run claims only those", async () => {
    const due = groups(1200);
    const first = database(due, { failOnClaim: 2 });
    const stopped = await engine(first.doors).execute({ events: [cronEvent] });
    expect(stopped.error).toBeDefined();
    expect(due.size).toBe(700);

    const second = database(due);
    const resumed = await engine(second.doors).execute({
      events: [cronEvent],
    });
    expect(resumed.error).toBeUndefined();
    expect(resumed.result).toMatchObject({
      counts: { claimed: 700, written: 700 },
      outcome: "done",
    });
    expect(due.size).toBe(0);
    // Nothing was written twice.
    const keys = [
      ...first.write.mock.calls,
      ...second.write.mock.calls,
    ].flatMap(([command]) => command.baselines.map((element) => element.key));
    expect(keys).toHaveLength(1200);
    expect(new Set(keys).size).toBe(1200);
  });

  it("claims again, without setting anything aside, when the policy changed under a write", async () => {
    const due = groups(3);
    const fake = database(due, { policyChanges: 1 });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      counts: { claimed: 6, policyChanged: 1, written: 3 },
      outcome: "done",
      rounds: 3,
    });
    expect(
      fake.claim.mock.calls.map(([command]) => command.excludedKeys),
    ).toEqual([[], [], []]);
    expect(due.size).toBe(0);
  });

  it("carries the groups the database skipped into the next claim, so a skip does not keep the run going", async () => {
    const due = groups(5);
    const fake = database(due, { skip: (key) => key === keyOf(1) });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      counts: { claimed: 5, skippedOlderRule: 1, written: 4 },
      outcome: "done",
      rounds: 2,
    });
    expect(fake.claim.mock.calls[1]![0].excludedKeys).toEqual([keyOf(1)]);
  });

  it("ends a run that finds work for twenty rounds with round_limit", async () => {
    const fake = database(new Set(), { endless: true });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      counts: { claimed: 10_000, written: 10_000 },
      outcome: "stopped",
      rounds: 20,
      stopReason: "round_limit",
    });
    expect(fake.claim).toHaveBeenCalledTimes(20);
  });

  it("stops when the groups left out of the claim would exceed what a claim accepts", async () => {
    const fake = database(new Set(), {
      endless: true,
      skip: () => true,
    });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "stopped",
      rounds: 11,
      stopReason: "exclusion_limit",
    });
    expect(fake.claim).toHaveBeenCalledTimes(11);
    expect(
      fake.claim.mock.calls.at(-1)![0].excludedKeys.length,
    ).toBeLessThanOrEqual(5000);
  });

  it("answers and logs counts only", async () => {
    const fake = database(groups(120), { skip: (key) => key === keyOf(7) });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    assertNoPersonalData("compute result", result.result);
    assertNoPersonalData("compute logs", logged);
    assertNoPersonalData("compute step outputs", Object.values(result.state));
    expect(
      logged.every((entry) => entry.message === "tenure_baselines_step"),
    ).toBe(true);
    expect(Object.keys(logged[0]!.fields).sort()).toEqual([
      "claimed",
      "deleted",
      "insufficient",
      "invalid_request",
      "outcome",
      "policy_changed",
      "round",
      "skipped_company_missing",
      "skipped_older_rule",
      "usable",
      "written",
    ]);
  });
});
