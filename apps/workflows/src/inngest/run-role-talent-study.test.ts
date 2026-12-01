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
  type BeginRoleTalentStudyPortResult,
  type ClaimRoleTalentStudyPortResult,
  type CompleteRoleTalentStudyPortResult,
  type RoleTalentSampleOutcome,
  type RoleTalentStudyWorkerPort,
  type RoleTargetWorkerPort,
  type WalkRoleTalentStudyRolesPortResult,
} from "@provena/application";
import { roleTalentStudyRequestedEventName } from "@provena/contracts";
import {
  roleTalentStudySettingsFromPolicy,
  talentIntelligencePolicyDefaults,
  type RoleTalentSampleJob,
  type RoleTalentSampleProfile,
  type TalentRoleBriefInputs,
} from "@provena/domain";
import { assertNoPersonalData, FakeRoleTalentSample } from "@provena/testkit";

import {
  createRunRoleTalentStudy,
  roleTalentStudySchedule,
} from "./run-role-talent-study";

type Store = Parameters<typeof createRunRoleTalentStudy>[1];

const correlation = "00000000-0000-4000-8000-000000000a26";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roleId = id(1);
const now = new Date("2026-11-30T10:26:00.000Z");
const settings = roleTalentStudySettingsFromPolicy(
  talentIntelligencePolicyDefaults,
);

const briefInputs: TalentRoleBriefInputs = {
  approved: {
    locationRules: [],
    mustHaves: [],
    seniorityBand: {
      levelMax: "lead",
      levelMin: "senior",
      yearsMax: 12,
      yearsMin: 5,
    },
    source: {
      approvedAt: new Date("2026-11-01T10:00:00.000Z"),
      kind: "role_brain",
      versionId: id(40),
      versionNumber: 3,
    },
    targetCompanies: [],
  },
  clientStage: {
    fundingTotalUsd: null,
    growthBasisPoints: null,
    headcount: 100,
    latestRound: null,
    latestRoundOn: null,
    source: "member",
  },
  companyDomain: "client.example",
  companyId: id(4),
  companyName: "Client Co",
  functionCorrection: null,
  roleId,
  roleTitle: "Account Executive",
};

const briefSource = {
  readTalentRoleBriefInputs: vi.fn(async () => ({
    inputs: briefInputs,
    outcome: "found" as const,
  })),
};

async function fingerprint(): Promise<string> {
  const brief = await loadTalentRoleBrief(briefSource, roleId);
  if (brief.outcome !== "ready") throw new Error("not ready");
  return brief.brief.fingerprint;
}

const job = (
  overrides: Partial<RoleTalentSampleJob> = {},
): RoleTalentSampleJob => ({
  companyName: "Canary Works",
  crustCompanyId: "1001",
  end: null,
  functionLabel: "Sales",
  seniorityLabel: "Senior",
  start: { precision: "month", value: "2024-03" },
  title: "Account Executive",
  ...overrides,
});

const sampledProfiles: readonly RoleTalentSampleProfile[] = [
  {
    current: [job()],
    normalizedTitle: "Account Executive",
    past: [
      job({
        companyName: "Epsilon Canary Labs",
        crustCompanyId: null,
        end: { precision: "month", value: "2022-01" },
        start: { precision: "month", value: "2020-01" },
      }),
    ],
  },
];

const accepted: RoleTalentSampleOutcome = {
  creditsUsedMilli: 5000,
  droppedRows: 0,
  outcome: "accepted",
  poolEstimate: null,
  profiles: sampledProfiles,
};

const claimed = (
  n: number,
  fingerprintValue: string,
  overrides: Partial<{ peerTrackingCount: number }> = {},
): ClaimRoleTalentStudyPortResult => ({
  briefFingerprint: fingerprintValue,
  interruptedCount: 0,
  outcome: "claimed",
  policyVersion: 1,
  roleId,
  settings: { ...settings, ...overrides },
  studyId: id(n),
});
const empty = (interruptedCount = 0): ClaimRoleTalentStudyPortResult => ({
  interruptedCount,
  outcome: "empty",
});
const listed = (
  roleIds: readonly string[],
  finished: boolean,
): WalkRoleTalentStudyRolesPortResult => ({
  finished,
  outcome: "listed",
  roleIds,
  scannedCount: roleIds.length,
});
const admitted: BeginRoleTalentStudyPortResult = {
  crustCompanyIds: ["1001", "1002"],
  outcome: "admitted",
  sampleLimit: 300,
  settings,
};
const recorded = (
  status: "completed" | "thin" | "failed",
): CompleteRoleTalentStudyPortResult => ({
  outcome: "recorded",
  resultCode: status === "failed" ? "provider_failed" : null,
  status,
});

type Scenario = Readonly<{
  claims: readonly ClaimRoleTalentStudyPortResult[];
  walks?: readonly WalkRoleTalentStudyRolesPortResult[];
  begins?: readonly BeginRoleTalentStudyPortResult[];
  completes?: readonly (CompleteRoleTalentStudyPortResult | Error)[];
  companies?: readonly { outcome: "unreadable" | "invalid_request" | "read" }[];
  trackingAnswers?: readonly ("queued" | "limit_reached")[];
}>;

function store(scenario: Scenario) {
  let claim = 0;
  let walk = 0;
  let begin = 0;
  let complete = 0;
  let tracking = 0;
  let companies = 0;
  const doors = {
    beginRoleTalentStudy: vi
      .fn<RoleTalentStudyWorkerPort["beginRoleTalentStudy"]>()
      .mockImplementation(async () => {
        const next = scenario.begins?.[begin] ?? admitted;
        begin += 1;
        return next;
      }),
    claimRoleTalentStudy: vi
      .fn<RoleTalentStudyWorkerPort["claimRoleTalentStudy"]>()
      .mockImplementation(async () => {
        const next = scenario.claims[claim] ?? empty();
        claim += 1;
        return next;
      }),
    completeRoleTalentStudy: vi
      .fn<RoleTalentStudyWorkerPort["completeRoleTalentStudy"]>()
      .mockImplementation(async () => {
        const next = scenario.completes?.[complete] ?? recorded("completed");
        complete += 1;
        if (next instanceof Error) throw next;
        return next;
      }),
    endRoleTalentStudy: vi
      .fn<RoleTalentStudyWorkerPort["endRoleTalentStudy"]>()
      .mockResolvedValue({ outcome: "ended" }),
    loadMarketCompanyAsOfHistories: vi.fn(async () => ({
      histories: [],
      outcome: "loaded" as const,
      policyVersion: 1,
      settings: {
        earlyJoinerBeforeStageRank: 5,
        earlyJoinerHeadcountUnder: 50,
        headcountToleranceMonths: 3,
      },
    })),
    readRoleTalentStudyCompanies: vi
      .fn<RoleTalentStudyWorkerPort["readRoleTalentStudyCompanies"]>()
      .mockImplementation(async () => {
        const next = scenario.companies?.[companies];
        companies += 1;
        if (next !== undefined && next.outcome !== "read") {
          return { outcome: next.outcome };
        }
        return {
          companies: {
            candidates: [1, 2].map((n) => ({
              crustCompanyId: String(1000 + n),
              headcount: 100,
              industryKeys: ["software"],
              marketCompanyId: id(100 + n),
              trackingStatus: "tracked" as const,
            })),
            candidatesTruncated: false,
            client: {
              crustCompanyId: "9000",
              headcount: 100,
              industryKeys: ["software"],
              marketCompanyId: id(190),
              trackingStatus: "tracked" as const,
            },
            named: [],
            unresolvedNamedCount: 0,
          },
          outcome: "read",
        };
      }),
    readRoleTalentStudyFeederPeers: vi
      .fn<RoleTalentStudyWorkerPort["readRoleTalentStudyFeederPeers"]>()
      .mockResolvedValue({
        outcome: "read",
        peers: [
          { companyName: "Peer One", providerCompanyId: "7001" },
          { companyName: "Peer Two", providerCompanyId: "7002" },
        ],
      }),
    readTalentRoleBriefInputs: briefSource.readTalentRoleBriefInputs,
    requestMarketCompanyPeerTracking: vi.fn(async () => {
      const outcome = scenario.trackingAnswers?.[tracking] ?? "queued";
      tracking += 1;
      return outcome === "limit_reached"
        ? ({ outcome } as never)
        : ({
            marketCompanyId: null,
            outcome,
            requestId: id(900 + tracking),
            wasReplayed: false,
          } as never);
    }),
    requestRoleTargetRanking: vi
      .fn<RoleTargetWorkerPort["requestRoleTargetRanking"]>()
      .mockResolvedValue({ outcome: "requested", requestId: id(950) }),
    requestRoleTalentStudy: vi
      .fn<RoleTalentStudyWorkerPort["requestRoleTalentStudy"]>()
      .mockResolvedValue({
        outcome: "requested",
        reason: "first",
        studyId: id(2),
      }),
    walkRoleTalentStudyRoles: vi
      .fn<RoleTalentStudyWorkerPort["walkRoleTalentStudyRoles"]>()
      .mockImplementation(async () => {
        const next = scenario.walks?.[walk] ?? listed([], true);
        walk += 1;
        return next;
      }),
  };
  return doors satisfies Store;
}

function workflow(
  doors: Store,
  provider: FakeRoleTalentSample,
  available = true,
  sleeps: readonly string[] = [],
) {
  const fn = createRunRoleTalentStudy(
    new Inngest({ id: "run-role-talent-study-test", isDev: true }),
    doors,
    provider,
    available,
    { correlationId: () => correlation, now: () => now },
  );
  // The engine does not resolve a sleep on its own, so each sleep a test reaches is mocked as a step that
  // completes at once.
  return new InngestTestEngine({
    function: fn,
    steps: sleeps.map((stepId) => ({ handler: () => undefined, id: stepId })),
  });
}

const cronEvent = { data: {}, name: "inngest/scheduled.timer" };
const requestEvent = (studyNumber: number) => ({
  data: {
    candidacyId: null,
    causationId: null,
    companyId: id(4),
    correlationId: correlation,
    outboxEventId: id(700),
    recordId: id(studyNumber),
    roleId,
    schemaVersion: 1,
  },
  name: roleTalentStudyRequestedEventName,
});

beforeEach(() => {
  logged.length = 0;
});

describe("run role talent studies", () => {
  it("declares one run at a time, three crash retries, no failure handler, the request event and an hourly cron at minute 26 UTC", () => {
    const fn = createRunRoleTalentStudy(
      new Inngest({ id: "run-role-talent-study-test", isDev: true }),
      store({ claims: [] }),
      new FakeRoleTalentSample(),
      true,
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
    expect(options.id).toBe("run-role-talent-study-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([{ limit: 1 }]);
    expect(options.onFailure).toBeUndefined();
    expect(
      options.triggers.map((trigger) => trigger.event ?? trigger.cron),
    ).toEqual([
      "provena/role-talent-study.requested.v1",
      "CRON_TZ=UTC 26 * * * *",
    ]);
    expect(roleTalentStudySchedule).toBe("CRON_TZ=UTC 26 * * * *");
  });

  it("calls no door without the gate and the Crustdata key", async () => {
    const doors = store({ claims: [claimed(2, "x")] });
    const provider = new FakeRoleTalentSample();
    const result = await workflow(doors, provider, false).execute({
      events: [cronEvent],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "configuration_unavailable",
      rounds: 0,
      stopReason: "configuration_unavailable",
    });
    for (const door of Object.values(doors)) {
      expect(door).not.toHaveBeenCalled();
    }
    expect(provider.calls).toEqual([]);
    expect(Object.keys(result.state)).toHaveLength(1);
  });

  it("sweeps the Roles, runs the study the sweep asked for, tracks its feeders and ends when nothing is left, with counts only", async () => {
    const fp = await fingerprint();
    const doors = store({
      claims: [claimed(2, fp, { peerTrackingCount: 2 }), empty(1)],
      walks: [listed([roleId], true)],
    });
    const provider = new FakeRoleTalentSample({ outcomes: [accepted] });
    const result = await workflow(doors, provider).execute({
      events: [cronEvent],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "done",
      rounds: 2,
      stopReason: "nothing_left",
      studies: {
        completed: 1,
        failed: 0,
        interrupted: 1,
        peersQueued: 2,
        peersRead: 2,
        studiesRan: 1,
      },
      sweep: { listed: 1, requested: 1, scanned: 1 },
    });
    expect(doors.walkRoleTalentStudyRoles).toHaveBeenCalledTimes(1);
    expect(doors.requestRoleTalentStudy).toHaveBeenCalledWith({
      briefFingerprint: fp,
      correlationId: correlation,
      idempotencyKey: `${roleId}:${fp}:2026-11-30`,
      roleId,
    });
    expect(provider.calls).toHaveLength(1);
    expect(doors.claimRoleTalentStudy.mock.calls).toEqual([
      [{ excludedStudyIds: [], studyId: null }],
      [{ excludedStudyIds: [id(2)], studyId: null }],
    ]);
    expect(doors.readRoleTalentStudyFeederPeers).toHaveBeenCalledWith({
      limit: 2,
      studyId: id(2),
    });
    expect(doors.requestMarketCompanyPeerTracking).toHaveBeenCalledTimes(2);
    expect(doors.requestRoleTargetRanking).toHaveBeenCalledTimes(1);
    expect(doors.requestRoleTargetRanking).toHaveBeenCalledWith({
      correlationId: correlation,
      idempotencyKey: `study:${id(2)}`,
      reason: "study_completed",
      roleId,
    });
    expect(logged.map((entry) => entry.message)).toEqual([
      "role_talent_study_sweep",
      "role_talent_study_step",
      "role_talent_study_ranking_request",
      "role_talent_study_peers",
      "role_talent_study_step",
    ]);
    assertNoPersonalData("role study result", result.result);
    assertNoPersonalData("role study logs", logged);
    const everything = JSON.stringify([result.state, result.result, logged]);
    expect(everything).not.toContain("Canary");
    expect(everything).not.toContain("Peer One");
  });

  it("runs a Member's request without the sweep and claims the study the event names first", async () => {
    const fp = await fingerprint();
    const doors = store({
      claims: [claimed(5, fp, { peerTrackingCount: 0 }), empty()],
    });
    const provider = new FakeRoleTalentSample({ outcomes: [accepted] });
    const result = await workflow(doors, provider).execute({
      events: [requestEvent(5)],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "done",
      rounds: 2,
      studies: { completed: 1, peersRead: 0 },
      sweep: { scanned: 0 },
    });
    expect(doors.walkRoleTalentStudyRoles).not.toHaveBeenCalled();
    expect(doors.requestRoleTalentStudy).not.toHaveBeenCalled();
    expect(doors.claimRoleTalentStudy.mock.calls).toEqual([
      [{ excludedStudyIds: [], studyId: id(5) }],
      [{ excludedStudyIds: [id(5)], studyId: null }],
    ]);
    expect(doors.readRoleTalentStudyFeederPeers).not.toHaveBeenCalled();
  });

  it("walks up to ten windows when the lap does not end, and one when another run holds the walk", async () => {
    const endless = store({
      claims: [],
      walks: Array.from({ length: 12 }, () => listed([], false)),
    });
    await workflow(endless, new FakeRoleTalentSample()).execute({
      events: [cronEvent],
    });
    expect(endless.walkRoleTalentStudyRoles).toHaveBeenCalledTimes(10);

    const busy = store({ claims: [], walks: [{ outcome: "busy" }] });
    const result = await workflow(busy, new FakeRoleTalentSample()).execute({
      events: [cronEvent],
    });
    expect(busy.walkRoleTalentStudyRoles).toHaveBeenCalledTimes(1);
    expect(result.result).toMatchObject({ outcome: "done" });
  });

  it.each(["cap_reached", "daily_limit_reached"] as const)(
    "stops the run on %s with no call and leaves the study queued",
    async (outcome) => {
      const fp = await fingerprint();
      const doors = store({
        begins: [{ outcome }],
        claims: [claimed(2, fp), claimed(3, fp)],
      });
      const provider = new FakeRoleTalentSample();
      const result = await workflow(doors, provider).execute({
        events: [requestEvent(2)],
      });
      expect(result.result).toMatchObject({
        outcome: "stopped",
        rounds: 1,
        stopReason: outcome,
      });
      expect(provider.calls).toEqual([]);
      expect(doors.completeRoleTalentStudy).not.toHaveBeenCalled();
      expect(doors.claimRoleTalentStudy).toHaveBeenCalledTimes(1);
    },
  );

  it("waits for the Crustdata pacing without using up the studies a run may work", async () => {
    const fp = await fingerprint();
    const waits = 10;
    const waiting: BeginRoleTalentStudyPortResult = {
      nextEligibleAt: new Date("2026-11-30T10:27:00.000Z"),
      outcome: "waiting",
    };
    const doors = store({
      begins: Array.from({ length: waits }, () => waiting),
      claims: Array.from({ length: waits + 1 }, () => claimed(2, fp)),
    });
    const provider = new FakeRoleTalentSample({ outcomes: [accepted] });
    const result = await workflow(
      doors,
      provider,
      true,
      Array.from({ length: waits }, (_, n) => `wait-for-crustdata-pacing-${n}`),
    ).execute({ events: [requestEvent(2)] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "done",
      rounds: 2,
      studies: { studiesRan: 1 },
    });
    expect(provider.calls).toHaveLength(1);
    // The same study is claimed again after each wait.
    expect(
      doors.claimRoleTalentStudy.mock.calls
        .slice(0, waits + 1)
        .every(([command]) => command.studyId === id(2)),
    ).toBe(true);
  });

  it("stops after too many waits instead of sleeping on", async () => {
    const fp = await fingerprint();
    const waiting: BeginRoleTalentStudyPortResult = {
      nextEligibleAt: new Date("2026-11-30T10:27:00.000Z"),
      outcome: "waiting",
    };
    const doors = store({
      begins: Array.from({ length: 12 }, () => waiting),
      claims: Array.from({ length: 12 }, () => claimed(2, fp)),
    });
    const provider = new FakeRoleTalentSample();
    const result = await workflow(
      doors,
      provider,
      true,
      Array.from({ length: 10 }, (_, n) => `wait-for-crustdata-pacing-${n}`),
    ).execute({ events: [requestEvent(2)] });
    expect(result.result).toMatchObject({
      outcome: "stopped",
      rounds: 0,
      stopReason: "sleep_limit",
    });
    expect(provider.calls).toEqual([]);
  });

  it("works at most ten studies in a run and says so", async () => {
    const fp = await fingerprint();
    const doors = store({
      claims: Array.from({ length: 12 }, (_, n) =>
        claimed(20 + n, fp, { peerTrackingCount: 0 }),
      ),
      completes: Array.from({ length: 12 }, () => recorded("thin")),
    });
    const provider = new FakeRoleTalentSample({
      outcomes: Array.from({ length: 12 }, () => accepted),
    });
    const result = await workflow(doors, provider).execute({
      events: [requestEvent(20)],
    });
    expect(result.result).toMatchObject({
      outcome: "stopped",
      rounds: 10,
      stopReason: "round_limit",
      studies: { studiesRan: 10, thin: 10 },
    });
    expect(provider.calls).toHaveLength(10);
  });

  it("keeps a failed study as a count and asks for no peers", async () => {
    const fp = await fingerprint();
    const doors = store({
      claims: [claimed(2, fp, { peerTrackingCount: 5 }), empty()],
      completes: [recorded("failed")],
    });
    const provider = new FakeRoleTalentSample({
      outcomes: [
        {
          creditsUsedMilli: 0,
          errorCode: "provider_unavailable",
          outcome: "failed",
        } as RoleTalentSampleOutcome,
      ],
    });
    const result = await workflow(doors, provider).execute({
      events: [requestEvent(2)],
    });
    expect(result.result).toMatchObject({
      outcome: "done",
      studies: { completed: 0, failed: 1, peersRead: 0 },
    });
    expect(doors.readRoleTalentStudyFeederPeers).not.toHaveBeenCalled();
    expect(doors.requestRoleTargetRanking).not.toHaveBeenCalled();
  });

  it("asks for a ranking after a thin study too, once for each study", async () => {
    const fp = await fingerprint();
    const doors = store({
      claims: [claimed(2, fp, { peerTrackingCount: 0 }), empty()],
      completes: [recorded("thin")],
    });
    const result = await workflow(
      doors,
      new FakeRoleTalentSample({ outcomes: [accepted] }),
    ).execute({ events: [requestEvent(2)] });
    expect(result.error).toBeUndefined();
    expect(doors.requestRoleTargetRanking).toHaveBeenCalledTimes(1);
    expect(doors.requestRoleTargetRanking).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: `study:${id(2)}`,
        reason: "study_completed",
      }),
    );
  });

  it("stops asking for peers at the tracking door's own limit", async () => {
    const fp = await fingerprint();
    const doors = store({
      claims: [claimed(2, fp, { peerTrackingCount: 2 }), empty()],
      trackingAnswers: ["queued", "limit_reached"],
    });
    const result = await workflow(
      doors,
      new FakeRoleTalentSample({ outcomes: [accepted] }),
    ).execute({ events: [requestEvent(2)] });
    expect(result.result).toMatchObject({
      studies: { peersLimitReached: 1, peersQueued: 1, peersRead: 2 },
    });
    expect(doors.requestMarketCompanyPeerTracking).toHaveBeenCalledTimes(2);
  });

  it("ends a study whose companies cannot be used and goes on to the next, so one study never starves the queue", async () => {
    const fp = await fingerprint();
    const doors = store({
      claims: [
        claimed(2, fp, { peerTrackingCount: 0 }),
        claimed(3, fp, { peerTrackingCount: 0 }),
        empty(),
      ],
      companies: [{ outcome: "unreadable" }, { outcome: "read" }],
    });
    const provider = new FakeRoleTalentSample({ outcomes: [accepted] });
    const result = await workflow(doors, provider).execute({
      events: [requestEvent(2)],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "done",
      studies: { completed: 1, studiesEnded: 1, studiesRan: 1 },
    });
    expect(doors.endRoleTalentStudy).toHaveBeenCalledTimes(1);
    expect(doors.endRoleTalentStudy).toHaveBeenCalledWith({
      resultCode: "companies_unreadable",
      studyId: id(2),
    });
    expect(doors.beginRoleTalentStudy).toHaveBeenCalledTimes(1);
    expect(doors.beginRoleTalentStudy.mock.calls[0]![0].studyId).toBe(id(3));
    expect(provider.calls).toHaveLength(1);
    // The study that could not be read is left out of the next claim, whatever the database says.
    expect(doors.claimRoleTalentStudy.mock.calls[1]).toEqual([
      { excludedStudyIds: [id(2)], studyId: null },
    ]);
  });

  it("leaves a study sampling when its settlement fails after the paid call, and the retry sends nothing", async () => {
    const fp = await fingerprint();
    const unavailable = new Error("database unavailable");
    // The database does not offer a sampling study to a claim, so the retry finds nothing to run.
    const doors = store({
      claims: [claimed(2, fp, { peerTrackingCount: 0 }), empty()],
      completes: [unavailable],
    });
    const provider = new FakeRoleTalentSample({ outcomes: [accepted] });
    const first = await workflow(doors, provider).execute({
      events: [requestEvent(2)],
    });
    expect(first.error).toBeDefined();
    expect(provider.calls).toHaveLength(1);
    expect(doors.beginRoleTalentStudy).toHaveBeenCalledTimes(1);
    expect(doors.completeRoleTalentStudy).toHaveBeenCalledTimes(1);
    // Nothing else settles or ends the study: it stays sampling for the claim that interrupts it.
    expect(doors.endRoleTalentStudy).not.toHaveBeenCalled();

    const retried = await workflow(doors, provider).execute({
      events: [requestEvent(2)],
    });
    expect(retried.error).toBeUndefined();
    expect(retried.result).toMatchObject({ outcome: "done" });
    expect(provider.calls).toHaveLength(1);
    expect(doors.beginRoleTalentStudy).toHaveBeenCalledTimes(1);
    expect(doors.completeRoleTalentStudy).toHaveBeenCalledTimes(1);
  });

  it("ends the run after an account-level provider stop", async () => {
    const fp = await fingerprint();
    const doors = store({
      claims: [claimed(2, fp), claimed(3, fp)],
      completes: [recorded("failed")],
    });
    const provider = new FakeRoleTalentSample({
      outcomes: [
        {
          creditsUsedMilli: 0,
          errorCode: "provider_credits_exhausted",
          outcome: "failed",
        } as RoleTalentSampleOutcome,
      ],
    });
    const result = await workflow(doors, provider).execute({
      events: [requestEvent(2)],
    });
    expect(result.result).toMatchObject({
      outcome: "stopped",
      stopReason: "provider_credits_exhausted",
    });
    expect(provider.calls).toHaveLength(1);
    expect(doors.claimRoleTalentStudy).toHaveBeenCalledTimes(1);
  });
});
