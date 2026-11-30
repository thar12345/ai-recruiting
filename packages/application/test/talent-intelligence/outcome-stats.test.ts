import { describe, expect, it, vi } from "vitest";

import {
  findPersonalDataMatches,
  outcomeFunnelSteps,
  talentRoleKindPageSize,
  type OutcomeFunnelStepCounts,
} from "@provena/domain";

import {
  createCompanyOutcomeStats,
  loadClientSaidVersusDid,
  loadClientSaidVersusDidForMember,
  loadCompanyOutcomesForRole,
  loadCompanyOutcomesForRoleForMember,
  loadOutcomeFunnelForRole,
  loadOutcomeFunnelForRoleForMember,
  loadRejectReasonsForRole,
  loadRejectReasonsForRoleForMember,
  recordTalentRoleKindsPage,
  type OutcomeCompanyOutcomes,
  type OutcomeStatsHeader,
  type OutcomeStatsMemberPort,
  type OutcomeStatsWorkerPort,
} from "../../src/index.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roleId = uuid(1);
const actor = {
  actorAuthUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  actorMemberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};

const header = (
  overrides: Partial<OutcomeStatsHeader> = {},
): OutcomeStatsHeader => ({
  asOf: new Date("2026-11-30T12:00:00.000Z"),
  functionKey: "sales",
  kindBasis: "role_kind",
  minimumSample: 10,
  policyVersion: 1,
  roleId,
  scope: "pooled",
  seniorityMax: "lead",
  seniorityMin: "senior",
  windowMonths: 18,
  windowStart: new Date("2025-05-30T12:00:00.000Z"),
  ...overrides,
});

function steps(
  reached: readonly number[],
  rates: Readonly<Record<string, number | null>> = {},
): readonly OutcomeFunnelStepCounts[] {
  return outcomeFunnelSteps.map((step, index) => ({
    continued:
      index === 0 ? null : Math.min(reached[index]!, reached[index - 1]!),
    rateBasisPoints: rates[step] ?? null,
    reached: reached[index]!,
    step,
  }));
}

const market1 = uuid(11);
const market2 = uuid(12);
function companyOutcomes(overrides: Partial<OutcomeCompanyOutcomes> = {}) {
  return {
    companies: [
      {
        marketCompanyId: market1,
        steps: steps([12, 9, 8, 7, 6, 5, 4, 2, 1], {
          client_approved: 8000,
          cpl_approved: 7500,
        }),
      },
      { marketCompanyId: market2, steps: steps([2, 1, 0, 0, 0, 0, 0, 0, 0]) },
    ],
    header: header(),
    ...overrides,
  } satisfies OutcomeCompanyOutcomes;
}

function worker(
  overrides: Partial<OutcomeStatsWorkerPort> = {},
): OutcomeStatsWorkerPort {
  return {
    loadClientSaidVersusDid: vi.fn(),
    loadCompanyOutcomesForRole: vi.fn(),
    loadOutcomeFunnelForRole: vi.fn(),
    loadRejectReasonsForRole: vi.fn(),
    loadTalentRoleKindInputs: vi.fn(),
    recordTalentRoleKinds: vi.fn(),
    ...overrides,
  };
}
function member(
  overrides: Partial<OutcomeStatsMemberPort> = {},
): OutcomeStatsMemberPort {
  return {
    loadClientSaidVersusDidForMember: vi.fn(),
    loadCompanyOutcomesForRoleForMember: vi.fn(),
    loadOutcomeFunnelForRoleForMember: vi.fn(),
    loadRejectReasonsForRoleForMember: vi.fn(),
    ...overrides,
  };
}

describe("the read use cases", () => {
  it("pass a valid question to the door and its answer back", async () => {
    const funnel = { grouping: "none" } as never;
    const doors = worker({
      loadOutcomeFunnelForRole: vi
        .fn()
        .mockResolvedValue({ funnel, outcome: "loaded" }),
    });
    await expect(
      loadOutcomeFunnelForRole(
        { doors },
        { grouping: "employer", roleId, scope: "pooled" },
      ),
    ).resolves.toEqual({ funnel, outcome: "loaded" });
    expect(doors.loadOutcomeFunnelForRole).toHaveBeenCalledWith({
      grouping: "employer",
      roleId,
      scope: "pooled",
    });
  });

  it("refuse a question the database would refuse, without a call", async () => {
    const doors = worker();
    const people = member();
    const base = {
      grouping: "none" as const,
      roleId,
      scope: "this_client" as const,
    };
    for (const bad of [
      { ...base, roleId: "nope" },
      { ...base, scope: "sideways" },
      { ...base, grouping: "by_colour" },
      { ...base, scope: "pooled", grouping: "role" },
      { ...base, scope: "pooled", grouping: "target_company" },
    ]) {
      await expect(
        loadOutcomeFunnelForRole({ doors }, bad as never),
      ).resolves.toEqual({ outcome: "invalid_request" });
      await expect(
        loadOutcomeFunnelForRoleForMember(
          { doors: people },
          actor,
          bad as never,
        ),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    const companies = Array.from({ length: 501 }, (_, index) =>
      uuid(1000 + index),
    );
    for (const bad of [
      { marketCompanyIds: [], roleId, scope: "pooled" },
      { marketCompanyIds: [market1, market1], roleId, scope: "pooled" },
      {
        marketCompanyIds: [market1, market1.toUpperCase()],
        roleId,
        scope: "pooled",
      },
      { marketCompanyIds: ["nope"], roleId, scope: "pooled" },
      { marketCompanyIds: companies, roleId, scope: "pooled" },
      { marketCompanyIds: [market1], roleId: "nope", scope: "pooled" },
      { marketCompanyIds: [market1], roleId, scope: "wide" },
    ]) {
      await expect(
        loadCompanyOutcomesForRole({ doors }, bad as never),
      ).resolves.toEqual({ outcome: "invalid_request" });
      await expect(
        loadCompanyOutcomesForRoleForMember(
          { doors: people },
          actor,
          bad as never,
        ),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    for (const bad of [
      { roleId: "nope", scope: "pooled" },
      { roleId, scope: "wide" },
    ]) {
      await expect(
        loadRejectReasonsForRole({ doors }, bad as never),
      ).resolves.toEqual({ outcome: "invalid_request" });
      await expect(
        loadRejectReasonsForRoleForMember(
          { doors: people },
          actor,
          bad as never,
        ),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    await expect(
      loadClientSaidVersusDid({ doors }, { roleId: "nope" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      loadClientSaidVersusDidForMember({ doors: people }, actor, {
        roleId: "nope",
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    for (const door of Object.values(doors))
      expect(door).not.toHaveBeenCalled();
    for (const door of Object.values(people))
      expect(door).not.toHaveBeenCalled();
  });

  it("treat a malformed Member pair as forbidden before anything else", async () => {
    const people = member();
    const bad = { actorAuthUserId: "nope", actorMemberId: actor.actorMemberId };
    await expect(
      loadOutcomeFunnelForRoleForMember({ doors: people }, bad, {
        grouping: "none",
        roleId: "nope",
        scope: "pooled",
      }),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    for (const door of Object.values(people))
      expect(door).not.toHaveBeenCalled();
  });

  it("pass every closed outcome through", async () => {
    for (const outcome of [
      "pooled_unavailable",
      "invalid_request",
      "role_not_found",
    ] as const) {
      const doors = worker({
        loadRejectReasonsForRole: vi.fn().mockResolvedValue({ outcome }),
      });
      await expect(
        loadRejectReasonsForRole({ doors }, { roleId, scope: "pooled" }),
      ).resolves.toEqual({ outcome });
    }
    const people = member({
      loadClientSaidVersusDidForMember: vi
        .fn()
        .mockResolvedValue({ outcome: "actor_forbidden" }),
    });
    await expect(
      loadClientSaidVersusDidForMember({ doors: people }, actor, { roleId }),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
  });
});

describe("the company outcome stats the ranking reads", () => {
  it("ask for the pooled figures first and map each company's steps to the fields the ranking reads", async () => {
    const doors = {
      loadCompanyOutcomesForRole: vi.fn().mockResolvedValue({
        companyOutcomes: companyOutcomes(),
        outcome: "loaded",
      }),
    };
    const answer = await createCompanyOutcomeStats(doors).forRole({
      marketCompanyIds: [market1, market2],
      roleId,
    });
    expect(doors.loadCompanyOutcomesForRole).toHaveBeenCalledTimes(1);
    expect(doors.loadCompanyOutcomesForRole).toHaveBeenCalledWith({
      marketCompanyIds: [market1, market2],
      roleId,
      scope: "pooled",
    });
    expect(answer).toEqual({
      companies: [
        {
          clientApprovalRateBasisPoints: 8000,
          clientApproved: 4,
          contacted: 8,
          cplApprovalRateBasisPoints: 7500,
          cplApproved: 9,
          hired: 1,
          marketCompanyId: market1,
          repliedInterested: 6,
          reviewed: 12,
          sentToClient: 5,
        },
        {
          // Withheld, not zero: two people reviewed is too few for a rate.
          clientApprovalRateBasisPoints: null,
          clientApproved: 0,
          contacted: 0,
          cplApprovalRateBasisPoints: null,
          cplApproved: 1,
          hired: 0,
          marketCompanyId: market2,
          repliedInterested: 0,
          reviewed: 2,
          sentToClient: 0,
        },
      ],
      kindBasis: "role_kind",
      minimumSample: 10,
      outcome: "available",
      policyVersion: 1,
      scope: "pooled",
      windowMonths: 18,
    });
  });

  it("fall back to this client when the Role has no kind to pool within, and say so", async () => {
    const doors = {
      loadCompanyOutcomesForRole: vi
        .fn()
        .mockResolvedValueOnce({ outcome: "pooled_unavailable" })
        .mockResolvedValueOnce({
          companyOutcomes: companyOutcomes({
            header: header({
              functionKey: null,
              kindBasis: "role_only",
              scope: "this_client",
              seniorityMax: null,
              seniorityMin: null,
            }),
          }),
          outcome: "loaded",
        }),
    };
    const answer = await createCompanyOutcomeStats(doors).forRole({
      marketCompanyIds: [market1, market2],
      roleId,
    });
    expect(
      doors.loadCompanyOutcomesForRole.mock.calls.map(([call]) => call.scope),
    ).toEqual(["pooled", "this_client"]);
    expect(answer).toMatchObject({
      kindBasis: "role_only",
      outcome: "available",
      scope: "this_client",
    });
  });

  it("answer unavailable for a Role that is not found and a list the doors would refuse, without a call for the latter", async () => {
    const doors = {
      loadCompanyOutcomesForRole: vi
        .fn()
        .mockResolvedValue({ outcome: "role_not_found" }),
    };
    const stats = createCompanyOutcomeStats(doors);
    await expect(
      stats.forRole({ marketCompanyIds: [market1], roleId }),
    ).resolves.toEqual({ outcome: "unavailable", reason: "role_not_found" });
    doors.loadCompanyOutcomesForRole.mockClear();
    await expect(
      stats.forRole({ marketCompanyIds: [], roleId }),
    ).resolves.toEqual({ outcome: "unavailable", reason: "invalid_request" });
    expect(doors.loadCompanyOutcomesForRole).not.toHaveBeenCalled();
  });

  it("returns counts, rates and ids only, never a person or a name", async () => {
    const doors = {
      loadCompanyOutcomesForRole: vi.fn().mockResolvedValue({
        companyOutcomes: companyOutcomes(),
        outcome: "loaded",
      }),
    };
    const answer = await createCompanyOutcomeStats(doors).forRole({
      marketCompanyIds: [market1, market2],
      roleId,
    });
    expect(findPersonalDataMatches(JSON.stringify(answer))).toEqual([]);
  });
});

describe("recording a Role's kind", () => {
  const band = {
    levelMax: "lead",
    levelMin: "senior",
    yearsMax: 12,
    yearsMin: 5,
  } as const;
  const role = (n: number, overrides: Record<string, unknown> = {}) => ({
    functionCorrection: null,
    roleId: uuid(100 + n),
    roleTitle: "Account Executive",
    seniorityBand: band,
    ...overrides,
  });
  const recorded = (counts: Partial<Record<string, number>> = {}) => ({
    missingCount: 0,
    outcome: "recorded" as const,
    recordedCount: 0,
    removedCount: 0,
    unchangedCount: 0,
    ...counts,
  });

  it("decides each Role with the title rule and the approved band and writes the page in one call", async () => {
    const doors = worker({
      loadTalentRoleKindInputs: vi.fn().mockResolvedValue({
        lapFinished: true,
        outcome: "loaded",
        roles: [
          role(1),
          // A Member's correction beats the title.
          role(2, {
            functionCorrection: "design",
            roleTitle: "Staff Engineer",
          }),
          // No approved band: no kind.
          role(3, { seniorityBand: null }),
          // A title no rule matches and no correction: no kind.
          role(4, { roleTitle: "Head of Quasar Wrangling" }),
          // Only a Member can choose other, and it is recorded as chosen.
          role(5, { functionCorrection: "other", roleTitle: "Founder" }),
        ],
      }),
      recordTalentRoleKinds: vi
        .fn()
        .mockResolvedValue(recorded({ recordedCount: 3, removedCount: 2 })),
    });
    const answer = await recordTalentRoleKindsPage({ doors });
    // The page is the database's to name: the call carries only a size, never a cursor.
    expect(doors.loadTalentRoleKindInputs).toHaveBeenCalledWith({
      limit: talentRoleKindPageSize,
    });
    expect(doors.recordTalentRoleKinds).toHaveBeenCalledTimes(1);
    expect(doors.recordTalentRoleKinds).toHaveBeenCalledWith({
      kinds: [
        {
          kind: {
            functionKey: "sales",
            seniorityMax: "lead",
            seniorityMin: "senior",
          },
          roleId: uuid(101),
        },
        {
          kind: {
            functionKey: "design",
            seniorityMax: "lead",
            seniorityMin: "senior",
          },
          roleId: uuid(102),
        },
        { kind: null, roleId: uuid(103) },
        { kind: null, roleId: uuid(104) },
        {
          kind: {
            functionKey: "other",
            seniorityMax: "lead",
            seniorityMin: "senior",
          },
          roleId: uuid(105),
        },
      ],
    });
    expect(answer).toEqual({
      lapFinished: true,
      missingCount: 0,
      outcome: "recorded",
      readCount: 5,
      recordedCount: 3,
      removedCount: 2,
      unchangedCount: 0,
    });
  });

  it("says a full page leaves the lap open, a short page ends it, and writes nothing for an empty page", async () => {
    const full = Array.from({ length: talentRoleKindPageSize }, (_, index) =>
      role(index),
    );
    const doors = worker({
      loadTalentRoleKindInputs: vi
        .fn()
        .mockResolvedValueOnce({
          lapFinished: false,
          outcome: "loaded",
          roles: full,
        })
        .mockResolvedValueOnce({
          lapFinished: true,
          outcome: "loaded",
          roles: [],
        }),
      recordTalentRoleKinds: vi
        .fn()
        .mockResolvedValue(
          recorded({ unchangedCount: talentRoleKindPageSize }),
        ),
    });
    await expect(recordTalentRoleKindsPage({ doors })).resolves.toMatchObject({
      lapFinished: false,
      outcome: "recorded",
      readCount: talentRoleKindPageSize,
    });
    await expect(recordTalentRoleKindsPage({ doors })).resolves.toEqual({
      lapFinished: true,
      missingCount: 0,
      outcome: "empty",
      readCount: 0,
      recordedCount: 0,
      removedCount: 0,
      unchangedCount: 0,
    });
    expect(doors.recordTalentRoleKinds).toHaveBeenCalledTimes(1);
  });

  it("reports a cursor another run holds as busy without writing, and refuses a door that refuses, returning no title", async () => {
    const held = worker({
      loadTalentRoleKindInputs: vi.fn().mockResolvedValue({ outcome: "busy" }),
    });
    await expect(recordTalentRoleKindsPage({ doors: held })).resolves.toEqual({
      outcome: "busy",
    });
    expect(held.recordTalentRoleKinds).not.toHaveBeenCalled();
    const doors = worker({
      loadTalentRoleKindInputs: vi
        .fn()
        .mockResolvedValue({ outcome: "invalid_request" }),
    });
    await expect(recordTalentRoleKindsPage({ doors })).resolves.toEqual({
      outcome: "invalid_request",
    });
    const refusing = worker({
      loadTalentRoleKindInputs: vi.fn().mockResolvedValue({
        lapFinished: true,
        outcome: "loaded",
        roles: [role(1)],
      }),
      recordTalentRoleKinds: vi
        .fn()
        .mockResolvedValue({ outcome: "invalid_request" }),
    });
    await expect(
      recordTalentRoleKindsPage({ doors: refusing }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    const ok = worker({
      loadTalentRoleKindInputs: vi.fn().mockResolvedValue({
        lapFinished: true,
        outcome: "loaded",
        roles: [role(1, { roleTitle: "Account Executive at Quasar Dana" })],
      }),
      recordTalentRoleKinds: vi
        .fn()
        .mockResolvedValue(recorded({ recordedCount: 1 })),
    });
    const answer = await recordTalentRoleKindsPage({ doors: ok });
    expect(JSON.stringify(answer)).not.toContain("Quasar");
    expect(findPersonalDataMatches(JSON.stringify(answer))).toEqual([]);
  });
});
