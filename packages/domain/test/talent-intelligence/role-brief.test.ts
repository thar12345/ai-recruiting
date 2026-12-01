import { describe, expect, it } from "vitest";

import {
  decideTalentRoleBrief,
  talentRoleBriefFingerprint,
  talentRoleBriefFingerprintVersion,
  talentRoleBriefMissingParts,
  type TalentRoleBriefContent,
  type TalentRoleBriefInputs,
} from "../../src/index.js";

const approvedAt = new Date("2026-11-01T10:00:00.000Z");

function inputs(
  overrides: Partial<TalentRoleBriefInputs> = {},
): TalentRoleBriefInputs {
  return {
    approved: {
      locationRules: [{ key: "loc-1", text: "Remote in Europe" }],
      mustHaves: [
        { key: "must-1", text: "Five years of Go" },
        { key: "must-2", text: "Has led a team" },
      ],
      seniorityBand: {
        levelMax: "lead",
        levelMin: "senior",
        yearsMax: 12,
        yearsMin: 5,
      },
      source: {
        approvedAt,
        kind: "role_brain",
        versionId: "11111111-1111-4111-8111-111111111111",
        versionNumber: 3,
      },
      targetCompanies: [{ key: "target-1", text: "Acme Robotics" }],
    },
    clientStage: {
      fundingTotalUsd: 40_000_000,
      growthBasisPoints: 18_000,
      headcount: 120,
      latestRound: "series_b",
      latestRoundOn: "2026-03-01",
      source: "provider",
    },
    companyDomain: "client.example",
    companyId: "22222222-2222-4222-8222-222222222222",
    companyName: "Client Co",
    functionCorrection: null,
    roleId: "33333333-3333-4333-8333-333333333333",
    roleTitle: "Staff Engineer",
    ...overrides,
  };
}

function readyContent(
  overrides: Partial<TalentRoleBriefInputs> = {},
): TalentRoleBriefContent {
  const decision = decideTalentRoleBrief(inputs(overrides));
  if (decision.outcome !== "ready") throw new Error("expected a ready brief");
  return decision.content;
}

function withApproved(
  change: Partial<NonNullable<TalentRoleBriefInputs["approved"]>>,
): Partial<TalentRoleBriefInputs> {
  const approved = inputs().approved;
  if (approved === null) throw new Error("fixture");
  return { approved: { ...approved, ...change } };
}

describe("decideTalentRoleBrief", () => {
  it("is ready with the rule's function, the band's levels and the approved items", () => {
    const decision = decideTalentRoleBrief(inputs());
    expect(decision.outcome).toBe("ready");
    if (decision.outcome !== "ready") return;
    expect(decision.content).toMatchObject({
      companyDomain: "client.example",
      companyName: "Client Co",
      function: { key: "engineering", source: "rule" },
      locationRules: ["Remote in Europe"],
      seniority: { max: "lead", min: "senior" },
      title: "Staff Engineer",
    });
    expect(decision.content.source.versionNumber).toBe(3);
    expect(decision.content.mustHaves.map((item) => item.text)).toEqual([
      "Five years of Go",
      "Has led a team",
    ]);
    expect(decision.content.clientStage?.headcount).toBe(120);
  });

  it("is ready without a client stage", () => {
    const content = readyContent({ clientStage: null });
    expect(content.clientStage).toBeNull();
  });

  it("names the approved Role Brain and the band when there is no approved version", () => {
    expect(decideTalentRoleBrief(inputs({ approved: null }))).toEqual({
      missing: ["approved_role_brain", "seniority_band"],
      outcome: "not_ready",
    });
  });

  it("names only the band when the approved version has none", () => {
    expect(
      decideTalentRoleBrief(inputs(withApproved({ seniorityBand: null }))),
    ).toEqual({ missing: ["seniority_band"], outcome: "not_ready" });
  });

  it("names the function when no rule matches and nobody corrected it", () => {
    expect(decideTalentRoleBrief(inputs({ roleTitle: "Manager" }))).toEqual({
      missing: ["function"],
      outcome: "not_ready",
    });
  });

  it("lists every missing part once, in the fixed order", () => {
    const decision = decideTalentRoleBrief(
      inputs({ approved: null, roleTitle: "Founder" }),
    );
    expect(decision).toEqual({
      missing: [...talentRoleBriefMissingParts],
      outcome: "not_ready",
    });
  });

  it("lets a Member's correction beat the rule", () => {
    const content = readyContent({ functionCorrection: "product" });
    expect(content.function).toEqual({ key: "product", source: "member" });
  });

  it("accepts a correction to other, which no rule gives", () => {
    const content = readyContent({ functionCorrection: "other" });
    expect(content.function).toEqual({ key: "other", source: "member" });
  });

  it("is ready for an unknown title once a Member corrected it", () => {
    const content = readyContent({
      functionCorrection: "operations",
      roleTitle: "Manager",
    });
    expect(content.function.key).toBe("operations");
  });
});

describe("talentRoleBriefFingerprint", () => {
  it("is 64 lower-case hex characters and stable", async () => {
    const first = await talentRoleBriefFingerprint(readyContent());
    const second = await talentRoleBriefFingerprint(readyContent());
    expect(first).toMatch(/^[0-9a-f]{64}$/u);
    expect(second).toBe(first);
    expect(talentRoleBriefFingerprintVersion).toBe(1);
  });

  it("does not change with the version, the approval time, the stable keys or the function source", async () => {
    const base = await talentRoleBriefFingerprint(readyContent());
    const otherSource = await talentRoleBriefFingerprint(
      readyContent(
        withApproved({
          locationRules: [{ key: "x-1", text: "Remote in Europe" }],
          mustHaves: [
            { key: "x-2", text: "Five years of Go" },
            { key: "x-3", text: "Has led a team" },
          ],
          source: {
            approvedAt: new Date("2027-01-01T00:00:00.000Z"),
            kind: "role_brain",
            versionId: "44444444-4444-4444-8444-444444444444",
            versionNumber: 9,
          },
          targetCompanies: [{ key: "x-4", text: "Acme Robotics" }],
        }),
      ),
    );
    expect(otherSource).toBe(base);
    const corrected = await talentRoleBriefFingerprint(
      readyContent({ functionCorrection: "engineering" }),
    );
    expect(corrected).toBe(base);
  });

  it("changes with each field a job reads", async () => {
    const base = await talentRoleBriefFingerprint(readyContent());
    const approved = inputs().approved;
    const stage = inputs().clientStage;
    if (approved === null || stage === null) throw new Error("fixture");
    const band = approved.seniorityBand;
    if (band === null) throw new Error("fixture");
    const variants: Partial<TalentRoleBriefInputs>[] = [
      { roleTitle: "Principal Engineer" },
      { companyName: "Client Company" },
      { companyDomain: null },
      { functionCorrection: "research" },
      withApproved({ seniorityBand: { ...band, levelMin: "mid" } }),
      withApproved({ seniorityBand: { ...band, levelMax: "manager" } }),
      withApproved({ locationRules: [{ key: "a", text: "Remote in the US" }] }),
      withApproved({
        mustHaves: [
          { key: "must-2", text: "Has led a team" },
          { key: "must-1", text: "Five years of Go" },
        ],
      }),
      withApproved({
        mustHaves: [{ key: "must-1", text: "Five years of Go" }],
      }),
      withApproved({ targetCompanies: [] }),
      { clientStage: null },
      { clientStage: { ...stage, headcount: 121 } },
      { clientStage: { ...stage, growthBasisPoints: null } },
      { clientStage: { ...stage, latestRound: "series_c" } },
      { clientStage: { ...stage, latestRoundOn: "2026-03-02" } },
      { clientStage: { ...stage, fundingTotalUsd: 40_000_001 } },
    ];
    const seen = new Set<string>([base]);
    for (const variant of variants) {
      const fingerprint = await talentRoleBriefFingerprint(
        readyContent(variant),
      );
      expect(seen.has(fingerprint)).toBe(false);
      seen.add(fingerprint);
    }
  });

  it("does not change with the band's years or the stage's source", async () => {
    const base = await talentRoleBriefFingerprint(readyContent());
    const approved = inputs().approved;
    const stage = inputs().clientStage;
    if (approved === null || stage === null) throw new Error("fixture");
    const band = approved.seniorityBand;
    if (band === null) throw new Error("fixture");
    expect(
      await talentRoleBriefFingerprint(
        readyContent({
          ...withApproved({ seniorityBand: { ...band, yearsMax: 20 } }),
          clientStage: { ...stage, source: "member" },
        }),
      ),
    ).toBe(base);
  });
});
