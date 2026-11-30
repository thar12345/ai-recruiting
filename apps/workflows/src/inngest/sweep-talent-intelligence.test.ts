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
  "readUnlinkedEmployerCounts" | "relinkPersonEmploymentStints"
>;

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
 * `limit` after it. The stints in `changed` change link the first time a window holds them.
 */
function doors(
  stints: number,
  changed: readonly number[] = [],
  groups: readonly UnlinkedEmployerGroup[] = [],
) {
  const left = new Set(changed);
  return {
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
          };
        }
        const hits = [...left].filter((n) => n >= from && n <= to);
        for (const n of hits) left.delete(n);
        return {
          lastId: id(to),
          outcome: hits.length === 0 ? "unchanged" : "relinked",
          relinkedCount: hits.length,
          scannedCount: to - from + 1,
        };
      }),
  } satisfies Doors;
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
      rounds: 4,
      scanned: 25_000,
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
    ]);
    expect(Object.keys(logged[2]!.fields).sort()).toEqual([
      "conflict_groups",
      "groups",
      "top_group_people",
    ]);
  });
});
