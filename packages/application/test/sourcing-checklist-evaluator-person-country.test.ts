import { describe, expect, it } from "vitest";

import {
  sourcingChecklistEvaluatorVersion,
  sourcingChecklistEvidenceV7Schema,
  sourcingChecklistSpecV2Schema,
} from "@provena/contracts";

import { evaluateSourcingChecklist } from "../src/sourcing-checklist-evaluator.ts";

// PRO-494: "located in one of these countries" is decided in code from the
// person's own location text. Synthetic people throughout.

const asOfDateUtc = "2026-11-14";

function specV2(requirements: readonly Record<string, unknown>[]) {
  return sourcingChecklistSpecV2Schema.parse({
    definitions: [],
    kind: "checklist",
    notes: { answers: [], assumptions: [] },
    queryPlan: {
      schemaVersion: 1,
      variants: [{ numResults: 10, query: "synthetic engineers" }],
    },
    ranking: [],
    requirements: requirements.map((rule, index) => ({
      allowance: { max: null, min: null },
      id: `req-${String(index)}`,
      label: `Requirement ${String(index)}`,
      origin: "member",
      rule,
    })),
    schemaVersion: 2,
  });
}

const inUnitedStates = { countryCodes: ["US"], kind: "person_country" };

function status(location: string | null, rule: Record<string, unknown>) {
  const [result] = evaluateSourcingChecklist(
    specV2([rule]),
    [
      {
        profileJson: {
          currentEmployment: [],
          exaPersonId: "synthetic-person-1",
          fullName: "Avery Quillfeather",
          location,
          pastEmployment: [],
          schemaVersion: 5,
          schools: [],
        },
        providerRank: 1,
      },
    ],
    { asOfDateUtc },
  );
  return result!;
}

describe("a person_country requirement", () => {
  it("passes a location that names the United States in any common form", () => {
    for (const location of [
      "Austin, TX",
      "Austin, Texas, United States",
      "United States",
      "USA",
      "Remote, United States",
    ]) {
      const result = status(location, inUnitedStates);
      expect(result.checklistEvidence.requirements[0]!.status, location).toBe(
        "pass",
      );
      expect(result.band, location).toBe("match");
    }
  });

  it("fails a location in another country and hides the person", () => {
    for (const location of ["Berlin, Germany", "Toronto, ON", "London, UK"]) {
      const result = status(location, inUnitedStates);
      expect(result.checklistEvidence.requirements[0]!.status, location).toBe(
        "fail",
      );
      expect(result.band, location).not.toBe("match");
    }
  });

  it("passes any listed country, not only the first", () => {
    const result = status("Toronto, ON", {
      countryCodes: ["US", "CA"],
      kind: "person_country",
    });
    expect(result.checklistEvidence.requirements[0]!.status).toBe("pass");
  });

  it("leaves a missing, remote or metro-area location unverified and never a match", () => {
    for (const location of [
      null,
      "",
      "Remote",
      "Greater Boston Area",
      "San Francisco Bay Area",
    ]) {
      const result = status(location, inUnitedStates);
      expect(
        result.checklistEvidence.requirements[0]!.status,
        String(location),
      ).toBe("unverified");
      expect(result.band, String(location)).toBe("near_miss");
    }
  });

  it("negates through a not group and keeps an unverified location unverified", () => {
    const notUnitedStates = {
      kind: "group",
      op: "not",
      rules: [inUnitedStates],
    };
    expect(
      status("Berlin, Germany", notUnitedStates).checklistEvidence
        .requirements[0]!.status,
    ).toBe("pass");
    expect(
      status("Austin, TX", notUnitedStates).checklistEvidence.requirements[0]!
        .status,
    ).toBe("fail");
    expect(
      status("Remote", notUnitedStates).checklistEvidence.requirements[0]!
        .status,
    ).toBe("unverified");
  });
});

describe("named employers and truncated history", () => {
  const acme = {
    companyIds: ["acme-id"],
    kind: "employer",
    quantifier: "any",
    values: ["Acme"],
  };
  const withHistory = (collectionEvidence: unknown) => {
    const [result] = evaluateSourcingChecklist(
      specV2([acme]),
      [
        {
          profileJson: {
            collectionEvidence,
            currentEmployment: [],
            fullName: "Avery Quillfeather",
            location: "Austin, TX",
            pastEmployment: [],
            schemaVersion: 4,
            schools: [],
          },
          providerRank: 1,
        },
      ],
      { asOfDateUtc },
    );
    return result!.checklistEvidence.requirements[0]!.status;
  };

  it("stays unverified when the employment history was cut or its completeness is unknown", () => {
    expect(withHistory({ employmentTruncated: true })).toBe("unverified");
    expect(withHistory(null)).toBe("unverified");
  });

  it("fails a miss only when the history is known to be complete", () => {
    expect(withHistory({ employmentTruncated: false })).toBe("fail");
  });
});

describe("evaluator version 4", () => {
  it("is the version written into fresh evidence", () => {
    expect(sourcingChecklistEvaluatorVersion).toBe(4);
    const result = status("Austin, TX", inUnitedStates);
    expect(result.checklistEvidence.evaluatorVersion).toBe(4);
    expect(
      sourcingChecklistEvidenceV7Schema.safeParse(result.checklistEvidence)
        .success,
    ).toBe(true);
  });
});
