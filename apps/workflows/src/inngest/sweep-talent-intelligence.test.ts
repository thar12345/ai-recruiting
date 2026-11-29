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

function doors(
  relinks: readonly number[],
  groups: readonly UnlinkedEmployerGroup[] = [],
) {
  let index = 0;
  return {
    readUnlinkedEmployerCounts: vi
      .fn<Doors["readUnlinkedEmployerCounts"]>()
      .mockResolvedValue(groups),
    relinkPersonEmploymentStints: vi
      .fn<Doors["relinkPersonEmploymentStints"]>()
      .mockImplementation(async () => {
        const count = relinks[index] ?? 0;
        index += 1;
        return count === 0
          ? { outcome: "empty", relinkedCount: 0 }
          : { outcome: "relinked", relinkedCount: count };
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
      doors([]),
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

  it("relinks until a round finds nothing, then counts the unlinked employers", async () => {
    const store = doors([500, 120], [group("a", 40), group("b", 12, true)]);
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      relinkComplete: true,
      relinked: 620,
      rounds: 3,
      unlinked: { conflictGroups: 1, groups: 2, topGroupPeople: 40 },
    });
    expect(store.relinkPersonEmploymentStints.mock.calls).toEqual([
      [{ limit: 500 }],
      [{ limit: 500 }],
      [{ limit: 500 }],
    ]);
    expect(store.readUnlinkedEmployerCounts).toHaveBeenCalledWith({
      limit: 200,
      minimumPeople: 10,
    });
  });

  it("stops relinking after twenty rounds and still counts", async () => {
    const store = doors(Array.from({ length: 30 }, () => 500));
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      relinkComplete: false,
      relinked: 10_000,
      rounds: 20,
    });
    expect(store.relinkPersonEmploymentStints).toHaveBeenCalledTimes(20);
    expect(store.readUnlinkedEmployerCounts).toHaveBeenCalledTimes(1);
  });

  it("fails the run when a door throws, and the next run repeats only what is left", async () => {
    const store = doors([500]);
    store.relinkPersonEmploymentStints
      .mockResolvedValueOnce({ outcome: "relinked", relinkedCount: 500 })
      .mockRejectedValueOnce(new Error("database unavailable"));
    const failed = await engine(store).execute({ events: [cronEvent] });
    expect(failed.error).toBeDefined();
    expect(store.readUnlinkedEmployerCounts).not.toHaveBeenCalled();

    const next = doors([30]);
    const resumed = await engine(next).execute({ events: [cronEvent] });
    expect(resumed.result).toMatchObject({
      relinkComplete: true,
      relinked: 30,
    });
  });

  it("answers and logs counts only", async () => {
    const store = doors([200], [group("a", 40)]);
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
    ]);
    expect(Object.keys(logged[2]!.fields).sort()).toEqual([
      "conflict_groups",
      "groups",
      "top_group_people",
    ]);
  });
});
