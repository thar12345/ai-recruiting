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
  "readUnlinkedEmployerCounts" | "relinkPersonEmploymentStints"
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

const briefInputs = (roleId: string): TalentRoleBriefInputs => ({
  approved: {
    locationRules: [],
    mustHaves: [],
    seniorityBand: band,
    source: {
      approvedAt: new Date("2026-11-01T10:00:00.000Z"),
      kind: "role_brain",
      versionId: uuid(40),
      versionNumber: 3,
    },
    targetCompanies: [],
  },
  clientStage: null,
  companyDomain: null,
  companyId: uuid(4),
  companyName: "Client Co",
  functionCorrection: null,
  roleId,
  roleTitle: "Account Executive",
});

/** The key the cursor holds after the nth window, as the fake database keeps it. */
const cursorKey = (index: number) => uuid(500 + index);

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

/** Pages of Roles: each entry is how many Roles the page holds, the last page being the first that is not full. */
function doors(
  relinks: readonly number[],
  groups: readonly UnlinkedEmployerGroup[] = [],
  pages: readonly number[] = [],
  windows: readonly (readonly RoleTargetWatchRole[])[] = [],
  endless = false,
) {
  let index = 0;
  let pageIndex = 0;
  let nextRole = 1;
  /** The window the stored cursor points at: it moves only when a caller advances it from its key. */
  let windowIndex = 0;
  return {
    loadRoleTargetRankingState: vi
      .fn<Doors["loadRoleTargetRankingState"]>()
      .mockResolvedValue({
        current: null,
        outcome: "loaded",
        pendingRequestIds: [],
        retriggersSeen: 0,
        settings: {
          policyVersion: 1,
          policyVersionId: uuid(7),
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
      .mockResolvedValue({ outcome: "requested", requestId: uuid(80) }),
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
      {
        correlationId: () => uuid(3),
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
      "talent_intelligence_sweep_role_targets",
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

  it("asks for a ranking after the other steps, for each Role that has a reason, until the lap ends", async () => {
    const store = doors(
      [],
      [],
      [],
      [[watched(uuid(21)), watched(uuid(22))], [watched(uuid(23))]],
    );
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
      [uuid(21), uuid(22), uuid(23)].map((roleId) => ({
        correlationId: uuid(3),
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
    const store = doors(
      [],
      [],
      [],
      [[watched(uuid(21)), watched(uuid(22)), watched(uuid(23))], []],
    );
    store.requestRoleTargetRanking.mockImplementationOnce(async () => ({
      outcome: "requested",
      requestId: uuid(80),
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
    ).toEqual([uuid(21), uuid(22), uuid(23)]);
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
      const store = doors(
        [],
        [],
        [],
        [[watched(uuid(21))], [watched(uuid(22))]],
      );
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
    const store = doors(
      [],
      [],
      [],
      Array.from({ length: 30 }, (_, index) => [watched(uuid(100 + index))]),
      true,
    );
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
      setId: uuid(60),
      studyId: uuid(5),
      ...overrides,
    });
    const roles: RoleTargetWatchRole[] = [
      {
        ...watched(uuid(31)),
        currentSet: await set(uuid(31), { briefFingerprint: "OLD" }),
      },
      {
        ...watched(uuid(32)),
        currentSet: await set(uuid(32)),
        latestStudyId: uuid(6),
      },
      {
        ...watched(uuid(33)),
        currentSet: await set(uuid(33)),
        feedersTracked: true,
      },
      {
        ...watched(uuid(34)),
        currentSet: await set(uuid(34)),
        lastRankRequestedAt: "2026-11-30T09:00:00.000Z",
        latestOutcomeProjectedAt: "2026-11-30T09:30:00.000Z",
      },
      {
        ...watched(uuid(35)),
        currentSet: await set(uuid(35)),
        latestStudyId: uuid(5),
      },
      { ...watched(uuid(36)), pendingRequest: true },
    ];
    const store = doors([], [], [], [roles]);
    const result = await engine(store).execute({ events: [cronEvent] });
    expect(
      store.requestRoleTargetRanking.mock.calls.map(([command]) => [
        command.roleId,
        command.reason,
      ]),
    ).toEqual([
      [uuid(31), "brief_changed"],
      [uuid(32), "study_completed"],
      [uuid(33), "feeders_tracked"],
      [uuid(34), "outcomes_changed"],
    ]);
    expect(result.result).toMatchObject({
      roleTargets: { current: 1, listed: 6, pending: 1, requested: 4 },
    });
    const notReady = doors([], [], [], [[watched(uuid(37))]]);
    notReady.readTalentRoleBriefInputs.mockResolvedValue({
      inputs: { ...briefInputs(uuid(37)), approved: null },
      outcome: "found",
    });
    const skipped = await engine(notReady).execute({ events: [cronEvent] });
    expect(notReady.requestRoleTargetRanking).not.toHaveBeenCalled();
    expect(skipped.result).toMatchObject({ roleTargets: { notReady: 1 } });
  });

  it("reports a busy walk, fails on a refused one, and logs counts only", async () => {
    const busy = doors([]);
    busy.walkRoleTargetRankingRoles.mockResolvedValue({ outcome: "busy" });
    const result = await engine(busy).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      roleTargets: { busy: true, lapEnded: false, rounds: 1 },
    });
    const refused = doors([]);
    refused.walkRoleTargetRankingRoles.mockResolvedValue({
      outcome: "invalid_request",
    });
    expect(
      (await engine(refused).execute({ events: [cronEvent] })).error,
    ).toBeDefined();
    const store = doors([], [], [], [[watched(uuid(41))]]);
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
