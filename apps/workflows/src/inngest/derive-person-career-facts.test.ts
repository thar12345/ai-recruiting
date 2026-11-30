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
  | "advanceCareerFactsWalk"
  | "claimPeopleForCareerFacts"
  | "deletePersonCareerFacts"
  | "readCareerFactsWalk"
  | "writePersonCareerFacts"
>;

/** The walk cursors as the database keeps them: one value per walk, shared by every run of a test. */
type Walks = {
  career_facts_derive: string | null;
  stint_relink: string | null;
};
const newWalks = (): Walks => ({
  career_facts_derive: null,
  stint_relink: null,
});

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
 * The database as the doors see it: people in id order, a window of at most `scanLimit` people after the
 * cursor, and the ones in it who are due. A person is due until a write lands, so a claim after a stop or a
 * retry names what is still due and nothing else.
 */
function database(
  due: Set<string>,
  options: {
    endless?: boolean;
    failOnClaim?: number;
    /** Moves the stored cursor just before the nth advance, as a retried round or a second run would have. */
    moveBeforeAdvance?: { call: number; to: string };
    walks?: Walks;
    written?: (personId: string) => CareerFactsWriteOutcome;
  } = {},
) {
  const walks = options.walks ?? newWalks();
  let advances = 0;
  const read = vi.fn<Doors["readCareerFactsWalk"]>(async (command) => ({
    after: walks[command.walk],
    outcome: "read",
  }));
  const advance = vi.fn<Doors["advanceCareerFactsWalk"]>(async (command) => {
    advances += 1;
    if (options.moveBeforeAdvance?.call === advances) {
      walks[command.walk] = options.moveBeforeAdvance.to;
    }
    if (
      command.to !== null &&
      command.from !== null &&
      command.to <= command.from
    ) {
      return { outcome: "invalid_request" };
    }
    if (walks[command.walk] !== command.from) {
      return { after: walks[command.walk], outcome: "stale" };
    }
    walks[command.walk] = command.to;
    return {
      after: command.to,
      outcome: command.to === null ? "finished" : "advanced",
    };
  });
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
      return {
        lastId: people.at(-1)!.personId,
        outcome: "claimed",
        people,
        scannedCount: command.limit,
      };
    }
    const window = [...everyone]
      .sort()
      .filter((personId) => command.after === null || personId > command.after)
      .slice(0, command.scanLimit);
    if (window.length === 0) {
      return { lastId: null, outcome: "done", people: [], scannedCount: 0 };
    }
    const named = window
      .filter((personId) => due.has(personId))
      .slice(0, command.limit);
    const lastScanned = window.at(-1)!;
    if (named.length === 0) {
      return {
        lastId: lastScanned,
        outcome: "none_due",
        people: [],
        scannedCount: window.length,
      };
    }
    return {
      lastId: named.length === command.limit ? named.at(-1)! : lastScanned,
      outcome: "claimed",
      people: named.map((personId) => person(Number(personId.slice(-12)))),
      scannedCount: window.length,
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
  const everyone = new Set(due);
  return {
    advance,
    claim,
    doors: {
      advanceCareerFactsWalk: advance,
      claimPeopleForCareerFacts: claim,
      deletePersonCareerFacts: remove,
      readCareerFactsWalk: read,
      writePersonCareerFacts: write,
    } satisfies Doors,
    read,
    walks,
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
    expect(fake.claim.mock.calls[0]![0]).toEqual({
      after: null,
      figuresAsOf: "2026-11-01",
      limit: 100,
      ruleVersion: 1,
      scanLimit: 10_000,
    });
    // Each round resumes after the last person the one before looked at.
    expect(fake.claim.mock.calls.map(([command]) => command.after)).toEqual([
      null,
      id(100),
      id(200),
      id(250),
    ]);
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

  it("walks past a person the database refuses, once, and the run still ends", async () => {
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
    expect(fake.claim.mock.calls.map(([command]) => command.after)).toEqual([
      null,
      id(100),
      id(150),
    ]);
    expect(
      fake.write.mock.calls.filter(([command]) => command.personId === id(1)),
    ).toHaveLength(1);
  });

  it("ends a run that finds work for every round with round_limit", async () => {
    const fake = database(new Set(), { endless: true });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "stopped",
      rounds: 100,
      stopReason: "round_limit",
    });
    expect(fake.claim).toHaveBeenCalledTimes(100);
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
      "scanned",
      "snapshot_redacted",
      "stale_snapshot",
      "unchanged",
      "unreadable",
      "walk",
      "written",
    ]);
  });

  it("reads the walk's cursor first and moves it from each round's start to the id the claim answered", async () => {
    const fake = database(people(250));
    await engine(fake.doors).execute({ events: [cronEvent] });
    expect(fake.read).toHaveBeenCalledWith({ walk: "career_facts_derive" });
    expect(fake.advance.mock.calls.map(([command]) => command)).toEqual([
      { from: null, to: id(100), walk: "career_facts_derive" },
      { from: id(100), to: id(200), walk: "career_facts_derive" },
      { from: id(200), to: id(250), walk: "career_facts_derive" },
      { from: id(250), to: null, walk: "career_facts_derive" },
    ]);
    expect(fake.walks.career_facts_derive).toBeNull();
  });

  it("resumes from the cursor the database holds, so the people before it are not read again", async () => {
    const due = people(250);
    const walks = newWalks();
    const first = database(due, { failOnClaim: 3, walks });
    const stopped = await engine(first.doors).execute({ events: [cronEvent] });
    expect(stopped.error).toBeDefined();
    expect(walks.career_facts_derive).toBe(id(200));

    const second = database(due, { walks });
    const resumed = await engine(second.doors).execute({
      events: [cronEvent],
    });
    expect(resumed.result).toMatchObject({
      outcome: "done",
      resumed: true,
      stopReason: "nothing_left",
    });
    expect(second.claim.mock.calls.map(([command]) => command.after)).toEqual([
      id(200),
      id(250),
    ]);
    expect(walks.career_facts_derive).toBeNull();
  });

  it("starts a new lap from the first person after a run reached the end", async () => {
    const due = people(120);
    const walks = newWalks();
    await engine(database(due, { walks }).doors).execute({
      events: [cronEvent],
    });
    expect(walks.career_facts_derive).toBeNull();
    const next = database(due, { walks });
    const result = await engine(next.doors).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({ resumed: false });
    expect(next.claim.mock.calls[0]![0].after).toBeNull();
  });

  it("goes on from the cursor the database holds when a round finds its advance stale", async () => {
    const due = people(250);
    const fake = database(due, {
      moveBeforeAdvance: { call: 1, to: id(100) },
    });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(fake.claim.mock.calls.map(([command]) => command.after)).toEqual([
      null,
      id(100),
      id(200),
      id(250),
    ]);
    expect(result.result).toMatchObject({ outcome: "done", rounds: 4 });
    expect(logged.map((entry) => entry.fields.walk)).toEqual([
      "stale",
      "advanced",
      "advanced",
      "finished",
    ]);
    expect(fake.walks.career_facts_derive).toBeNull();
  });

  it("leaves the cursor where it was when the claim fails", async () => {
    const walks = newWalks();
    walks.career_facts_derive = id(40);
    const fake = database(people(100), { failOnClaim: 1, walks });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeDefined();
    expect(walks.career_facts_derive).toBe(id(40));
    expect(fake.advance).not.toHaveBeenCalled();
  });
});
