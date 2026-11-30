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
  OutcomeStatsWorkerPort,
  PersonCareerFactsWorkerPort,
  UnlinkedEmployerGroup,
} from "@provena/application";
import { talentRoleKindPageSize } from "@provena/domain";
import { assertNoPersonalData } from "@provena/testkit";

import {
  createSweepTalentIntelligence,
  talentIntelligenceSweepSchedule,
} from "./sweep-talent-intelligence";

type Doors = Pick<
  PersonCareerFactsWorkerPort,
  "readUnlinkedEmployerCounts" | "relinkPersonEmploymentStints"
> &
  Pick<
    OutcomeStatsWorkerPort,
    "loadTalentRoleKindInputs" | "recordTalentRoleKinds"
  >;

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const band = {
  levelMax: "lead",
  levelMin: "senior",
  yearsMax: 12,
  yearsMin: 5,
} as const;
const role = (n: number) => ({
  functionCorrection: null,
  roleId: uuid(n),
  roleTitle: "Canary Role Title",
  seniorityBand: band,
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

/** Pages of Roles: each entry is how many Roles the page holds, the last page being the first that is not full. */
function doors(
  relinks: readonly number[],
  groups: readonly UnlinkedEmployerGroup[] = [],
  pages: readonly number[] = [],
) {
  let index = 0;
  let pageIndex = 0;
  let nextRole = 1;
  return {
    loadTalentRoleKindInputs: vi
      .fn<Doors["loadTalentRoleKindInputs"]>()
      .mockImplementation(async () => {
        const size = pages[pageIndex] ?? 0;
        pageIndex += 1;
        const roles = Array.from({ length: size }, () => role(nextRole++));
        return { outcome: "loaded", roles };
      }),
    recordTalentRoleKinds: vi
      .fn<Doors["recordTalentRoleKinds"]>()
      .mockImplementation(async ({ kinds }) => ({
        missingCount: 0,
        outcome: "recorded",
        recordedCount: kinds.length,
        removedCount: 0,
        unchangedCount: 0,
      })),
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
      roleKinds: {
        complete: true,
        missing: 0,
        read: 0,
        recorded: 0,
        removed: 0,
        rounds: 1,
        unchanged: 0,
      },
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
      "talent_intelligence_sweep_role_kinds",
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

  it("records Role kinds after the other steps, a page at a time, until a page is not full", async () => {
    const store = doors([], [], [talentRoleKindPageSize, 30]);
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      roleKinds: {
        complete: true,
        read: talentRoleKindPageSize + 30,
        recorded: talentRoleKindPageSize + 30,
        rounds: 2,
      },
    });
    // The first page starts at the beginning and the second after the last Role of the first.
    expect(
      store.loadTalentRoleKindInputs.mock.calls.map(([query]) => query),
    ).toEqual([
      { afterRoleId: null, limit: talentRoleKindPageSize },
      {
        afterRoleId: uuid(talentRoleKindPageSize),
        limit: talentRoleKindPageSize,
      },
    ]);
    expect(store.recordTalentRoleKinds).toHaveBeenCalledTimes(2);
    expect(
      store.relinkPersonEmploymentStints.mock.invocationCallOrder[0]!,
    ).toBeLessThan(store.loadTalentRoleKindInputs.mock.invocationCallOrder[0]!);
    expect(
      store.readUnlinkedEmployerCounts.mock.invocationCallOrder[0]!,
    ).toBeLessThan(store.loadTalentRoleKindInputs.mock.invocationCallOrder[0]!);
  });

  it("stops after twenty pages and says the Roles were not all reached", async () => {
    const store = doors(
      [],
      [],
      Array.from({ length: 30 }, () => talentRoleKindPageSize),
    );
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      roleKinds: { complete: false, rounds: 20 },
    });
    expect(store.loadTalentRoleKindInputs).toHaveBeenCalledTimes(20);
  });

  it("fails the run when a page cannot be written, and the next run starts again from the first Role", async () => {
    const store = doors([], [], [talentRoleKindPageSize, 5]);
    store.recordTalentRoleKinds
      .mockResolvedValueOnce({
        missingCount: 0,
        outcome: "recorded",
        recordedCount: talentRoleKindPageSize,
        removedCount: 0,
        unchangedCount: 0,
      })
      .mockRejectedValueOnce(new Error("database unavailable"));
    const failed = await engine(store).execute({ events: [cronEvent] });
    expect(failed.error).toBeDefined();
    const retried = doors([], [], [5]);
    const result = await engine(retried).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      roleKinds: { complete: true, read: 5, recorded: 5, rounds: 1 },
    });
  });

  it("fails the run when the door refuses the page, rather than counting it", async () => {
    const store = doors([], [], [3]);
    store.loadTalentRoleKindInputs.mockResolvedValueOnce({
      outcome: "invalid_request",
    });
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.error).toBeDefined();
    expect(store.recordTalentRoleKinds).not.toHaveBeenCalled();
  });

  it("answers, logs and stores counts and a Role id only, never a title", async () => {
    const store = doors([], [], [4]);
    const result = await engine(store).execute({ events: [cronEvent] });
    assertNoPersonalData("sweep result", result.result);
    assertNoPersonalData("sweep logs", logged);
    assertNoPersonalData("sweep step outputs", Object.values(result.state));
    expect(
      JSON.stringify([result.result, logged, Object.values(result.state)]),
    ).not.toContain("Canary Role Title");
    const kindLog = logged.find(
      (entry) => entry.message === "talent_intelligence_sweep_role_kinds",
    );
    expect(Object.keys(kindLog!.fields).sort()).toEqual([
      "missing",
      "outcome",
      "read",
      "recorded",
      "removed",
      "round",
      "unchanged",
    ]);
  });
});
