import { describe, expect, it, vi } from "vitest";

import { sourcingFunctionVocabulary } from "@provena/contracts";
import {
  talentFunctionCrustdataLabels,
  talentRoleBriefMissingParts,
  type TalentRoleBriefInputs,
} from "@provena/domain";

import {
  loadTalentRoleBrief,
  loadTalentRoleBriefForMember,
  setTalentRoleFunction,
  type TalentRoleBriefMemberPort,
  type TalentRoleBriefSource,
} from "../../src/index.js";

const actor = {
  actorAuthUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  actorMemberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const roleId = "33333333-3333-4333-8333-333333333333";

function inputs(
  overrides: Partial<TalentRoleBriefInputs> = {},
): TalentRoleBriefInputs {
  return {
    approved: {
      locationRules: [{ key: "location_rule:0", text: "Remote in Europe" }],
      mustHaves: [{ key: "must_have:0", text: "Five years of Go" }],
      seniorityBand: {
        levelMax: "lead",
        levelMin: "senior",
        yearsMax: 12,
        yearsMin: 5,
      },
      source: {
        approvedAt: new Date("2026-11-01T10:00:00.000Z"),
        kind: "role_brain",
        versionId: "11111111-1111-4111-8111-111111111111",
        versionNumber: 3,
      },
      targetCompanies: [{ key: "target_company:0", text: "Acme Robotics" }],
    },
    clientStage: null,
    companyDomain: "client.example",
    companyId: "22222222-2222-4222-8222-222222222222",
    companyName: "Client Co",
    functionCorrection: null,
    roleId,
    roleTitle: "Staff Engineer",
    ...overrides,
  };
}

function source(
  read: Awaited<ReturnType<TalentRoleBriefSource["readTalentRoleBriefInputs"]>>,
): TalentRoleBriefSource {
  return { readTalentRoleBriefInputs: vi.fn(async () => read) };
}

const found = (value: TalentRoleBriefInputs) =>
  ({ inputs: value, outcome: "found" }) as const;

describe("loadTalentRoleBrief", () => {
  it("returns a ready brief with a fingerprint", async () => {
    const port = source(found(inputs()));
    const result = await loadTalentRoleBrief(port, roleId);
    expect(port.readTalentRoleBriefInputs).toHaveBeenCalledWith(roleId);
    expect(result.outcome).toBe("ready");
    if (result.outcome !== "ready") return;
    expect(result.brief.function).toEqual({
      key: "engineering",
      source: "rule",
    });
    expect(result.brief.seniority).toEqual({ max: "lead", min: "senior" });
    expect(result.brief.source.versionNumber).toBe(3);
    expect(result.brief.fingerprint).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("gives the same fingerprint for the same content and another for changed content", async () => {
    const first = await loadTalentRoleBrief(source(found(inputs())), roleId);
    const second = await loadTalentRoleBrief(source(found(inputs())), roleId);
    const changed = await loadTalentRoleBrief(
      source(found(inputs({ roleTitle: "Principal Engineer" }))),
      roleId,
    );
    if (
      first.outcome !== "ready" ||
      second.outcome !== "ready" ||
      changed.outcome !== "ready"
    ) {
      throw new Error("expected ready briefs");
    }
    expect(second.brief.fingerprint).toBe(first.brief.fingerprint);
    expect(changed.brief.fingerprint).not.toBe(first.brief.fingerprint);
  });

  it("is not ready without an approved Role Brain, naming it and the band", async () => {
    expect(
      await loadTalentRoleBrief(
        source(found(inputs({ approved: null }))),
        roleId,
      ),
    ).toEqual({
      missing: ["approved_role_brain", "seniority_band"],
      outcome: "not_ready",
      roleId,
    });
  });

  it("is not ready without a band", async () => {
    const base = inputs();
    if (base.approved === null) throw new Error("fixture");
    const result = await loadTalentRoleBrief(
      source(
        found(inputs({ approved: { ...base.approved, seniorityBand: null } })),
      ),
      roleId,
    );
    expect(result).toEqual({
      missing: ["seniority_band"],
      outcome: "not_ready",
      roleId,
    });
  });

  it("is not ready for a title no rule matches, and calls nothing else", async () => {
    const port = source(found(inputs({ roleTitle: "Manager" })));
    expect(await loadTalentRoleBrief(port, roleId)).toEqual({
      missing: ["function"],
      outcome: "not_ready",
      roleId,
    });
    expect(port.readTalentRoleBriefInputs).toHaveBeenCalledOnce();
  });

  it("lists every missing part in the fixed order", async () => {
    expect(
      await loadTalentRoleBrief(
        source(found(inputs({ approved: null, roleTitle: "Founder" }))),
        roleId,
      ),
    ).toEqual({
      missing: [...talentRoleBriefMissingParts],
      outcome: "not_ready",
      roleId,
    });
  });

  it("lets a Member's correction win over the title rule", async () => {
    const result = await loadTalentRoleBrief(
      source(found(inputs({ functionCorrection: "product" }))),
      roleId,
    );
    expect(result.outcome).toBe("ready");
    if (result.outcome !== "ready") return;
    expect(result.brief.function).toEqual({ key: "product", source: "member" });
  });

  it("answers role_not_found", async () => {
    expect(
      await loadTalentRoleBrief(source({ outcome: "role_not_found" }), roleId),
    ).toEqual({ outcome: "role_not_found" });
  });
});

function memberPort(
  read: Awaited<
    ReturnType<TalentRoleBriefMemberPort["readTalentRoleBriefInputsForMember"]>
  >,
): TalentRoleBriefMemberPort {
  return {
    readTalentRoleBriefInputsForMember: vi.fn(async () => read),
    setTalentRoleFunction: vi.fn(async () => ({
      functionKey: "sales" as const,
      lockVersion: 1,
      outcome: "set" as const,
    })),
  };
}

describe("loadTalentRoleBriefForMember", () => {
  it("adds the rule's function and no correction to a ready brief", async () => {
    const port = memberPort({
      correctionLockVersion: 0,
      inputs: inputs(),
      outcome: "found",
    });
    const result = await loadTalentRoleBriefForMember(port, actor, roleId);
    expect(port.readTalentRoleBriefInputsForMember).toHaveBeenCalledWith(
      actor,
      roleId,
    );
    expect(result).toMatchObject({
      correction: null,
      outcome: "ready",
      ruleFunction: "engineering",
    });
  });

  it("shows the correction with its version beside the rule's function", async () => {
    const result = await loadTalentRoleBriefForMember(
      memberPort({
        correctionLockVersion: 4,
        inputs: inputs({ functionCorrection: "design" }),
        outcome: "found",
      }),
      actor,
      roleId,
    );
    expect(result).toMatchObject({
      correction: { functionKey: "design", lockVersion: 4 },
      correctionLockVersion: 4,
      outcome: "ready",
      ruleFunction: "engineering",
    });
    if (result.outcome !== "ready") return;
    expect(result.brief.function).toEqual({ key: "design", source: "member" });
  });

  it("keeps the version of a cleared correction so the next write compares with it", async () => {
    const result = await loadTalentRoleBriefForMember(
      memberPort({
        correctionLockVersion: 6,
        inputs: inputs(),
        outcome: "found",
      }),
      actor,
      roleId,
    );
    expect(result).toMatchObject({
      correction: null,
      correctionLockVersion: 6,
      outcome: "ready",
    });
  });

  it("still gives the correction and a null rule function for a not-ready brief", async () => {
    expect(
      await loadTalentRoleBriefForMember(
        memberPort({
          correctionLockVersion: 0,
          inputs: inputs({ approved: null, roleTitle: "Founder" }),
          outcome: "found",
        }),
        actor,
        roleId,
      ),
    ).toEqual({
      correction: null,
      correctionLockVersion: 0,
      missing: [...talentRoleBriefMissingParts],
      outcome: "not_ready",
      roleId,
      ruleFunction: null,
    });
  });

  it("passes role_not_found and actor_forbidden through", async () => {
    for (const outcome of ["role_not_found", "actor_forbidden"] as const) {
      expect(
        await loadTalentRoleBriefForMember(
          memberPort({ outcome }),
          actor,
          roleId,
        ),
      ).toEqual({ outcome });
    }
  });
});

describe("setTalentRoleFunction", () => {
  it("passes the command and the result through", async () => {
    const port = memberPort({ outcome: "role_not_found" });
    const command = {
      correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      expectedLockVersion: 0,
      functionKey: "sales",
      roleId,
    } as const;
    expect(await setTalentRoleFunction(port, actor, command)).toEqual({
      functionKey: "sales",
      lockVersion: 1,
      outcome: "set",
    });
    expect(port.setTalentRoleFunction).toHaveBeenCalledWith(actor, command);
  });
});

describe("talent function labels", () => {
  it("maps only to labels the Crustdata account returned", () => {
    const vocabulary: readonly string[] = sourcingFunctionVocabulary;
    for (const label of Object.values(talentFunctionCrustdataLabels)) {
      if (label !== null) expect(vocabulary).toContain(label);
    }
  });

  it("maps every label the account returned to exactly one function", () => {
    const mapped = Object.values(talentFunctionCrustdataLabels).filter(
      (label): label is string => label !== null,
    );
    for (const label of sourcingFunctionVocabulary) {
      expect(mapped.filter((candidate) => candidate === label)).toHaveLength(1);
    }
    expect(mapped).toHaveLength(sourcingFunctionVocabulary.length);
  });
});
