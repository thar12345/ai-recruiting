import { describe, expect, it, vi } from "vitest";

import { sourcingSeniorityVocabulary } from "@provena/contracts";
import {
  findPersonalDataMatches,
  roleTalentStudySeniorityLabels,
  roleTalentStudySettingsFromPolicy,
  talentIntelligencePolicyDefaults,
  talentSeniorityCrustdataLabels,
  type MarketCompanyAsOfHistory,
  type RoleTalentCompaniesRead,
  type RoleTalentCompanyCandidate,
  type RoleTalentSampleJob,
  type RoleTalentSampleProfile,
  type TalentRoleBriefInputs,
} from "@provena/domain";

import {
  loadRoleTalentStudy,
  loadRoleTalentStudyForMember,
  requestDueRoleTalentStudies,
  requestRoleTalentStudyForMember,
  runRoleTalentStudyStep,
  trackRoleTalentStudyFeeders,
  type BeginRoleTalentStudyCommand,
  type BeginRoleTalentStudyPortResult,
  type ClaimRoleTalentStudyPortResult,
  type CompleteRoleTalentStudyCommand,
  type CompleteRoleTalentStudyPortResult,
  type RoleTalentSampleOutcome,
  type RoleTalentStudyStepDependencies,
  type RoleTalentStudyView,
  type TalentRoleBriefSource,
} from "../../src/index.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roleId = uuid(1);
const studyId = uuid(2);
const correlationId = uuid(3);
const actor = {
  actorAuthUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  actorMemberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const settings = roleTalentStudySettingsFromPolicy(
  talentIntelligencePolicyDefaults,
);
const now = new Date("2026-11-30T10:00:00.000Z");

function briefInputs(
  overrides: Partial<TalentRoleBriefInputs> = {},
): TalentRoleBriefInputs {
  return {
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
        versionId: uuid(40),
        versionNumber: 3,
      },
      targetCompanies: [
        { key: "target_company:0", text: "Acme Robotics" },
        { key: "target_company:1", text: "   " },
      ],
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
    companyId: uuid(4),
    companyName: "Client Co",
    functionCorrection: null,
    roleId,
    roleTitle: "Account Executive",
    ...overrides,
  };
}

const found = (inputs: TalentRoleBriefInputs) =>
  ({ inputs, outcome: "found" }) as const;

function source(
  read: Awaited<ReturnType<TalentRoleBriefSource["readTalentRoleBriefInputs"]>>,
): TalentRoleBriefSource {
  return { readTalentRoleBriefInputs: vi.fn(async () => read) };
}

async function fingerprintOf(inputs = briefInputs()): Promise<string> {
  const { loadTalentRoleBrief } = await import("../../src/index.ts");
  const result = await loadTalentRoleBrief(source(found(inputs)), roleId);
  if (result.outcome !== "ready") throw new Error("not ready");
  return result.brief.fingerprint;
}

function candidate(
  n: number,
  overrides: Partial<RoleTalentCompanyCandidate> = {},
): RoleTalentCompanyCandidate {
  return {
    crustCompanyId: String(1000 + n),
    headcount: 100,
    industryKeys: ["software"],
    marketCompanyId: uuid(100 + n),
    trackingStatus: "tracked",
    ...overrides,
  };
}

const companiesRead = (count: number): RoleTalentCompaniesRead => ({
  candidates: Array.from({ length: count }, (_, index) => candidate(index + 1)),
  candidatesTruncated: false,
  client: candidate(90, { crustCompanyId: "9000" }),
  named: [],
  unresolvedNamedCount: 0,
});

const job = (
  overrides: Partial<RoleTalentSampleJob> = {},
): RoleTalentSampleJob => ({
  companyName: "Alpha Works",
  crustCompanyId: "1001",
  end: null,
  functionLabel: "Sales",
  seniorityLabel: "Senior",
  start: { precision: "month", value: "2024-03" },
  title: "Account Executive",
  ...overrides,
});

const month = (value: string) => ({ precision: "month", value }) as const;

function profiles(): readonly RoleTalentSampleProfile[] {
  return [
    {
      current: [job()],
      normalizedTitle: "Account Executive",
      past: [
        job({
          companyName: "Gamma",
          crustCompanyId: "2001",
          end: month("2022-01"),
          start: month("2020-01"),
        }),
        job({ companyName: "Epsilon Labs", crustCompanyId: null }),
      ],
    },
    {
      current: [job({ crustCompanyId: "1002", companyName: "Beta" })],
      normalizedTitle: null,
      past: [
        job({
          companyName: "Gamma",
          crustCompanyId: "2001",
          end: month("2021-07"),
          start: month("2020-01"),
        }),
      ],
    },
    {
      current: [job({ crustCompanyId: "1003", functionLabel: "Engineering" })],
      normalizedTitle: null,
      past: [],
    },
    {
      current: [job({ crustCompanyId: "1003", companyName: "Delta" })],
      normalizedTitle: null,
      past: [
        job({
          companyName: "Gamma",
          crustCompanyId: "2001",
          end: month("2021-01"),
          start: month("2020-01"),
        }),
      ],
    },
  ];
}

type Settled = CompleteRoleTalentStudyCommand;

function harness(
  options: {
    inputs?: ReturnType<typeof found> | { outcome: "role_not_found" };
    claim?:
      | Partial<Extract<ClaimRoleTalentStudyPortResult, { outcome: "claimed" }>>
      | ClaimRoleTalentStudyPortResult;
    companies?:
      | RoleTalentCompaniesRead
      | { outcome: "not_found" | "unreadable" | "invalid_request" };
    begin?: BeginRoleTalentStudyPortResult;
    sampled?: RoleTalentSampleOutcome | (() => never);
    fingerprint?: string;
    complete?: CompleteRoleTalentStudyPortResult[];
    histories?: readonly MarketCompanyAsOfHistory[];
  } = {},
) {
  const settled: Settled[] = [];
  const completeAnswers = [...(options.complete ?? [])];
  const doors = {
    beginRoleTalentStudy: vi.fn<
      (
        command: BeginRoleTalentStudyCommand,
      ) => Promise<BeginRoleTalentStudyPortResult>
    >(
      async () =>
        options.begin ?? {
          crustCompanyIds: ["1001", "1002", "1003"],
          outcome: "admitted",
          sampleLimit: 300,
          settings,
        },
    ),
    claimRoleTalentStudy: vi.fn(
      async (): Promise<ClaimRoleTalentStudyPortResult> =>
        options.claim !== undefined && "outcome" in options.claim
          ? (options.claim as ClaimRoleTalentStudyPortResult)
          : {
              briefFingerprint: options.fingerprint ?? "",
              interruptedCount: 0,
              outcome: "claimed",
              policyVersion: 1,
              roleId,
              settings,
              studyId,
              ...options.claim,
            },
    ),
    completeRoleTalentStudy: vi.fn(
      async (
        command: CompleteRoleTalentStudyCommand,
      ): Promise<CompleteRoleTalentStudyPortResult> => {
        settled.push(command);
        return (
          completeAnswers.shift() ??
          (command.answer === "refused" || command.answer === "not_sent"
            ? { outcome: "released", resultCode: null, status: "queued" }
            : command.answer === "sampled"
              ? {
                  outcome: "recorded",
                  resultCode: null,
                  status: command.result.sampleSize < 30 ? "thin" : "completed",
                }
              : {
                  outcome: "recorded",
                  resultCode: "provider_failed",
                  status: "failed",
                })
        );
      },
    ),
    endRoleTalentStudy: vi.fn(async () => ({ outcome: "ended" as const })),
    readRoleTalentStudyCompanies: vi.fn(async () =>
      options.companies !== undefined && "outcome" in options.companies
        ? options.companies
        : {
            companies: options.companies ?? companiesRead(12),
            outcome: "read" as const,
          },
    ),
  };
  const sample = vi.fn(async () => {
    if (typeof options.sampled === "function") return options.sampled();
    return (
      options.sampled ??
      ({
        creditsUsedMilli: 5000,
        droppedRows: 1,
        outcome: "accepted",
        poolEstimate: 4200,
        profiles: profiles(),
      } satisfies RoleTalentSampleOutcome)
    );
  });
  const asOf = {
    loadMarketCompanyAsOfHistories: vi.fn(
      async (command: { pairs: readonly { marketCompanyId: string }[] }) => ({
        histories: (
          options.histories ?? [
            {
              fundingStoredOn: "2025-01-01",
              functionMonths: [],
              headcountPoints: [
                { headcount: 20, observedOn: "2024-01-01", provider: "crust" },
              ],
              listedOn: null,
              marketCompanyId: uuid(101),
              rounds: [],
              trackingStatus: "tracked",
            },
            {
              fundingStoredOn: null,
              functionMonths: [],
              headcountPoints: [],
              listedOn: null,
              marketCompanyId: uuid(102),
              rounds: [],
              trackingStatus: "untracked",
            },
            {
              fundingStoredOn: null,
              functionMonths: [],
              headcountPoints: [],
              listedOn: null,
              marketCompanyId: uuid(103),
              rounds: [],
              trackingStatus: "untracked",
            },
          ]
        ).filter((history) =>
          command.pairs.some(
            (pair) => pair.marketCompanyId === history.marketCompanyId,
          ),
        ),
        outcome: "loaded" as const,
        policyVersion: 1,
        settings: {
          earlyJoinerBeforeStageRank: 5,
          earlyJoinerHeadcountUnder: 50,
          headcountToleranceMonths: 3,
        },
      }),
    ),
  };
  const dependencies = async (): Promise<RoleTalentStudyStepDependencies> => {
    const inputs = options.inputs ?? found(briefInputs());
    return {
      asOf: asOf as never,
      briefSource: source(inputs),
      doors,
      now: () => now,
      provider: { sample },
    };
  };
  return { asOf, dependencies, doors, sample, settled };
}

async function run(
  h: ReturnType<typeof harness>,
  command: Partial<{
    studyId: string | null;
    excludedStudyIds: readonly string[];
  }> = {},
) {
  return runRoleTalentStudyStep(await h.dependencies(), {
    correlationId,
    excludedStudyIds: [],
    studyId: null,
    ...command,
  });
}

describe("the seniority labels", () => {
  it("are held to the provider's vocabulary", () => {
    const labels = new Set<string>(sourcingSeniorityVocabulary);
    const used = new Set(Object.values(talentSeniorityCrustdataLabels).flat());
    for (const label of used) expect(labels.has(label)).toBe(true);
    expect([...labels].filter((label) => !used.has(label))).toEqual([
      "Strategic",
    ]);
    expect(roleTalentStudySeniorityLabels("junior", "executive")).toEqual(
      [...used].sort(),
    );
  });
});

describe("requestRoleTalentStudyForMember", () => {
  const command = { correlationId, idempotencyKey: "k1", roleId };
  function port(inputs: TalentRoleBriefInputs | null, requested = "requested") {
    return {
      readTalentRoleBriefInputsForMember: vi.fn(async () =>
        inputs === null
          ? ({ outcome: "role_not_found" } as const)
          : ({ correctionLockVersion: 0, inputs, outcome: "found" } as const),
      ),
      requestRoleTalentStudyForMember: vi.fn(async () => ({
        outcome: requested as "requested",
        reason: "member" as const,
        studyId,
      })),
    };
  }

  it("asks the door for the fingerprint of the brief it just read", async () => {
    const p = port(briefInputs());
    const result = await requestRoleTalentStudyForMember(p, actor, command);
    expect(result.outcome).toBe("requested");
    expect(p.requestRoleTalentStudyForMember).toHaveBeenCalledWith({
      ...actor,
      briefFingerprint: await fingerprintOf(),
      correlationId,
      idempotencyKey: "k1",
      roleId,
    });
  });

  it("makes no door call when the brief is not ready or the function has no label", async () => {
    const notReady = port(briefInputs({ approved: null }));
    expect(
      await requestRoleTalentStudyForMember(notReady, actor, command),
    ).toEqual({
      missing: ["approved_role_brain", "seniority_band"],
      outcome: "brief_not_ready",
    });
    expect(notReady.requestRoleTalentStudyForMember).not.toHaveBeenCalled();
    const other = port(briefInputs({ functionCorrection: "other" }));
    expect(
      await requestRoleTalentStudyForMember(other, actor, command),
    ).toEqual({
      outcome: "function_not_sampleable",
    });
    expect(other.requestRoleTalentStudyForMember).not.toHaveBeenCalled();
  });

  it("passes an unknown Role and a refused actor on, and refuses a malformed request without a read", async () => {
    expect(
      (await requestRoleTalentStudyForMember(port(null), actor, command))
        .outcome,
    ).toBe("role_not_found");
    const refused = {
      readTalentRoleBriefInputsForMember: vi.fn(async () => ({
        outcome: "actor_forbidden" as const,
      })),
      requestRoleTalentStudyForMember: vi.fn(),
    };
    expect(
      (await requestRoleTalentStudyForMember(refused, actor, command)).outcome,
    ).toBe("actor_forbidden");
    for (const bad of [
      { ...command, roleId: "nope" },
      { ...command, correlationId: "nope" },
      { ...command, idempotencyKey: "" },
      { ...command, idempotencyKey: "k".repeat(129) },
    ]) {
      const p = port(briefInputs());
      expect(
        (await requestRoleTalentStudyForMember(p, actor, bad)).outcome,
      ).toBe("invalid_request");
      expect(p.readTalentRoleBriefInputsForMember).not.toHaveBeenCalled();
    }
  });
});

describe("loading a study", () => {
  const view = (fingerprint: string): RoleTalentStudyView => ({
    briefFingerprint: fingerprint,
    comparisonCompanyCount: 3,
    feeders: [],
    hiddenFeederCount: 0,
    industrySource: "client",
    medianRoleTenureMonths: null,
    poolEstimate: null,
    quality: "usable",
    ranAt: now,
    roleId,
    roleTenureSampleSize: 0,
    sampleSize: 30,
    sizeBasis: "client_stage",
    studyId,
    titles: [],
    widened: false,
  });

  it("says whether the study answers for the brief as it is now", async () => {
    const fingerprint = await fingerprintOf();
    const port = (study: RoleTalentStudyView | null) => ({
      loadRoleTalentStudy: vi.fn(async () => ({
        active: null,
        outcome: "loaded" as const,
        study,
      })),
    });
    const same = await loadRoleTalentStudy(
      port(view(fingerprint)),
      source(found(briefInputs())),
      roleId,
    );
    expect(same).toMatchObject({ currentForBrief: true, outcome: "loaded" });
    const changed = await loadRoleTalentStudy(
      port(view("f".repeat(64))),
      source(found(briefInputs())),
      roleId,
    );
    expect(changed).toMatchObject({ currentForBrief: false });
    const notReady = await loadRoleTalentStudy(
      port(view(fingerprint)),
      source(found(briefInputs({ approved: null }))),
      roleId,
    );
    expect(notReady).toMatchObject({ currentForBrief: null });
    const none = await loadRoleTalentStudy(
      port(null),
      source(found(briefInputs())),
      roleId,
    );
    expect(none).toMatchObject({ currentForBrief: null, study: null });
  });

  it("answers an unknown Role and a Member's refusals without a brief read", async () => {
    const unknown = {
      loadRoleTalentStudy: vi.fn(async () => ({
        outcome: "role_not_found" as const,
      })),
    };
    expect(
      await loadRoleTalentStudy(unknown, source(found(briefInputs())), roleId),
    ).toEqual({
      outcome: "role_not_found",
    });
    const member = {
      loadRoleTalentStudyForMember: vi.fn(async () => ({
        outcome: "actor_forbidden" as const,
      })),
      readTalentRoleBriefInputsForMember: vi.fn(),
    };
    expect(await loadRoleTalentStudyForMember(member, actor, roleId)).toEqual({
      outcome: "actor_forbidden",
    });
    expect(member.readTalentRoleBriefInputsForMember).not.toHaveBeenCalled();
    expect(await loadRoleTalentStudyForMember(member, actor, "nope")).toEqual({
      outcome: "role_not_found",
    });
  });

  it("reads a Member's study with the brief's currency", async () => {
    const fingerprint = await fingerprintOf();
    const member = {
      loadRoleTalentStudyForMember: vi.fn(async () => ({
        active: null,
        outcome: "loaded" as const,
        study: view(fingerprint),
      })),
      readTalentRoleBriefInputsForMember: vi.fn(async () => ({
        correctionLockVersion: 0,
        inputs: briefInputs(),
        outcome: "found" as const,
      })),
    };
    expect(
      await loadRoleTalentStudyForMember(member, actor, roleId),
    ).toMatchObject({
      currentForBrief: true,
      outcome: "loaded",
    });
  });
});

describe("requestDueRoleTalentStudies", () => {
  it("asks for a study of each ready Role the window lists, with the day in the key", async () => {
    const roles = [uuid(11), uuid(12), uuid(13), uuid(14), uuid(15)];
    const inputs = new Map<string, TalentRoleBriefInputs | null>([
      [roles[0]!, briefInputs({ roleId: roles[0]! })],
      [roles[1]!, briefInputs({ approved: null, roleId: roles[1]! })],
      [roles[2]!, null],
      [
        roles[3]!,
        briefInputs({ functionCorrection: "other", roleId: roles[3]! }),
      ],
      [roles[4]!, briefInputs({ roleId: roles[4]! })],
    ]);
    const briefSource: TalentRoleBriefSource = {
      readTalentRoleBriefInputs: vi.fn(async (id: string) => {
        const value = inputs.get(id);
        return value === null || value === undefined
          ? ({ outcome: "role_not_found" } as const)
          : found(value);
      }),
    };
    const answers = ["requested", "already_current"] as const;
    let call = 0;
    const doors = {
      requestRoleTalentStudy: vi.fn<
        (command: {
          idempotencyKey: string;
          briefFingerprint: string;
        }) => Promise<unknown>
      >(async () => ({
        outcome: answers[call++] ?? "already_current",
        reason: null,
        studyId,
      })),
      walkRoleTalentStudyRoles: vi.fn(async () => ({
        finished: true,
        outcome: "listed" as const,
        roleIds: roles,
        scannedCount: 100,
      })),
    };
    const result = await requestDueRoleTalentStudies(
      { briefSource, doors: doors as never, now: () => now },
      { correlationId },
    );
    expect(doors.walkRoleTalentStudyRoles).toHaveBeenCalledWith({
      scanLimit: 100,
    });
    expect(result).toEqual({
      counts: {
        alreadyActive: 0,
        alreadyCurrent: 1,
        listed: 5,
        notReady: 1,
        otherFunction: 1,
        recentlyFailed: 0,
        refused: 0,
        requested: 1,
        roleNotFound: 1,
        scanned: 100,
      },
      lapEnded: true,
      outcome: "walked",
    });
    expect(doors.requestRoleTalentStudy).toHaveBeenCalledTimes(2);
    const first = doors.requestRoleTalentStudy.mock.calls[0]![0] as {
      idempotencyKey: string;
      briefFingerprint: string;
    };
    expect(first.idempotencyKey).toBe(
      `${roles[0]}:${first.briefFingerprint}:2026-11-30`,
    );
    expect(first.briefFingerprint).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("does nothing when another run holds the walk and refuses a window the door refuses", async () => {
    const doors = (outcome: "busy" | "invalid_request") => ({
      requestRoleTalentStudy: vi.fn(),
      walkRoleTalentStudyRoles: vi.fn(async () => ({ outcome })),
    });
    const busy = doors("busy");
    expect(
      await requestDueRoleTalentStudies(
        {
          briefSource: source({ outcome: "role_not_found" }),
          doors: busy as never,
        },
        { correlationId },
      ),
    ).toMatchObject({ lapEnded: false, outcome: "busy" });
    expect(busy.requestRoleTalentStudy).not.toHaveBeenCalled();
    await expect(
      requestDueRoleTalentStudies(
        {
          briefSource: source({ outcome: "role_not_found" }),
          doors: doors("invalid_request") as never,
        },
        { correlationId },
      ),
    ).rejects.toThrow("role_talent_study_walk_refused");
  });
});

describe("runRoleTalentStudyStep: nothing to run", () => {
  it("names what the claim answered", async () => {
    for (const outcome of ["empty", "busy", "not_due", "not_found"] as const) {
      const h = harness({ claim: { interruptedCount: 2, outcome } });
      const result = await run(h);
      expect(result).toMatchObject({ interrupted: 2, outcome, studyId: null });
      expect(h.doors.beginRoleTalentStudy).not.toHaveBeenCalled();
      expect(h.sample).not.toHaveBeenCalled();
    }
  });

  it("throws on a claim the door refuses", async () => {
    const h = harness({ claim: { outcome: "invalid_request" } });
    await expect(run(h)).rejects.toThrow("role_talent_study_claim_refused");
  });
});

describe("runRoleTalentStudyStep: a study that cannot be sampled ends with no spend", () => {
  async function ended(h: ReturnType<typeof harness>) {
    const result = await run(h);
    expect(h.sample).not.toHaveBeenCalled();
    expect(h.doors.completeRoleTalentStudy).not.toHaveBeenCalled();
    return result;
  }

  it("ends a Role that is gone, a brief that is not ready, a changed fingerprint and a function with no label", async () => {
    const fingerprint = await fingerprintOf();
    const cases = [
      [
        { inputs: { outcome: "role_not_found" as const }, fingerprint },
        "role_unavailable",
      ],
      [
        { inputs: found(briefInputs({ approved: null })), fingerprint },
        "brief_not_ready",
      ],
      [{ fingerprint: "a".repeat(64) }, "brief_changed"],
      [
        {
          inputs: found(briefInputs({ functionCorrection: "other" })),
          fingerprint: await fingerprintOf(
            briefInputs({ functionCorrection: "other" }),
          ),
        },
        "function_not_sampleable",
      ],
    ] as const;
    for (const [options, code] of cases) {
      const h = harness(options as never);
      const result = await ended(h);
      expect(h.doors.endRoleTalentStudy).toHaveBeenCalledWith({
        resultCode: code,
        studyId,
      });
      expect(result).toMatchObject({
        outcome: "ended",
        resultCode: code,
        status: "failed",
      });
      expect(h.doors.beginRoleTalentStudy).not.toHaveBeenCalled();
    }
  });

  it("ends a study with no company to compare with, and one the database says has a new fingerprint", async () => {
    const fingerprint = await fingerprintOf();
    const none = harness({
      companies: { ...companiesRead(0), client: null },
      fingerprint,
    });
    expect(await ended(none)).toMatchObject({
      resultCode: "no_comparison_companies",
    });
    expect(none.doors.beginRoleTalentStudy).not.toHaveBeenCalled();
    const changed = harness({
      begin: { outcome: "brief_changed" },
      fingerprint,
    });
    expect(await ended(changed)).toMatchObject({ resultCode: "brief_changed" });
  });

  it("ends a study whose companies cannot be used, with no spend, instead of raising on every try", async () => {
    const fingerprint = await fingerprintOf();
    for (const companies of [
      { outcome: "unreadable" },
      { outcome: "invalid_request" },
    ] as const) {
      const h = harness({ companies, fingerprint });
      expect(await ended(h)).toMatchObject({
        resultCode: "companies_unreadable",
        status: "failed",
        studyId,
      });
      expect(h.doors.endRoleTalentStudy).toHaveBeenCalledWith({
        resultCode: "companies_unreadable",
        studyId,
      });
      expect(h.doors.beginRoleTalentStudy).not.toHaveBeenCalled();
      expect(h.sample).not.toHaveBeenCalled();
      expect(h.settled).toEqual([]);
    }
  });

  it("still raises when the companies read itself fails, which a retry may cure", async () => {
    const fingerprint = await fingerprintOf();
    const h = harness({ fingerprint });
    h.doors.readRoleTalentStudyCompanies.mockRejectedValueOnce(
      new Error("database unavailable"),
    );
    await expect(run(h)).rejects.toThrow("database unavailable");
    expect(h.doors.endRoleTalentStudy).not.toHaveBeenCalled();
  });

  it("does not end a study that is no longer queued, and throws on a refused end", async () => {
    const fingerprint = await fingerprintOf();
    const h = harness({
      fingerprint,
      inputs: found(briefInputs({ approved: null })),
    });
    h.doors.endRoleTalentStudy.mockResolvedValueOnce({
      outcome: "unchanged" as never,
    });
    expect(await run(h)).toMatchObject({ outcome: "skipped", studyId });
    const refused = harness({
      fingerprint,
      inputs: found(briefInputs({ approved: null })),
    });
    refused.doors.endRoleTalentStudy.mockResolvedValueOnce({
      outcome: "invalid_request" as never,
    });
    await expect(run(refused)).rejects.toThrow("role_talent_study_end_refused");
  });
});

describe("runRoleTalentStudyStep: the begin door", () => {
  it("reads the companies once with the brief's domain and the usable names it lists", async () => {
    const fingerprint = await fingerprintOf();
    const h = harness({ fingerprint });
    await run(h);
    expect(h.doors.readRoleTalentStudyCompanies).toHaveBeenCalledWith({
      clientDomain: "client.example",
      namedTexts: ["Acme Robotics"],
      studyId,
    });
  });

  it("names the comparison set, the function and the band to the begin door", async () => {
    const fingerprint = await fingerprintOf();
    const h = harness({ fingerprint });
    await run(h);
    expect(h.doors.beginRoleTalentStudy).toHaveBeenCalledWith({
      briefFingerprint: fingerprint,
      comparison: {
        candidatesTruncated: false,
        clientHeadcount: 100,
        industrySource: "client",
        marketCompanyIds: Array.from({ length: 12 }, (_, index) =>
          uuid(101 + index),
        ),
        sizeBasis: "client_stage",
        widened: false,
      },
      functionKey: "sales",
      seniorityMax: "lead",
      seniorityMin: "senior",
      studyId,
    });
  });

  it("tells the begin door when the read cut the candidates it chose from", async () => {
    const fingerprint = await fingerprintOf();
    const h = harness({
      companies: { ...companiesRead(12), candidatesTruncated: true },
      fingerprint,
    });
    await run(h);
    expect(
      h.doors.beginRoleTalentStudy.mock.calls[0]![0].comparison
        .candidatesTruncated,
    ).toBe(true);
  });

  it("widens the size range once when too few companies qualify, and says so", async () => {
    const fingerprint = await fingerprintOf();
    const read: RoleTalentCompaniesRead = {
      ...companiesRead(0),
      candidates: [
        candidate(1, { headcount: 20 }),
        candidate(2, { headcount: 600 }),
      ],
    };
    const h = harness({ companies: read, fingerprint });
    await run(h);
    const command = h.doors.beginRoleTalentStudy.mock.calls[0]![0];
    expect(command.comparison.widened).toBe(true);
    expect(command.comparison.marketCompanyIds).toEqual([uuid(101), uuid(102)]);
  });

  it("stops the run at the cap or the daily share without a provider call", async () => {
    const fingerprint = await fingerprintOf();
    for (const outcome of ["cap_reached", "daily_limit_reached"] as const) {
      const h = harness({ begin: { outcome }, fingerprint });
      expect(await run(h)).toMatchObject({
        outcome: "stopped",
        stopReason: outcome,
        studyId,
      });
      expect(h.sample).not.toHaveBeenCalled();
      expect(h.doors.completeRoleTalentStudy).not.toHaveBeenCalled();
    }
  });

  it("sleeps until the pacing allows, and skips a study that is not eligible", async () => {
    const fingerprint = await fingerprintOf();
    const until = new Date("2026-11-30T10:00:02.000Z");
    const waiting = harness({
      begin: { nextEligibleAt: until, outcome: "waiting" },
      fingerprint,
    });
    expect(await run(waiting)).toMatchObject({
      outcome: "sleep",
      sleepUntil: "2026-11-30T10:00:02.000Z",
      studyId,
    });
    expect(waiting.sample).not.toHaveBeenCalled();
    for (const outcome of ["not_eligible", "not_found"] as const) {
      const h = harness({ begin: { outcome }, fingerprint });
      expect(await run(h)).toMatchObject({ outcome: "skipped" });
    }
    await expect(
      run(harness({ begin: { outcome: "invalid_request" }, fingerprint })),
    ).rejects.toThrow("role_talent_study_admission_invalid");
  });
});

describe("runRoleTalentStudyStep: the sample", () => {
  it("asks for one search with the set's ids, the function label, the band's labels and the pinned limit", async () => {
    const fingerprint = await fingerprintOf();
    const h = harness({ fingerprint });
    await run(h);
    expect(h.sample).toHaveBeenCalledTimes(1);
    const [request, context] = h.sample.mock.calls[0] as unknown as [
      {
        crustCompanyIds: string[];
        functionLabel: string;
        seniorityLabels: string[];
        limit: number;
      },
      { correlationId: string; deadline: Date },
    ];
    expect(request).toEqual({
      crustCompanyIds: ["1001", "1002", "1003"],
      functionLabel: "Sales",
      limit: 300,
      seniorityLabels: ["Entry Level Manager", "Senior"],
    });
    expect(context.correlationId).toBe(correlationId);
    expect(context.deadline.toISOString()).toBe("2026-11-30T10:00:30.000Z");
  });

  it("counts the answer and settles it at the credits the provider reported", async () => {
    const fingerprint = await fingerprintOf();
    const h = harness({ fingerprint });
    const result = await run(h);
    expect(h.settled).toHaveLength(1);
    const command = h.settled[0]!;
    expect(command).toMatchObject({
      answer: "sampled",
      creditsUsedMilli: 5000,
      studyId,
    });
    if (command.answer !== "sampled") return;
    expect(command.result).toMatchObject({
      droppedCount: 2,
      feedersOmitted: 1,
      medianRoleTenureMonths: 32,
      poolEstimate: 4200,
      providerRowCount: 5,
      roleTenureSampleSize: 3,
      sampleSize: 3,
      titles: [],
      titlesOmitted: 0,
    });
    // Epsilon Labs came from one person, below the floor of three, so it is counted and not kept.
    expect(command.result.feeders.map((feeder) => feeder.employerKey)).toEqual([
      "crust:2001",
    ]);
    expect(command.result.feeders[0]).toMatchObject({
      earlyJoinerCount: 1,
      earlyJoinerKnownCount: 1,
      medianTenureMonths: 18,
      peopleCount: 3,
      shareBp: 10000,
      tenureSampleSize: 3,
    });
    expect(result).toMatchObject({
      outcome: "ran",
      peerTrackingCount: 5,
      resultCode: null,
      roleId,
      status: "thin",
      studyId,
    });
    expect(result.counts).toEqual({
      comparisonCompanies: 12,
      droppedCount: 2,
      earlyJoinerAsked: 3,
      earlyJoinerKnown: 1,
      feeders: 1,
      sampleSize: 3,
      titles: 0,
      widened: false,
    });
  });

  it("asks the as of door only for people with a start, and counts a person it cannot answer as unknown", async () => {
    const fingerprint = await fingerprintOf();
    const withoutStart = profiles().map((profile) => ({
      ...profile,
      current: profile.current.map((entry) => ({ ...entry, start: null })),
    }));
    const h = harness({
      fingerprint,
      sampled: {
        creditsUsedMilli: null,
        droppedRows: 0,
        outcome: "accepted",
        poolEstimate: null,
        profiles: withoutStart,
      },
    });
    const result = await run(h);
    expect(h.asOf.loadMarketCompanyAsOfHistories).not.toHaveBeenCalled();
    expect(result.counts).toMatchObject({
      earlyJoinerAsked: 0,
      earlyJoinerKnown: 0,
    });
    expect(h.settled[0]).toMatchObject({
      answer: "sampled",
      creditsUsedMilli: null,
    });
  });

  it("keeps the counts when the as of lookup fails, since the sample was paid for", async () => {
    const fingerprint = await fingerprintOf();
    const h = harness({ fingerprint });
    h.asOf.loadMarketCompanyAsOfHistories.mockRejectedValueOnce(
      new Error("database down"),
    );
    const result = await run(h);
    expect(result.counts).toMatchObject({
      earlyJoinerAsked: 3,
      earlyJoinerKnown: 0,
      sampleSize: 3,
    });
    expect(h.settled[0]).toMatchObject({ answer: "sampled" });
  });

  it("settles an answer the door cannot store as a failure at the credits reported, never leaving it sampling", async () => {
    const fingerprint = await fingerprintOf();
    const h = harness({
      complete: [
        { outcome: "invalid_request", resultCode: null, status: null },
        {
          outcome: "recorded",
          resultCode: "payload_refused",
          status: "failed",
        },
      ],
      fingerprint,
    });
    const result = await run(h);
    expect(h.settled.map((command) => command.answer)).toEqual([
      "sampled",
      "failed",
    ]);
    expect(h.settled[1]).toMatchObject({
      creditsUsedMilli: 5000,
      errorCode: "provider_response_malformed",
    });
    expect(result).toMatchObject({
      outcome: "ran",
      resultCode: "payload_refused",
      status: "failed",
    });
  });

  it("throws when the study went missing between the call and its settlement", async () => {
    const fingerprint = await fingerprintOf();
    const h = harness({
      complete: [{ outcome: "not_found", resultCode: null, status: null }],
      fingerprint,
    });
    await expect(run(h)).rejects.toThrow("role_talent_study_missing");
  });
});

describe("runRoleTalentStudyStep: every other answer is settled", () => {
  const cases: readonly [
    string,
    RoleTalentSampleOutcome,
    Record<string, unknown>,
    string,
  ][] = [
    [
      "refused with a retry-after",
      {
        errorCode: "provider_rate_limited",
        outcome: "refused",
        retryAfterMs: 90_000,
      },
      {
        answer: "refused",
        errorCode: "provider_rate_limited",
        retryAfterMs: 90_000,
      },
      "queued",
    ],
    [
      "refused with a retry-after longer than a day",
      {
        errorCode: "provider_rate_limited",
        outcome: "refused",
        retryAfterMs: 999_999_999,
      },
      { answer: "refused", retryAfterMs: 86_400_000 },
      "queued",
    ],
    [
      "not sent",
      { errorCode: "provider_unavailable", outcome: "not_sent" },
      { answer: "not_sent", errorCode: "provider_unavailable" },
      "queued",
    ],
    [
      "failed with the credits it reported",
      {
        creditsUsedMilli: 2500,
        errorCode: "provider_response_malformed",
        outcome: "failed",
      },
      {
        answer: "failed",
        creditsUsedMilli: 2500,
        errorCode: "provider_response_malformed",
      },
      "failed",
    ],
    [
      "ambiguous",
      {
        creditsUsedMilli: null,
        errorCode: "provider_timeout",
        outcome: "ambiguous",
      },
      {
        answer: "ambiguous",
        creditsUsedMilli: null,
        errorCode: "provider_timeout",
      },
      "failed",
    ],
  ];

  for (const [name, sampled, expected, status] of cases) {
    it(`settles a call that is ${name}`, async () => {
      const fingerprint = await fingerprintOf();
      const h = harness({ fingerprint, sampled });
      const result = await run(h);
      expect(h.settled).toHaveLength(1);
      expect(h.settled[0]).toMatchObject({ studyId, ...expected });
      expect(result).toMatchObject({ outcome: "ran", status });
    });
  }

  it("settles a call that throws as ambiguous at the reserve", async () => {
    const fingerprint = await fingerprintOf();
    const h = harness({
      fingerprint,
      sampled: () => {
        throw new Error("socket closed");
      },
    });
    await run(h);
    expect(h.settled[0]).toMatchObject({
      answer: "ambiguous",
      creditsUsedMilli: null,
      errorCode: "provider_unavailable",
    });
  });

  it("ends the run after an account-level failure, once the study is settled", async () => {
    const fingerprint = await fingerprintOf();
    for (const errorCode of [
      "provider_not_configured",
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_not_entitled",
    ] as const) {
      const h = harness({
        fingerprint,
        sampled: { errorCode, outcome: "not_sent" },
      });
      expect(await run(h)).toMatchObject({
        outcome: "stopped",
        stopReason: errorCode,
        status: "queued",
      });
      expect(h.settled).toHaveLength(1);
    }
  });
});

describe("the personal data canary", () => {
  it("lets no value of a profile beyond its jobs reach the settlement or the step's result", async () => {
    const canary = {
      email: "synthetic.candidate@example.com",
      fullName: "Dana Syntheticperson",
      linkedin: "https://www.linkedin.com/in/synthetic-person",
      phone: "+1 (415) 555-0139",
    };
    const fingerprint = await fingerprintOf();
    const tainted = profiles().map((profile) => ({
      ...profile,
      current: profile.current.map((entry) => ({
        ...entry,
        email: canary.email,
        fullName: canary.fullName,
        linkedinUrl: canary.linkedin,
        phone: canary.phone,
      })),
      email: canary.email,
      fullName: canary.fullName,
      linkedinUrl: canary.linkedin,
      phone: canary.phone,
    }));
    const h = harness({
      fingerprint,
      sampled: {
        creditsUsedMilli: 1000,
        droppedRows: 0,
        outcome: "accepted",
        poolEstimate: null,
        profiles: tainted,
      },
    });
    const result = await run(h);
    const surfaces = JSON.stringify([result, h.settled]);
    for (const value of Object.values(canary)) {
      expect(surfaces).not.toContain(value);
    }
    expect(findPersonalDataMatches(surfaces)).toEqual([]);
    expect(Object.keys(h.settled[0] as object).sort()).toEqual([
      "answer",
      "creditsUsedMilli",
      "result",
      "studyId",
    ]);
    expect(
      Object.keys((h.settled[0] as { result: object }).result).sort(),
    ).toEqual([
      "droppedCount",
      "feeders",
      "feedersOmitted",
      "medianRoleTenureMonths",
      "poolEstimate",
      "providerRowCount",
      "roleTenureSampleSize",
      "sampleSize",
      "titles",
      "titlesOmitted",
    ]);
  });
});

describe("trackRoleTalentStudyFeeders", () => {
  const peers = [1, 2, 3, 4, 5].map((n) => ({
    companyName: `Peer ${n}`,
    providerCompanyId: String(7000 + n),
  }));

  function deps(
    answers: readonly string[],
    read: unknown = { outcome: "read", peers },
  ) {
    let call = 0;
    return {
      doors: {
        readRoleTalentStudyFeederPeers: vi.fn(async () => read as never),
      },
      tracking: {
        requestMarketCompanyPeerTracking: vi.fn<
          (command: Record<string, unknown>) => Promise<never>
        >(async () => {
          const outcome = answers[call++] ?? "queued";
          return outcome === "limit_reached" ||
            outcome === "idempotency_conflict" ||
            outcome === "invalid_request"
            ? ({ outcome } as never)
            : ({
                marketCompanyId: null,
                outcome,
                requestId: uuid(900 + call),
                wasReplayed: false,
              } as never);
        }),
      },
    };
  }

  it("asks for each peer under a key of the study and the Crustdata id", async () => {
    const d = deps(["queued", "tracked", "conflict", "queued", "queued"]);
    const counts = await trackRoleTalentStudyFeeders(d, {
      correlationId,
      limit: 5,
      studyId,
    });
    expect(d.doors.readRoleTalentStudyFeederPeers).toHaveBeenCalledWith({
      limit: 5,
      studyId,
    });
    expect(d.tracking.requestMarketCompanyPeerTracking).toHaveBeenCalledTimes(
      5,
    );
    expect(
      d.tracking.requestMarketCompanyPeerTracking.mock.calls[0]![0],
    ).toEqual({
      correlationId,
      crustCompanyId: "7001",
      domain: null,
      idempotencyKey: `role-study:${studyId}:7001`,
      name: "Peer 1",
    });
    expect(counts).toEqual({
      conflict: 1,
      idempotencyConflict: 0,
      invalid: 0,
      limitReached: 0,
      queued: 3,
      read: 5,
      tracked: 1,
    });
  });

  it("stops at the first answer of limit_reached and retries nothing", async () => {
    const d = deps(["queued", "queued", "limit_reached"]);
    const counts = await trackRoleTalentStudyFeeders(d, {
      correlationId,
      limit: 5,
      studyId,
    });
    expect(d.tracking.requestMarketCompanyPeerTracking).toHaveBeenCalledTimes(
      3,
    );
    expect(counts).toMatchObject({ limitReached: 1, queued: 2, read: 5 });
  });

  it("counts a name the door cannot take and a replayed key, and asks for none when the limit is zero", async () => {
    const d = deps(["idempotency_conflict"], {
      outcome: "read",
      peers: [
        peers[0],
        { companyName: "x".repeat(400), providerCompanyId: "7100" },
      ],
    });
    const counts = await trackRoleTalentStudyFeeders(d, {
      correlationId,
      limit: 5,
      studyId,
    });
    expect(counts).toMatchObject({
      idempotencyConflict: 1,
      invalid: 1,
      read: 2,
    });
    const zero = deps([]);
    await trackRoleTalentStudyFeeders(zero, {
      correlationId,
      limit: 0,
      studyId,
    });
    expect(zero.doors.readRoleTalentStudyFeederPeers).not.toHaveBeenCalled();
  });

  it("asks for none when the study is not ready, and throws on a refused read", async () => {
    const notReady = deps([], { outcome: "not_ready" });
    expect(
      await trackRoleTalentStudyFeeders(notReady, {
        correlationId,
        limit: 5,
        studyId,
      }),
    ).toMatchObject({ read: 0, queued: 0 });
    expect(
      notReady.tracking.requestMarketCompanyPeerTracking,
    ).not.toHaveBeenCalled();
    await expect(
      trackRoleTalentStudyFeeders(deps([], { outcome: "invalid_request" }), {
        correlationId,
        limit: 5,
        studyId,
      }),
    ).rejects.toThrow("role_talent_study_peers_refused");
  });
});
