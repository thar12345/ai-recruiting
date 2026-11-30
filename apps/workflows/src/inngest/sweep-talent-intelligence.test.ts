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
  PersonCareerFactsWorkerPort,
  UnlinkedEmployerGroup,
} from "@provena/application";
import { assertNoPersonalData } from "@provena/testkit";

import {
  createSweepTalentIntelligence,
  talentIntelligenceSweepSchedule,
} from "./sweep-talent-intelligence";

type Doors = Pick<
  PersonCareerFactsWorkerPort,
  | "advanceCareerFactsWalk"
  | "readCareerFactsWalk"
  | "readUnlinkedEmployerCounts"
  | "relinkPersonEmploymentStints"
>;

/** The walk cursors as the database keeps them, shared by every run of a test. */
type Walks = {
  career_facts_derive: string | null;
  stint_relink: string | null;
};
const newWalks = (): Walks => ({
  career_facts_derive: null,
  stint_relink: null,
});

const group = (
  employerKey: string,
  personCount: number,
  hasConflict = false,
): UnlinkedEmployerGroup => ({
  employerDomain: null,
  employerKey,
  employerName: "Canary Employer",
  hasConflict,
  personCount,
  provider: "exa",
  providerCompanyId: employerKey,
});

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/**
 * The stints as the relink door sees them: ids 1 to `stints` in order, a cursor and a window of at most
 * `limit` after it. The stints in `changed` change link the first time a window holds them; the ones in
 * `held` are held by another transaction the first time, so they are skipped and not relinked.
 */
function doors(
  stints: number,
  changed: readonly number[] = [],
  groups: readonly UnlinkedEmployerGroup[] = [],
  options: { held?: readonly number[]; walks?: Walks } = {},
) {
  const left = new Set(changed);
  const held = new Set(options.held ?? []);
  const walks = options.walks ?? newWalks();
  const store = {
    readCareerFactsWalk: vi
      .fn<Doors["readCareerFactsWalk"]>()
      .mockImplementation(async (command) => ({
        after: walks[command.walk],
        outcome: "read",
      })),
    advanceCareerFactsWalk: vi
      .fn<Doors["advanceCareerFactsWalk"]>()
      .mockImplementation(async (command) => {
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
      }),
    readUnlinkedEmployerCounts: vi
      .fn<Doors["readUnlinkedEmployerCounts"]>()
      .mockResolvedValue(groups),
    relinkPersonEmploymentStints: vi
      .fn<Doors["relinkPersonEmploymentStints"]>()
      .mockImplementation(async (command) => {
        const from =
          command.after === null ? 1 : Number(command.after.slice(-12)) + 1;
        const to = Math.min(stints, from + command.limit - 1);
        if (from > stints) {
          return {
            lastId: null,
            outcome: "empty",
            relinkedCount: 0,
            scannedCount: 0,
            skippedCount: 0,
          };
        }
        const skipped = [...held].filter((n) => n >= from && n <= to);
        for (const n of skipped) held.delete(n);
        const hits = [...left].filter(
          (n) => n >= from && n <= to && !skipped.includes(n),
        );
        for (const n of hits) left.delete(n);
        return {
          lastId: id(to),
          outcome: hits.length === 0 ? "unchanged" : "relinked",
          relinkedCount: hits.length,
          scannedCount: to - from + 1,
          skippedCount: skipped.length,
        };
      }),
  } satisfies Doors;
  return { ...store, walks };
}

function engine(store: Doors) {
  return new InngestTestEngine({
    function: createSweepTalentIntelligence(
      new Inngest({ id: "sweep-talent-intelligence-test", isDev: true }),
      store,
    ),
  });
}

const cronEvent = { data: {}, name: "inngest/scheduled.timer" };

beforeEach(() => {
  logged.length = 0;
});

describe("sweep talent intelligence", () => {
  it("declares one run at a time, eight retries, no failure handler and an hourly cron at minute 47", () => {
    const fn = createSweepTalentIntelligence(
      new Inngest({ id: "sweep-talent-intelligence-test", isDev: true }),
      doors(0),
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
    expect(options.id).toBe("sweep-talent-intelligence-v1");
    expect(options.retries).toBe(8);
    expect(options.concurrency).toEqual([{ limit: 1 }]);
    expect(options.onFailure).toBeUndefined();
    expect(options.triggers).toEqual([{ cron: "CRON_TZ=UTC 47 * * * *" }]);
    expect(talentIntelligenceSweepSchedule).toBe("CRON_TZ=UTC 47 * * * *");
  });

  it("walks the stints with a cursor until none is left, then counts the unlinked employers", async () => {
    const store = doors(
      25_000,
      [3, 12_000],
      [group("a", 40), group("b", 12, true)],
    );
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      relinkComplete: true,
      relinked: 2,
      resumed: false,
      rounds: 4,
      scanned: 25_000,
      skipped: 0,
      unlinked: { conflictGroups: 1, groups: 2, topGroupPeople: 40 },
    });
    expect(store.relinkPersonEmploymentStints.mock.calls).toEqual([
      [{ after: null, limit: 10_000 }],
      [{ after: id(10_000), limit: 10_000 }],
      [{ after: id(20_000), limit: 10_000 }],
      [{ after: id(25_000), limit: 10_000 }],
    ]);
    expect(store.readUnlinkedEmployerCounts).toHaveBeenCalledWith({
      limit: 200,
      minimumPeople: 10,
    });
  });

  it("looks at no more stints in a round than the limit, and stops after a hundred rounds and still counts", async () => {
    const store = doors(1_500_000);
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      relinkComplete: false,
      relinked: 0,
      rounds: 100,
      scanned: 1_000_000,
    });
    expect(store.walks.stint_relink).toBe(id(1_000_000));
    expect(store.relinkPersonEmploymentStints).toHaveBeenCalledTimes(100);
    expect(
      store.relinkPersonEmploymentStints.mock.calls.every(
        ([command]) => command.limit === 10_000,
      ),
    ).toBe(true);
    expect(store.readUnlinkedEmployerCounts).toHaveBeenCalledTimes(1);
  });

  it("fails the run when a door throws, and the next run walks again and finds what is left", async () => {
    const store = doors(30_000, [25_000]);
    store.relinkPersonEmploymentStints
      .mockResolvedValueOnce({
        lastId: id(10_000),
        outcome: "unchanged",
        relinkedCount: 0,
        scannedCount: 10_000,
        skippedCount: 0,
      })
      .mockRejectedValueOnce(new Error("database unavailable"));
    const failed = await engine(store).execute({ events: [cronEvent] });
    expect(failed.error).toBeDefined();
    expect(store.readUnlinkedEmployerCounts).not.toHaveBeenCalled();

    const next = doors(30_000, [25_000]);
    const resumed = await engine(next).execute({ events: [cronEvent] });
    expect(resumed.result).toMatchObject({
      relinkComplete: true,
      relinked: 1,
      scanned: 30_000,
    });
  });

  it("resumes where the last run stopped, so the stints past the round limit are reached", async () => {
    const walks = newWalks();
    const first = doors(1_500_000, [1_200_000], [], { walks });
    const stopped = await engine(first).execute({ events: [cronEvent] });
    expect(stopped.result).toMatchObject({
      relinkComplete: false,
      resumed: false,
      scanned: 1_000_000,
    });
    expect(walks.stint_relink).toBe(id(1_000_000));

    const second = doors(1_500_000, [1_200_000], [], { walks });
    const resumed = await engine(second).execute({ events: [cronEvent] });
    expect(second.relinkPersonEmploymentStints.mock.calls[0]![0]).toEqual({
      after: id(1_000_000),
      limit: 10_000,
    });
    expect(resumed.result).toMatchObject({
      relinkComplete: true,
      relinked: 1,
      resumed: true,
      scanned: 500_000,
    });
    expect(walks.stint_relink).toBeNull();
  });

  it("starts a new lap from the first stint once a run reached the end", async () => {
    const walks = newWalks();
    await engine(doors(15_000, [], [], { walks })).execute({
      events: [cronEvent],
    });
    expect(walks.stint_relink).toBeNull();
    const next = doors(15_000, [], [], { walks });
    const result = await engine(next).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({ resumed: false });
    expect(
      next.relinkPersonEmploymentStints.mock.calls[0]![0].after,
    ).toBeNull();
  });

  it("does not call a walk complete when a stint that needed an update was held", async () => {
    const walks = newWalks();
    const store = doors(25_000, [3, 12_000], [], { held: [12_000], walks });
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      relinkComplete: false,
      relinked: 1,
      skipped: 1,
    });
    expect(walks.stint_relink).toBeNull();
    const again = doors(25_000, [12_000], [], { walks });
    const next = await engine(again).execute({ events: [cronEvent] });
    expect(next.result).toMatchObject({
      relinkComplete: true,
      relinked: 1,
      skipped: 0,
    });
  });

  it("goes on from the cursor the database holds when a round finds its advance stale", async () => {
    const walks = newWalks();
    const store = doors(25_000, [], [], { walks });
    const advance = store.advanceCareerFactsWalk.getMockImplementation()!;
    store.advanceCareerFactsWalk.mockImplementationOnce(async (command) => {
      walks.stint_relink = id(10_000);
      return advance(command);
    });
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(
      store.relinkPersonEmploymentStints.mock.calls.map(
        ([command]) => command.after,
      ),
    ).toEqual([null, id(10_000), id(20_000), id(25_000)]);
    expect(result.result).toMatchObject({ relinkComplete: true, rounds: 4 });
    expect(logged.map((entry) => entry.fields.walk).slice(0, 4)).toEqual([
      "stale",
      "advanced",
      "advanced",
      "finished",
    ]);
  });

  it("answers and logs counts only", async () => {
    const store = doors(200, [7], [group("a", 40)]);
    const result = await engine(store).execute({ events: [cronEvent] });
    assertNoPersonalData("sweep result", result.result);
    assertNoPersonalData("sweep logs", logged);
    assertNoPersonalData("sweep step outputs", Object.values(result.state));
    expect(
      JSON.stringify([result.result, logged, Object.values(result.state)]),
    ).not.toContain("Canary Employer");
    expect(logged.map((entry) => entry.message)).toEqual([
      "talent_intelligence_sweep_step",
      "talent_intelligence_sweep_step",
      "talent_intelligence_sweep_unlinked_employers",
    ]);
    expect(Object.keys(logged[0]!.fields).sort()).toEqual([
      "outcome",
      "relinked",
      "round",
      "scanned",
      "skipped",
      "walk",
    ]);
    expect(Object.keys(logged[2]!.fields).sort()).toEqual([
      "conflict_groups",
      "groups",
      "top_group_people",
    ]);
  });
});
