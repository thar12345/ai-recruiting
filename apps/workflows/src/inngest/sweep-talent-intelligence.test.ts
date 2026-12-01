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

import {
  loadTalentRoleBrief,
  type MarketOpennessWorkerPort,
  type OutcomeStatsWorkerPort,
  type PersonCareerFactsWorkerPort,
  type RoleTargetWatchRole,
  type RoleTargetWorkerPort,
  type TalentRoleBriefSource,
  type UnlinkedEmployerGroup,
} from "@provena/application";
import {
  roleTargetWatchRoundsPerSweep,
  talentIntelligencePolicyDefaults,
  talentRoleKindPageSize,
  type TalentRoleBriefInputs,
} from "@provena/domain";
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
> &
  Pick<
    OutcomeStatsWorkerPort,
    "loadTalentRoleKindInputs" | "recordTalentRoleKinds"
  > &
  Pick<
    RoleTargetWorkerPort,
    | "advanceRoleTargetRankingWalk"
    | "loadRoleTargetRankingState"
    | "requestRoleTargetRanking"
    | "walkRoleTargetRankingRoles"
  > &
  TalentRoleBriefSource &
  MarketOpennessWorkerPort;

const band = {
  levelMax: "lead",
  levelMin: "senior",
  yearsMax: 12,
  yearsMin: 5,
} as const;
const role = (n: number) => ({
  functionCorrection: null,
  roleId: id(n),
  roleTitle: "Canary Role Title",
  seniorityBand: band,
});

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

const briefInputs = (roleId: string): TalentRoleBriefInputs => ({
  approved: {
    locationRules: [],
    mustHaves: [],
    seniorityBand: band,
    source: {
      approvedAt: new Date("2026-11-01T10:00:00.000Z"),
      kind: "role_brain",
      versionId: id(40),
      versionNumber: 3,
    },
    targetCompanies: [],
  },
  clientStage: null,
  companyDomain: null,
  companyId: id(4),
  companyName: "Client Co",
  functionCorrection: null,
  roleId,
  roleTitle: "Account Executive",
});

/** The key the cursor holds after the nth window, as the fake database keeps it. */
const cursorKey = (index: number) => id(500 + index);

/** The Roles the walk lists, in windows: each entry is the Roles of one window, the last ending the lap. */
const watched = (roleId: string): RoleTargetWatchRole => ({
  currentSet: null,
  feedersTracked: false,
  lastRankRequestedAt: null,
  latestOutcomeProjectedAt: null,
  latestStudyId: null,
  pendingRequest: false,
  roleId,
});

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/**
 * The cursor the database keeps for the Role walk: the last Role number read, 0 at the start of a lap. It
 * outlives a store, as the row in PostgreSQL outlives a run.
 */
type KindCursor = { after: number; laps: number };

/**
 * The stints as the relink door sees them: ids 1 to `stints` in order, a cursor and a window of at most
 * `limit` after it. The stints in `changed` change link the first time a window holds them; the ones in
 * `held` are held by another transaction the first time, so they are skipped and not relinked. The database
 * also holds `roleCount` Roles, numbered from 1, whose cursor a store reads and moves as the Role kind door does.
 */
function doors(
  stints: number,
  changed: readonly number[] = [],
  groups: readonly UnlinkedEmployerGroup[] = [],
  options: {
    held?: readonly number[];
    kindCursor?: KindCursor;
    roleCount?: number;
    walks?: Walks;
    windows?: readonly (readonly RoleTargetWatchRole[])[];
    windowsEndless?: boolean;
  } = {},
) {
  const windows = options.windows ?? [];
  const endless = options.windowsEndless ?? false;
  /** The window the stored cursor points at: it moves only when a caller advances it from its key. */
  let windowIndex = 0;
  const roleCount = options.roleCount ?? 0;
  const cursor = options.kindCursor ?? { after: 0, laps: 0 };
  const left = new Set(changed);
  const held = new Set(options.held ?? []);
  const walks = options.walks ?? newWalks();
  const store = {
    loadRoleTargetRankingState: vi
      .fn<Doors["loadRoleTargetRankingState"]>()
      .mockResolvedValue({
        current: null,
        outcome: "loaded",
        pendingRequestIds: [],
        retriggersSeen: 0,
        settings: {
          policyVersion: 1,
          policyVersionId: id(7),
          values: talentIntelligencePolicyDefaults,
        },
      }),
    readMarketOpennessForFunction:
      vi.fn<Doors["readMarketOpennessForFunction"]>(),
    readMarketOpennessForPeople: vi.fn<Doors["readMarketOpennessForPeople"]>(),
    readTalentRoleBriefInputs: vi
      .fn<Doors["readTalentRoleBriefInputs"]>()
      .mockImplementation(async (roleId) => ({
        inputs: briefInputs(roleId),
        outcome: "found",
      })),
    requestRoleTargetRanking: vi
      .fn<Doors["requestRoleTargetRanking"]>()
      .mockResolvedValue({ outcome: "requested", requestId: id(80) }),
    walkRoleTargetRankingRoles: vi
      .fn<Doors["walkRoleTargetRankingRoles"]>()
      .mockImplementation(async () => {
        const roles = windows[windowIndex] ?? [];
        const finished = endless ? false : windowIndex + 1 >= windows.length;
        return {
          afterRoleId: windowIndex === 0 ? null : cursorKey(windowIndex - 1),
          finished,
          nextAfterRoleId: finished ? null : cursorKey(windowIndex),
          outcome: "listed",
          roles,
          scannedCount: roles.length,
        };
      }),
    advanceRoleTargetRankingWalk: vi
      .fn<Doors["advanceRoleTargetRankingWalk"]>()
      .mockImplementation(async (command) => {
        const holds = windowIndex === 0 ? null : cursorKey(windowIndex - 1);
        if (command.expectedAfterRoleId !== holds) {
          return { outcome: "stale" };
        }
        windowIndex = command.finished ? 0 : windowIndex + 1;
        return { outcome: "advanced" };
      }),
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
      {
        correlationId: () => id(3),
        now: () => new Date("2026-11-30T10:47:00.000Z"),
      },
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
      roleTargets: {
        alreadyPending: 0,
        busy: false,
        current: 0,
        cursorHeld: false,
        lapEnded: true,
        listed: 0,
        notReady: 0,
        opennessChecked: 0,
        pending: 0,
        refused: 0,
        requested: 0,
        roleNotFound: 0,
        rounds: 1,
        scanned: 0,
      },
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
      "talent_intelligence_sweep_role_kinds",
      "talent_intelligence_sweep_role_targets",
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

  it("records Role kinds after the other steps, a page at a time, until a page is short", async () => {
    const store = doors(0, [], [], { roleCount: talentRoleKindPageSize + 30 });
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

    const first = doors(0, [], [], { kindCursor: cursor, roleCount });
    const firstResult = await engine(first).execute({ events: [cronEvent] });
    expect(firstResult.result).toMatchObject({
      roleKinds: { lapFinished: false, rounds: 20 },
    });
    expect(first.loadTalentRoleKindInputs).toHaveBeenCalledTimes(20);
    const firstIds = recordedRoleIds(first);
    expect(firstIds).toHaveLength(20 * talentRoleKindPageSize);
    expect(firstIds[0]).toBe(id(1));
    expect(firstIds.at(-1)).toBe(id(20 * talentRoleKindPageSize));

    const second = doors(0, [], [], { kindCursor: cursor, roleCount });
    const secondResult = await engine(second).execute({ events: [cronEvent] });
    expect(secondResult.result).toMatchObject({
      roleKinds: {
        lapFinished: true,
        read: 5 * talentRoleKindPageSize + 7,
        rounds: 6,
      },
    });
    const secondIds = recordedRoleIds(second);
    expect(secondIds[0]).toBe(id(20 * talentRoleKindPageSize + 1));
    expect(secondIds.at(-1)).toBe(id(roleCount));
    expect(new Set([...firstIds, ...secondIds]).size).toBe(roleCount);
    expect(cursor).toEqual({ after: 0, laps: 1 });

    const third = doors(0, [], [], { kindCursor: cursor, roleCount });
    await engine(third).execute({ events: [cronEvent] });
    expect(recordedRoleIds(third)[0]).toBe(id(1));
  });

  it("fails the run when a page cannot be written, and the next run goes on from the database's cursor", async () => {
    const cursor: KindCursor = { after: 0, laps: 0 };
    const store = doors(0, [], [], {
      kindCursor: cursor,
      roleCount: 2 * talentRoleKindPageSize + 5,
    });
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
    const retried = doors(0, [], [], {
      kindCursor: cursor,
      roleCount: 2 * talentRoleKindPageSize + 5,
    });
    const result = await engine(retried).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      roleKinds: { lapFinished: true, read: 5, recorded: 5, rounds: 1 },
    });
  });

  it("reports a cursor another run holds as busy, without reading or writing", async () => {
    const store = doors(0, [], [], { roleCount: 3 });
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
    const store = doors(0, [], [], { roleCount: 3 });
    store.loadTalentRoleKindInputs.mockResolvedValueOnce({
      outcome: "invalid_request",
    });
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.error).toBeDefined();
    expect(store.recordTalentRoleKinds).not.toHaveBeenCalled();
  });

  it("answers, logs and stores counts and a Role id only, never a title", async () => {
    const store = doors(0, [], [], { roleCount: 4 });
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

  it("asks for a ranking after the other steps, for each Role that has a reason, until the lap ends", async () => {
    const store = doors(0, [], [], {
      windows: [[watched(id(21)), watched(id(22))], [watched(id(23))]],
    });
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      roleTargets: {
        busy: false,
        lapEnded: true,
        listed: 3,
        requested: 3,
        rounds: 2,
        scanned: 3,
      },
    });
    expect(
      store.requestRoleTargetRanking.mock.calls.map(([command]) => command),
    ).toEqual(
      [id(21), id(22), id(23)].map((roleId) => ({
        correlationId: id(3),
        idempotencyKey: `${roleId}:first:2026-11-30T10`,
        reason: "first",
        roleId,
      })),
    );
    expect(store.walkRoleTargetRankingRoles.mock.calls).toEqual([
      [{ limit: 100 }],
      [{ limit: 100 }],
    ]);
    expect(
      store.advanceRoleTargetRankingWalk.mock.calls.map(([command]) => command),
    ).toEqual([
      {
        expectedAfterRoleId: null,
        finished: false,
        nextAfterRoleId: cursorKey(0),
        scannedCount: 2,
      },
      {
        expectedAfterRoleId: cursorKey(0),
        finished: true,
        nextAfterRoleId: null,
        scannedCount: 1,
      },
    ]);
    expect(
      store.loadTalentRoleKindInputs.mock.invocationCallOrder[0]!,
    ).toBeLessThan(
      store.walkRoleTargetRankingRoles.mock.invocationCallOrder[0]!,
    );
  });

  it("reads the same window again when a round fails after the walk, so no Role in it is skipped", async () => {
    const store = doors(0, [], [], {
      windows: [[watched(id(21)), watched(id(22)), watched(id(23))], []],
    });
    store.requestRoleTargetRanking.mockImplementationOnce(async () => ({
      outcome: "requested",
      requestId: id(80),
    }));
    store.requestRoleTargetRanking.mockImplementationOnce(async () => {
      throw new Error("connection reset");
    });
    const failed = await engine(store).execute({ events: [cronEvent] });
    expect(failed.error).toBeDefined();
    expect(store.walkRoleTargetRankingRoles).toHaveBeenCalledTimes(1);
    expect(store.advanceRoleTargetRankingWalk).not.toHaveBeenCalled();

    store.requestRoleTargetRanking.mockClear();
    const retried = await engine(store).execute({ events: [cronEvent] });
    expect(retried.error).toBeUndefined();
    expect(
      store.requestRoleTargetRanking.mock.calls.map(
        ([command]) => command.roleId,
      ),
    ).toEqual([id(21), id(22), id(23)]);
    expect(
      store.advanceRoleTargetRankingWalk.mock.calls.map(
        ([command]) => command.expectedAfterRoleId,
      ),
    ).toEqual([null, cursorKey(0)]);
    expect(retried.result).toMatchObject({
      roleTargets: { cursorHeld: false, lapEnded: true, requested: 3 },
    });
  });

  it("stops for the run when the cursor was moved or is held by another run", async () => {
    for (const outcome of ["stale", "busy"] as const) {
      const store = doors(0, [], [], {
        windows: [[watched(id(21))], [watched(id(22))]],
      });
      store.advanceRoleTargetRankingWalk.mockResolvedValue({ outcome });
      const result = await engine(store).execute({ events: [cronEvent] });
      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({
        roleTargets: {
          cursorHeld: true,
          lapEnded: false,
          requested: 1,
          rounds: 1,
        },
      });
      expect(store.walkRoleTargetRankingRoles).toHaveBeenCalledTimes(1);
    }
  });

  it("stops after ten windows when the lap does not end, and says so", async () => {
    const store = doors(0, [], [], {
      windows: Array.from({ length: 30 }, (_, index) => [
        watched(id(100 + index)),
      ]),
      windowsEndless: true,
    });
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      roleTargets: { lapEnded: false, rounds: roleTargetWatchRoundsPerSweep },
    });
    expect(store.walkRoleTargetRankingRoles).toHaveBeenCalledTimes(
      roleTargetWatchRoundsPerSweep,
    );
  });

  it("asks for each reason when it holds, and leaves a Role with a pending request and one with no ready brief alone", async () => {
    const fingerprintOf = async (roleId: string) => {
      const brief = await loadTalentRoleBrief(
        {
          readTalentRoleBriefInputs: async () => ({
            inputs: briefInputs(roleId),
            outcome: "found",
          }),
        },
        roleId,
      );
      if (brief.outcome !== "ready") throw new Error("not ready");
      return brief.brief.fingerprint;
    };
    const set = async (
      roleId: string,
      overrides: Record<string, unknown> = {},
    ) => ({
      briefFingerprint: await fingerprintOf(roleId),
      functionKey: "sales" as const,
      listed: [],
      setId: id(60),
      studyId: id(5),
      ...overrides,
    });
    const roles: RoleTargetWatchRole[] = [
      {
        ...watched(id(31)),
        currentSet: await set(id(31), { briefFingerprint: "OLD" }),
      },
      {
        ...watched(id(32)),
        currentSet: await set(id(32)),
        latestStudyId: id(6),
      },
      {
        ...watched(id(33)),
        currentSet: await set(id(33)),
        feedersTracked: true,
      },
      {
        ...watched(id(34)),
        currentSet: await set(id(34)),
        lastRankRequestedAt: "2026-11-30T09:00:00.000Z",
        latestOutcomeProjectedAt: "2026-11-30T09:30:00.000Z",
      },
      {
        ...watched(id(35)),
        currentSet: await set(id(35)),
        latestStudyId: id(5),
      },
      { ...watched(id(36)), pendingRequest: true },
    ];
    const store = doors(0, [], [], { windows: [roles] });
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(
      store.requestRoleTargetRanking.mock.calls.map(([command]) => [
        command.roleId,
        command.reason,
      ]),
    ).toEqual([
      [id(31), "brief_changed"],
      [id(32), "study_completed"],
      [id(33), "feeders_tracked"],
      [id(34), "outcomes_changed"],
    ]);
    expect(result.result).toMatchObject({
      roleTargets: { current: 1, listed: 6, pending: 1, requested: 4 },
    });
    const notReady = doors(0, [], [], { windows: [[watched(id(37))]] });
    notReady.readTalentRoleBriefInputs.mockResolvedValue({
      inputs: { ...briefInputs(id(37)), approved: null },
      outcome: "found",
    });
    const skipped = await engine(notReady).execute({ events: [cronEvent] });
    expect(notReady.requestRoleTargetRanking).not.toHaveBeenCalled();
    expect(skipped.result).toMatchObject({ roleTargets: { notReady: 1 } });
  });

  it("reports a busy walk, fails on a refused one, and logs counts only", async () => {
    const busy = doors(0);
    busy.walkRoleTargetRankingRoles.mockResolvedValue({ outcome: "busy" });
    const result = await engine(busy).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      roleTargets: { busy: true, lapEnded: false, rounds: 1 },
    });
    const refused = doors(0);
    refused.walkRoleTargetRankingRoles.mockResolvedValue({
      outcome: "invalid_request",
    });
    expect(
      (await engine(refused).execute({ events: [cronEvent] })).error,
    ).toBeDefined();
    const store = doors(0, [], [], { windows: [[watched(id(41))]] });
    const run = await engine(store).execute({ events: [cronEvent] });
    assertNoPersonalData("sweep result", run.result);
    assertNoPersonalData("sweep logs", logged);
    const targetLog = logged.find(
      (entry) => entry.message === "talent_intelligence_sweep_role_targets",
    );
    expect(Object.keys(targetLog!.fields).sort()).toEqual([
      "already_pending",
      "brief_changed",
      "current",
      "cursor",
      "feeders_tracked",
      "first",
      "lap_ended",
      "listed",
      "not_ready",
      "openness_changed",
      "openness_checked",
      "outcome",
      "outcomes_changed",
      "pending",
      "refused",
      "role_not_found",
      "round",
      "scanned",
      "study_completed",
    ]);
  });
});
