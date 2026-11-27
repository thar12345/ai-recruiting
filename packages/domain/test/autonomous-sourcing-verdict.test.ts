import { describe, expect, it } from "vitest";

import {
  autonomousProfileTexts,
  autonomousSourcingReadings,
  autonomousSourcingSeniorityFits,
  autonomousSourcingVerdicts,
  boundAutonomousVerdict,
  evidenceAppearsInProfile,
  type AutonomousSourcingMustHaveAnswer,
  type AutonomousSourcingReading,
  type AutonomousSourcingSeniorityFit,
  type AutonomousSourcingVerdict,
} from "../src/index.js";

const profileTexts = [
  "Staff Engineer",
  "Acme Payments",
  "Led a team of 12 engineers running card payment systems in London.",
  "Previously a junior developer at Beta Bank.",
];

function answer(
  stableKey: string,
  reading: AutonomousSourcingReading,
  evidence: string | null,
): AutonomousSourcingMustHaveAnswer {
  return { evidence, reading, stableKey };
}

const mustHaveKeys = ["must_have:1", "must_have:2"];
const led = "led a team of 12 engineers";
const payments = "card payment systems";

describe("evidenceAppearsInProfile", () => {
  it("accepts an excerpt after case, whitespace, quote and ellipsis normalization", () => {
    expect(
      evidenceAppearsInProfile(
        "“Led   a team of 12\nengineers…”",
        profileTexts,
      ),
    ).toBe(true);
    expect(evidenceAppearsInProfile("STAFF ENGINEER", profileTexts)).toBe(true);
    expect(
      evidenceAppearsInProfile("...card payment systems...", profileTexts),
    ).toBe(true);
  });

  it("rejects text the profile does not contain", () => {
    expect(evidenceAppearsInProfile("Led a team of 40", profileTexts)).toBe(
      false,
    );
    expect(evidenceAppearsInProfile("Acme Payments Beta", profileTexts)).toBe(
      false,
    );
  });

  it("does not stitch an excerpt together from two texts", () => {
    expect(
      evidenceAppearsInProfile("Staff Engineer Acme Payments", profileTexts),
    ).toBe(false);
  });

  it("never counts an excerpt too short to prove anything", () => {
    expect(evidenceAppearsInProfile("a", profileTexts)).toBe(false);
    expect(evidenceAppearsInProfile("  “” ", profileTexts)).toBe(false);
  });
});

describe("autonomousProfileTexts", () => {
  it("collects every string at any depth and ignores keys and numbers", () => {
    expect(
      autonomousProfileTexts({
        currentTitle: "Staff Engineer",
        pastEmployment: [{ employerName: "Beta Bank", companyId: 4 }],
        profileText: null,
        schools: [{ name: "State University" }],
      }),
    ).toEqual(["Staff Engineer", "Beta Bank", "State University"]);
  });
});

describe("boundAutonomousVerdict", () => {
  const bound = (
    readings: readonly AutonomousSourcingMustHaveAnswer[],
    modelVerdict: AutonomousSourcingVerdict,
    options: {
      keys?: readonly string[];
      hits?: readonly { stableKey: string; evidence: string }[];
      fit?: AutonomousSourcingSeniorityFit | null;
    } = {},
  ) =>
    boundAutonomousVerdict({
      antiPatternHits: options.hits ?? [],
      modelVerdict,
      mustHaveKeys: options.keys ?? mustHaveKeys,
      profileTexts,
      readings,
      seniorityFit: options.fit ?? null,
    });

  const bothMet = [
    answer("must_have:1", "met", led),
    answer("must_have:2", "met", payments),
  ];

  it("keeps strong when every must-have is met on evidence and nothing is hit", () => {
    const result = bound(bothMet, "strong");
    expect(result.finalVerdict).toBe("strong");
    expect(result.readings.map((reading) => reading.reading)).toEqual([
      "met",
      "met",
    ]);
  });

  it("gives no for any not_met reading whatever the model said", () => {
    for (const modelVerdict of autonomousSourcingVerdicts) {
      const result = bound(
        [
          answer("must_have:1", "met", led),
          answer("must_have:2", "not_met", "junior developer at Beta Bank"),
        ],
        modelVerdict,
      );
      expect(result.finalVerdict).toBe("no");
    }
  });

  it("gives no for any anti-pattern hit with evidence in the profile", () => {
    const result = bound(bothMet, "strong", {
      hits: [{ evidence: "Beta Bank", stableKey: "anti_pattern:1" }],
    });
    expect(result.finalVerdict).toBe("no");
    expect(result.antiPatternHits).toEqual([
      { evidence: "Beta Bank", stableKey: "anti_pattern:1" },
    ]);
  });

  it("caps at maybe when a must-have cannot be told", () => {
    const result = bound(
      [
        answer("must_have:1", "met", led),
        answer("must_have:2", "cant_tell", null),
      ],
      "strong",
    );
    expect(result.finalVerdict).toBe("maybe");
  });

  it("never raises the model's verdict", () => {
    expect(bound(bothMet, "maybe").finalVerdict).toBe("maybe");
    expect(bound(bothMet, "no").finalVerdict).toBe("no");
    expect(
      bound([answer("must_have:1", "cant_tell", null)], "maybe", {
        keys: ["must_have:1"],
      }).finalVerdict,
    ).toBe("maybe");
  });

  it("reads a met or not_met with no evidence as cant_tell", () => {
    const result = bound(
      [
        answer("must_have:1", "met", null),
        answer("must_have:2", "not_met", ""),
      ],
      "strong",
    );
    expect(result.readings).toEqual([
      {
        evidence: null,
        modelReading: "met",
        reading: "cant_tell",
        stableKey: "must_have:1",
      },
      {
        evidence: null,
        modelReading: "not_met",
        reading: "cant_tell",
        stableKey: "must_have:2",
      },
    ]);
    expect(result.finalVerdict).toBe("maybe");
  });

  it("reads evidence the profile does not contain as cant_tell and drops it", () => {
    const result = bound(
      [
        answer("must_have:1", "met", "ran the payments team at Gamma Corp"),
        answer("must_have:2", "not_met", "never worked on cards"),
      ],
      "no",
    );
    expect(result.readings.map((reading) => reading.reading)).toEqual([
      "cant_tell",
      "cant_tell",
    ]);
    expect(result.readings.map((reading) => reading.evidence)).toEqual([
      null,
      null,
    ]);
    // An invented not_met cannot hide a person, so only the model's own no stands.
    expect(result.finalVerdict).toBe("no");
    expect(
      bound(
        [
          answer("must_have:1", "met", led),
          answer("must_have:2", "not_met", "never worked on cards"),
        ],
        "strong",
      ).finalVerdict,
    ).toBe("maybe");
  });

  it("reads a must-have the model did not answer as cant_tell", () => {
    const result = bound([answer("must_have:1", "met", led)], "strong");
    expect(result.readings[1]).toEqual({
      evidence: null,
      modelReading: "cant_tell",
      reading: "cant_tell",
      stableKey: "must_have:2",
    });
    expect(result.finalVerdict).toBe("maybe");
  });

  it("ignores an answer for a key that is not a must-have and keeps order", () => {
    const result = bound(
      [
        answer("must_have:9", "met", led),
        answer("must_have:2", "met", payments),
        answer("must_have:1", "met", led),
      ],
      "strong",
    );
    expect(result.readings.map((reading) => reading.stableKey)).toEqual([
      "must_have:1",
      "must_have:2",
    ]);
    expect(result.finalVerdict).toBe("strong");
  });

  it("drops an anti-pattern hit it cannot verify and caps at maybe", () => {
    const result = bound(bothMet, "strong", {
      hits: [
        { evidence: "fired from three jobs", stableKey: "anti_pattern:1" },
      ],
    });
    expect(result.antiPatternHits).toEqual([]);
    expect(result.finalVerdict).toBe("maybe");
  });

  it("caps at maybe when the Role Brain has no must-have", () => {
    const result = bound([], "strong", { keys: [] });
    expect(result.readings).toEqual([]);
    expect(result.finalVerdict).toBe("maybe");
    expect(bound([], "no", { keys: [] }).finalVerdict).toBe("no");
  });

  it("covers the whole table of reading sets and model verdicts", () => {
    const readingSets: Record<
      string,
      readonly [readonly AutonomousSourcingReading[], AutonomousSourcingVerdict]
    > = {
      allMet: [["met", "met"], "strong"],
      cantTell: [["met", "cant_tell"], "maybe"],
      notMet: [["met", "not_met"], "no"],
      onlyCantTell: [["cant_tell", "cant_tell"], "maybe"],
    };
    const rank: Record<AutonomousSourcingVerdict, number> = {
      maybe: 1,
      no: 0,
      strong: 2,
    };
    for (const [readingList, cap] of Object.values(readingSets)) {
      for (const modelVerdict of autonomousSourcingVerdicts) {
        const readings = readingList.map((reading, index) =>
          answer(
            mustHaveKeys[index]!,
            reading,
            reading === "cant_tell" ? null : index === 0 ? led : payments,
          ),
        );
        const result = bound(readings, modelVerdict);
        const expected = rank[modelVerdict] <= rank[cap] ? modelVerdict : cap;
        expect(result.finalVerdict).toBe(expected);
      }
    }
    expect(autonomousSourcingReadings).toEqual(["met", "not_met", "cant_tell"]);
  });
});

describe("boundAutonomousVerdict and the seniority band", () => {
  const bothMet = [
    answer("must_have:1", "met", led),
    answer("must_have:2", "met", payments),
  ];
  const bound = (
    modelVerdict: AutonomousSourcingVerdict,
    fit: AutonomousSourcingSeniorityFit | null,
    readings: readonly AutonomousSourcingMustHaveAnswer[] = bothMet,
  ) =>
    boundAutonomousVerdict({
      antiPatternHits: [],
      modelVerdict,
      mustHaveKeys,
      profileTexts,
      readings,
      seniorityFit: fit,
    });

  it("caps every model verdict at no for a person below or above the band, by one rule", () => {
    for (const fit of ["below", "above"] as const) {
      for (const modelVerdict of autonomousSourcingVerdicts) {
        const result = bound(modelVerdict, fit);
        expect(result.finalVerdict).toBe("no");
        expect(result.seniorityCapped).toBe(modelVerdict !== "no");
      }
    }
  });

  it("gives below and above the same answer in every other respect", () => {
    for (const modelVerdict of autonomousSourcingVerdicts) {
      const below = bound(modelVerdict, "below");
      const above = bound(modelVerdict, "above");
      expect(below).toEqual(above);
    }
  });

  it("leaves a person within the band, of unknown level or with no band as the rules had them", () => {
    for (const fit of ["within", "unknown", null] as const) {
      for (const modelVerdict of autonomousSourcingVerdicts) {
        const result = bound(modelVerdict, fit);
        expect(result.finalVerdict).toBe(modelVerdict);
        expect(result.seniorityCapped).toBe(false);
      }
    }
  });

  it("never raises a verdict that another rule already lowered", () => {
    const notMet = [
      answer("must_have:1", "met", led),
      answer("must_have:2", "not_met", "junior developer at Beta Bank"),
    ];
    const cantTell = [
      answer("must_have:1", "met", led),
      answer("must_have:2", "cant_tell", null),
    ];
    for (const fit of autonomousSourcingSeniorityFits) {
      expect(bound("strong", fit, notMet).finalVerdict).toBe("no");
      expect(bound("strong", fit, cantTell).finalVerdict).toBe(
        fit === "below" || fit === "above" ? "no" : "maybe",
      );
      expect(bound("no", fit).finalVerdict).toBe("no");
    }
  });

  it("does not call a verdict the band capped when a must-have already made it no", () => {
    const notMet = [
      answer("must_have:1", "met", led),
      answer("must_have:2", "not_met", "junior developer at Beta Bank"),
    ];
    expect(bound("strong", "above", notMet).seniorityCapped).toBe(false);
  });

  it("keeps every reading and anti-pattern hit when the band caps the verdict", () => {
    const result = boundAutonomousVerdict({
      antiPatternHits: [],
      modelVerdict: "strong",
      mustHaveKeys,
      profileTexts,
      readings: bothMet,
      seniorityFit: "above",
    });
    expect(result.finalVerdict).toBe("no");
    expect(result.readings.map((reading) => reading.reading)).toEqual([
      "met",
      "met",
    ]);
  });
});
