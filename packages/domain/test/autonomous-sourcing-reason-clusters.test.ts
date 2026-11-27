import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/reason-clusters.vectors.json" with { type: "json" };
import {
  autonomousSourcingPersonaRewriteReasonCodes,
  autonomousSourcingRejectClusterDefaults,
  autonomousSourcingRejectClusterRanges,
  autonomousSourcingRejectReasonPersonaHints,
  autonomousSourcingRejectReasonCodes,
  findAutonomousSourcingRejectClusters,
  isAutonomousSourcingCompanyTooStrong,
} from "../src/index.js";

describe("autonomous sourcing reject cluster catalogue", () => {
  it("lets a persona act on four quick picks", () => {
    expect([...autonomousSourcingPersonaRewriteReasonCodes]).toEqual([
      "wrong_level",
      "wrong_background",
      "job_hopper",
      "location",
    ]);
    for (const code of autonomousSourcingPersonaRewriteReasonCodes) {
      expect(autonomousSourcingRejectReasonCodes).toContain(code);
    }
  });

  it("needs 3 rejects, half of them agreeing", () => {
    expect(autonomousSourcingRejectClusterDefaults).toEqual({
      minRejects: 3,
      sharePercent: 50,
    });
    expect(autonomousSourcingRejectClusterRanges).toEqual({
      minRejects: [1, 1000],
      sharePercent: [1, 100],
    });
  });

  it("hints at a persona field for exactly the codes a rewrite acts on", () => {
    expect(
      Object.keys(autonomousSourcingRejectReasonPersonaHints).sort(),
    ).toEqual([...autonomousSourcingRejectReasonCodes].sort());
    for (const code of autonomousSourcingRejectReasonCodes) {
      const acts = (
        autonomousSourcingPersonaRewriteReasonCodes as readonly string[]
      ).includes(code);
      expect(autonomousSourcingRejectReasonPersonaHints[code] !== null).toBe(
        acts,
      );
    }
  });

  it("gives no direction to a level, which says neither too junior nor too senior", () => {
    expect(autonomousSourcingRejectReasonPersonaHints.wrong_level).toEqual({
      direction: null,
      fields: ["experienceYears", "titles"],
    });
    expect(autonomousSourcingRejectReasonPersonaHints.job_hopper).toEqual({
      direction: "higher",
      fields: ["minTenureMonths"],
    });
    expect(autonomousSourcingRejectReasonPersonaHints.wrong_background).toEqual(
      {
        direction: null,
        fields: ["titles", "education"],
      },
    );
    expect(autonomousSourcingRejectReasonPersonaHints.location).toEqual({
      direction: null,
      fields: ["locations"],
    });
  });
});

describe("shared SQL and TypeScript reject cluster vectors", () => {
  it.each(vectors.clusters)(
    "reads $name",
    ({ expected, minRejects, rejects, sharePercent }) => {
      expect(
        findAutonomousSourcingRejectClusters(rejects, {
          minRejects,
          sharePercent,
        }),
      ).toEqual(expected);
    },
  );
});

describe("shared SQL and TypeScript company too strong vectors", () => {
  it.each(vectors.tooStrong)(
    "reads $name",
    ({ expected, minRejects, pinned, rejects, sharePercent }) => {
      expect(
        isAutonomousSourcingCompanyTooStrong(
          rejects,
          { minRejects, sharePercent },
          pinned,
        ),
      ).toBe(expected);
    },
  );

  it("is a company pick no persona rewrite acts on", () => {
    expect(
      autonomousSourcingRejectReasonPersonaHints.company_too_strong,
    ).toBeNull();
    expect(
      (
        autonomousSourcingPersonaRewriteReasonCodes as readonly string[]
      ).includes("company_too_strong"),
    ).toBe(false);
  });
});

describe("a reject that carries a code twice", () => {
  it("counts once", () => {
    expect(
      findAutonomousSourcingRejectClusters(
        [["job_hopper", "job_hopper"], ["location"], ["location"]],
        autonomousSourcingRejectClusterDefaults,
      ),
    ).toEqual([{ code: "location", ofRejects: 3, rejects: 2 }]);
  });
});
