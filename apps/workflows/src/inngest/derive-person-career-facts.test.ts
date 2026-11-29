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
  ClaimedCareerFactsPerson,
  PersonCareerFactsWorkerPort,
} from "@provena/application";
import type { CareerFactsWriteOutcome } from "@provena/domain";
import { assertNoPersonalData } from "@provena/testkit";

import {
  createDerivePersonCareerFacts,
  personCareerFactsSchedule,
} from "./derive-person-career-facts";

type Doors = Pick<
  PersonCareerFactsWorkerPort,
  | "claimPeopleForCareerFacts"
  | "deletePersonCareerFacts"
  | "writePersonCareerFacts"
>;

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-11-29T10:07:00.000Z");

const person = (n: number): ClaimedCareerFactsPerson => ({
  action: "build",
  history: {
    jobs: [
      {
        employerDomain: null,
        employerName: "Canary Employer",
        endDate: null,
        providerCompanyId: "1001",
        source: "current",
        sourceIndex: 0,
        startDate: { precision: "month", value: "2023-01" },
        title: "Engineer",
      },
    ],
    provider: "crust",
    schemaVersion: 4,
    truncated: false,
  },
  personId: id(n),
  profileSnapshotId: id(100_000 + n),
  reason: "missing",
});

/**
 * The database as the doors see it: a person is due until a write lands, so a claim after a stop or a retry
 * names what is still due and nothing else.
 */
function database(
  due: Set<string>,
  options: {
    endless?: boolean;
    failOnClaim?: number;
    written?: (personId: string) => CareerFactsWriteOutcome;
  } = {},
) {
  let claims = 0;
  let next = 1_000_000;
  const claim = vi.fn<Doors["claimPeopleForCareerFacts"]>(async (command) => {
    claims += 1;
    if (options.failOnClaim === claims) throw new Error("database unavailable");
    if (options.endless === true) {
      const people = Array.from({ length: command.limit }, () => {
        next += 1;
        return person(next);
      });
      return { outcome: "claimed", people };
    }
    const left = [...due]
      .filter((personId) => !command.excludedPersonIds.includes(personId))
      .sort();
    if (left.length === 0) return { outcome: "empty", people: [] };
    return {
      outcome: "claimed",
      people: left
        .slice(0, command.limit)
        .map((personId) => person(Number(personId.slice(-12)))),
    };
  });
  const write = vi.fn<Doors["writePersonCareerFacts"]>(async (command) => {
    const outcome = options.written?.(command.personId) ?? "written";
    if (outcome === "written") due.delete(command.personId);
    return { linkedCount: 0, outcome, stintCount: command.facts.stints.length };
  });
  const remove = vi.fn<Doors["deletePersonCareerFacts"]>(async () => ({
    outcome: "deleted",
  }));
  return {
    claim,
    doors: {
      claimPeopleForCareerFacts: claim,
      deletePersonCareerFacts: remove,
      writePersonCareerFacts: write,
    } satisfies Doors,
    write,
  };
}

function engine(doors: Doors) {
  return new InngestTestEngine({
    function: createDerivePersonCareerFacts(
      new Inngest({ id: "derive-person-career-facts-test", isDev: true }),
      doors,
      () => now,
    ),
  });
}

const cronEvent = { data: {}, name: "inngest/scheduled.timer" };

const people = (count: number) =>
  new Set(Array.from({ length: count }, (_, index) => id(index + 1)));

beforeEach(() => {
  logged.length = 0;
});

describe("derive person career facts", () => {
  it("declares one run at a time, five retries, no failure handler and a cron every quarter hour", () => {
    const fn = createDerivePersonCareerFacts(
      new Inngest({ id: "derive-person-career-facts-test", isDev: true }),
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
    expect(options.id).toBe("derive-person-career-facts-v1");
    expect(options.retries).toBe(5);
    expect(options.concurrency).toEqual([{ limit: 1 }]);
    expect(options.onFailure).toBeUndefined();
    expect(options.triggers).toEqual([
      { cron: "CRON_TZ=UTC 7,22,37,52 * * * *" },
    ]);
    expect(personCareerFactsSchedule).toBe("CRON_TZ=UTC 7,22,37,52 * * * *");
  });

  it("works a whole backlog in rounds of a hundred and ends when nothing is due", async () => {
    const due = people(250);
    const fake = database(due);
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      counts: { claimed: 250, written: 250 },
      outcome: "done",
      rounds: 4,
      stopReason: "nothing_left",
    });
    expect(due.size).toBe(0);
    expect(fake.claim.mock.calls.map(([command]) => command.limit)).toEqual([
      100, 100, 100, 100,
    ]);
    expect(fake.claim.mock.calls[0]![0]).toMatchObject({
      excludedPersonIds: [],
      figuresAsOf: "2026-11-01",
      ruleVersion: 1,
    });
    expect(fake.write).toHaveBeenCalledTimes(250);
  });

  it("is safe to stop and resume: a run that fails midway leaves the rest due, and the next run finishes them", async () => {
    const due = people(250);
    const first = database(due, { failOnClaim: 2 });
    const stopped = await engine(first.doors).execute({ events: [cronEvent] });
    expect(stopped.error).toBeDefined();
    expect(due.size).toBe(150);

    const second = database(due);
    const resumed = await engine(second.doors).execute({
      events: [cronEvent],
    });
    expect(resumed.error).toBeUndefined();
    expect(resumed.result).toMatchObject({
      counts: { claimed: 150, written: 150 },
      outcome: "done",
    });
    expect(due.size).toBe(0);
    // Nobody was written twice.
    const writtenIds = [
      ...first.write.mock.calls,
      ...second.write.mock.calls,
    ].map(([command]) => command.personId);
    expect(new Set(writtenIds).size).toBe(250);
    expect(writtenIds).toHaveLength(250);
  });

  it("carries the people it could not settle into the next claim, so a refusal does not keep the run going", async () => {
    const due = people(150);
    const fake = database(due, {
      written: (personId) =>
        personId === id(1) ? "stale_snapshot" : "written",
    });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      counts: { claimed: 150, staleSnapshot: 1, written: 149 },
      outcome: "done",
      rounds: 3,
    });
    expect(fake.claim.mock.calls[1]![0].excludedPersonIds).toEqual([id(1)]);
    expect(fake.claim.mock.calls[2]![0].excludedPersonIds).toEqual([id(1)]);
  });

  it("ends a run that finds work for forty rounds with round_limit", async () => {
    const fake = database(new Set(), { endless: true });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      counts: { claimed: 4000, written: 4000 },
      outcome: "stopped",
      rounds: 40,
      stopReason: "round_limit",
    });
    expect(fake.claim).toHaveBeenCalledTimes(40);
  });

  it("stops when the people left out of the claim would exceed what a claim accepts", async () => {
    const fake = database(new Set(), {
      endless: true,
      written: () => "stale_snapshot",
    });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "stopped",
      rounds: 21,
      stopReason: "exclusion_limit",
    });
    expect(fake.claim).toHaveBeenCalledTimes(21);
    expect(
      fake.claim.mock.calls.at(-1)![0].excludedPersonIds.length,
    ).toBeLessThanOrEqual(2000);
  });

  it("answers and logs ids, codes and counts only", async () => {
    const fake = database(people(120), {
      written: (personId) => (personId === id(7) ? "merged" : "written"),
    });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    assertNoPersonalData("derive result", result.result);
    assertNoPersonalData("derive logs", logged);
    assertNoPersonalData("derive step outputs", Object.values(result.state));
    expect(
      JSON.stringify([result.result, logged, Object.values(result.state)]),
    ).not.toContain("Canary Employer");
    expect(
      logged.every((entry) => entry.message === "person_career_facts_step"),
    ).toBe(true);
    expect(Object.keys(logged[0]!.fields).sort()).toEqual([
      "claimed",
      "deleted",
      "invalid_request",
      "kept",
      "merged",
      "not_found",
      "older_rule",
      "outcome",
      "round",
      "snapshot_redacted",
      "stale_snapshot",
      "unchanged",
      "unreadable",
      "written",
    ]);
  });
});
