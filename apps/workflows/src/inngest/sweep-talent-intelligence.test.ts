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

/**
 * The cursor the database keeps for the Role walk: the last Role number read, 0 at the start of a lap. It
 * outlives a store, as the row in PostgreSQL outlives a run.
 */
type KindCursor = { after: number; laps: number };

/** A database of `roleCount` Roles, numbered from 1, whose cursor a store reads and moves as the door does. */
function doors(
  relinks: readonly number[],
  groups: readonly UnlinkedEmployerGroup[] = [],
  roleCount = 0,
  cursor: KindCursor = { after: 0, laps: 0 },
) {
  let index = 0;
  return {
    loadTalentRoleKindInputs: vi
      .fn<Doors["loadTalentRoleKindInputs"]>()
      .mockImplementation(async ({ limit }) => {
        const size = Math.max(0, Math.min(limit, roleCount - cursor.after));
        const roles = Array.from({ length: size }, (_, offset) =>
          role(cursor.after + offset + 1),
        );
        const lapFinished = size < limit;
        cursor.after = lapFinished ? 0 : cursor.after + size;
        cursor.laps += lapFinished ? 1 : 0;
        return { lapFinished, outcome: "loaded", roles };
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
        busy: false,
        lapFinished: true,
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

  it("records Role kinds after the other steps, a page at a time, until a page is short", async () => {
    const store = doors([], [], talentRoleKindPageSize + 30);
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      roleKinds: {
        busy: false,
        lapFinished: true,
        read: talentRoleKindPageSize + 30,
        recorded: talentRoleKindPageSize + 30,
        rounds: 2,
      },
    });
    // The run holds no cursor: the database names the page, so each call asks only for a size.
    expect(
      store.loadTalentRoleKindInputs.mock.calls.map(([query]) => query),
    ).toEqual([
      { limit: talentRoleKindPageSize },
      { limit: talentRoleKindPageSize },
    ]);
    expect(store.recordTalentRoleKinds).toHaveBeenCalledTimes(2);
    expect(
      store.relinkPersonEmploymentStints.mock.invocationCallOrder[0]!,
    ).toBeLessThan(store.loadTalentRoleKindInputs.mock.invocationCallOrder[0]!);
    expect(
      store.readUnlinkedEmployerCounts.mock.invocationCallOrder[0]!,
    ).toBeLessThan(store.loadTalentRoleKindInputs.mock.invocationCallOrder[0]!);
  });

  it("stops after twenty pages, and the next run continues where the first stopped, wraps at the end and starts a new lap", async () => {
    const roleCount = 25 * talentRoleKindPageSize + 7;
    const cursor: KindCursor = { after: 0, laps: 0 };
    const recordedRoleIds = (store: ReturnType<typeof doors>) =>
      store.recordTalentRoleKinds.mock.calls.flatMap(([{ kinds }]) =>
        kinds.map((kind) => kind.roleId),
      );

    const first = doors([], [], roleCount, cursor);
    const firstResult = await engine(first).execute({ events: [cronEvent] });
    expect(firstResult.result).toMatchObject({
      roleKinds: { lapFinished: false, rounds: 20 },
    });
    expect(first.loadTalentRoleKindInputs).toHaveBeenCalledTimes(20);
    const firstIds = recordedRoleIds(first);
    expect(firstIds).toHaveLength(20 * talentRoleKindPageSize);
    expect(firstIds[0]).toBe(uuid(1));
    expect(firstIds.at(-1)).toBe(uuid(20 * talentRoleKindPageSize));

    const second = doors([], [], roleCount, cursor);
    const secondResult = await engine(second).execute({ events: [cronEvent] });
    expect(secondResult.result).toMatchObject({
      roleKinds: {
        lapFinished: true,
        read: 5 * talentRoleKindPageSize + 7,
        rounds: 6,
      },
    });
    const secondIds = recordedRoleIds(second);
    expect(secondIds[0]).toBe(uuid(20 * talentRoleKindPageSize + 1));
    expect(secondIds.at(-1)).toBe(uuid(roleCount));
    expect(new Set([...firstIds, ...secondIds]).size).toBe(roleCount);
    expect(cursor).toEqual({ after: 0, laps: 1 });

    const third = doors([], [], roleCount, cursor);
    await engine(third).execute({ events: [cronEvent] });
    expect(recordedRoleIds(third)[0]).toBe(uuid(1));
  });

  it("fails the run when a page cannot be written, and the next run goes on from the database's cursor", async () => {
    const cursor: KindCursor = { after: 0, laps: 0 };
    const store = doors([], [], 2 * talentRoleKindPageSize + 5, cursor);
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
    // The page that failed was already behind the cursor: it is read again one lap later.
    expect(cursor.after).toBe(2 * talentRoleKindPageSize);
    const retried = doors([], [], 2 * talentRoleKindPageSize + 5, cursor);
    const result = await engine(retried).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      roleKinds: { lapFinished: true, read: 5, recorded: 5, rounds: 1 },
    });
  });

  it("reports a cursor another run holds as busy, without reading or writing", async () => {
    const store = doors([], [], 3);
    store.loadTalentRoleKindInputs.mockResolvedValueOnce({ outcome: "busy" });
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      roleKinds: {
        busy: true,
        lapFinished: false,
        read: 0,
        recorded: 0,
        rounds: 1,
      },
    });
    expect(store.loadTalentRoleKindInputs).toHaveBeenCalledTimes(1);
    expect(store.recordTalentRoleKinds).not.toHaveBeenCalled();
    expect(
      logged.find(
        (entry) => entry.message === "talent_intelligence_sweep_role_kinds",
      )!.fields,
    ).toEqual({ outcome: "busy", round: 0 });
  });

  it("fails the run when the door refuses the page, rather than counting it", async () => {
    const store = doors([], [], 3);
    store.loadTalentRoleKindInputs.mockResolvedValueOnce({
      outcome: "invalid_request",
    });
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.error).toBeDefined();
    expect(store.recordTalentRoleKinds).not.toHaveBeenCalled();
  });

  it("answers, logs and stores counts and a Role id only, never a title", async () => {
    const store = doors([], [], 4);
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
      "lap_finished",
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
