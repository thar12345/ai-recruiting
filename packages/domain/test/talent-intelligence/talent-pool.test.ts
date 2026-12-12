import { describe, expect, it } from "vitest";

import vectors from "../../src/talent-intelligence/talent-pool.vectors.json" with { type: "json" };
import {
  decideTalentPoolEntry,
  roleBrainSeniorityLevels,
  talentPoolClosedReasons,
  talentPoolEndedBy,
  talentPoolEntryKinds,
  talentPoolFurthestStage,
  talentPoolFurthestStageRank,
  talentPoolFurthestStages,
  talentPoolLocationVerdict,
  talentPoolMatchReasonKey,
  talentPoolMatchReasonKeys,
  talentPoolRevisitAfter,
  talentPoolSeniorityFits,
  talentPoolSourcedFoundPaths,
  talentPoolTimingChips,
  talentRoleLocationCountries,
  triageNotInterestedChips,
  type TalentPoolUnitFacts,
} from "../../src/index.js";

describe("talent pool vectors", () => {
  it("decides every entry the way the database does", () => {
    for (const vector of vectors.entryDecisions) {
      const decision = decideTalentPoolEntry(
        vector.facts as TalentPoolUnitFacts,
      );
      const actual =
        decision.outcome === "entry"
          ? {
              endedBy: decision.endedBy,
              kind: decision.kind,
              notEnteredCode: null,
            }
          : { endedBy: null, kind: null, notEnteredCode: decision.code };
      expect(actual, vector.name).toEqual(vector.expected);
    }
  });

  it("covers every way a unit can end without an entry", () => {
    const codes = new Set(
      vectors.entryDecisions.map((vector) => vector.expected.notEnteredCode),
    );
    for (const code of [
      "no_candidacy",
      "hired",
      "not_cpl_approved",
      "not_sourced_by_provena",
      "closed_by_reply",
      "in_progress",
    ]) {
      expect(codes.has(code), code).toBe(true);
    }
    const endings = new Set(
      vectors.entryDecisions.map((vector) => vector.expected.endedBy),
    );
    for (const ended of talentPoolEndedBy) {
      expect(endings.has(ended), ended).toBe(true);
    }
  });

  it("finds the furthest stage the way the database does", () => {
    for (const vector of vectors.furthestStages) {
      expect(talentPoolFurthestStage(vector)).toBe(vector.expected);
    }
  });

  it("adds months to a date the way the database does", () => {
    for (const vector of vectors.revisitDates) {
      expect(talentPoolRevisitAfter(vector.endedOn, vector.months)).toBe(
        vector.expected,
      );
    }
  });

  it("fits seniority the way the database does", () => {
    for (const vector of vectors.seniorityFits) {
      expect(talentPoolSeniorityFits(vector.role, vector.person)).toBe(
        vector.expected,
      );
    }
  });
});

describe("the talent pool vocabularies", () => {
  it("keeps the timing chips inside the not-interested chips and leaves the others out", () => {
    for (const chip of talentPoolTimingChips) {
      expect(triageNotInterestedChips as readonly string[]).toContain(chip);
    }
    for (const chip of ["comp_too_low", "wrong_location", "wrong_seniority"]) {
      expect(talentPoolTimingChips as readonly string[]).not.toContain(chip);
    }
  });

  it("ranks the stages from the CPL approval to the offer", () => {
    expect(talentPoolFurthestStages).toEqual([
      "cpl_approved",
      "sent_to_client",
      "client_approved",
      "interviewed",
      "reached_offer",
    ]);
    expect(talentPoolFurthestStageRank("reached_offer")).toBe(4);
    expect(talentPoolFurthestStageRank("cpl_approved")).toBe(0);
  });

  it("takes only people a search found", () => {
    expect(talentPoolSourcedFoundPaths).toEqual([
      "autonomous_search",
      "chat_search",
    ]);
  });

  it("closes an entry for five reasons", () => {
    expect(talentPoolClosedReasons).toEqual([
      "hired",
      "complaint",
      "merged",
      "no_usable_profile",
      "no_longer_eligible",
    ]);
    expect(talentPoolEntryKinds).toEqual(["second_in_line", "not_now"]);
  });

  it("refuses a revisit date that is not a real date", () => {
    expect(() => talentPoolRevisitAfter("2026-02-30", 1)).toThrow(RangeError);
    expect(() => talentPoolRevisitAfter("26-02-01", 1)).toThrow(RangeError);
    expect(() => talentPoolRevisitAfter("2026-02-01", -1)).toThrow(RangeError);
    expect(() => talentPoolRevisitAfter("2026-02-01", 1.5)).toThrow(RangeError);
  });

  it("never fits a level that is not on the ladder", () => {
    for (const level of roleBrainSeniorityLevels) {
      expect(
        talentPoolSeniorityFits(
          { max: "executive", min: "junior" },
          { max: level, min: level },
        ),
      ).toBe(true);
      expect(
        talentPoolSeniorityFits(
          { max: level, min: level },
          { max: "unknown", min: "unknown" },
        ),
      ).toBe(false);
    }
  });
});

describe("talentPoolMatchReasonKey", () => {
  it("has 26 keys and a not-now match has one of them", () => {
    expect(talentPoolMatchReasonKeys).toHaveLength(26);
    expect(new Set(talentPoolMatchReasonKeys).size).toBe(26);
    expect(
      talentPoolMatchReasonKey({
        endedBy: "not_now_reply",
        furthestStage: "cpl_approved",
        kind: "not_now",
        originRoleFilled: false,
      }),
    ).toBe("not_now");
  });

  it("derives every key from the parts of a second-in-line match", () => {
    const derived = new Set<string>(["not_now"]);
    for (const furthestStage of talentPoolFurthestStages) {
      for (const endedBy of [
        "client_passed",
        "rejected_by_client",
        "offer_declined",
        "role_closed",
      ] as const) {
        for (const originRoleFilled of [false, true]) {
          derived.add(
            talentPoolMatchReasonKey({
              endedBy,
              furthestStage,
              kind: "second_in_line",
              originRoleFilled,
            }),
          );
        }
      }
    }
    expect([...derived].sort()).toEqual([...talentPoolMatchReasonKeys].sort());
  });

  it("lets a Role someone else filled win over the ended-by word", () => {
    expect(
      talentPoolMatchReasonKey({
        endedBy: "client_passed",
        furthestStage: "interviewed",
        kind: "second_in_line",
        originRoleFilled: true,
      }),
    ).toBe("second_in_line.interviewed.role_filled");
  });
});

describe("the location rule", () => {
  it("reads no rules as anywhere", () => {
    expect(talentRoleLocationCountries([])).toEqual({ kind: "any" });
  });

  it("reads the countries the rules name", () => {
    expect(talentRoleLocationCountries(["Based in the US or Canada"])).toEqual({
      codes: ["CA", "US"],
      kind: "countries",
    });
    expect(talentRoleLocationCountries(["Hybrid, Berlin, Germany"])).toEqual({
      codes: ["DE"],
      kind: "countries",
    });
  });

  it("cannot read a city, a lower-case us or a rule that excludes", () => {
    expect(talentRoleLocationCountries(["join us in London"])).toEqual({
      kind: "unknown",
    });
    expect(talentRoleLocationCountries(["Not in India"])).toEqual({
      kind: "unknown",
    });
    expect(
      talentRoleLocationCountries(["Remote in the US", "Not Texas"]),
    ).toEqual({ kind: "unknown" });
  });

  it("reads anywhere, worldwide and global as anywhere", () => {
    for (const rule of ["Remote, anywhere", "Worldwide", "Global team"]) {
      expect(talentRoleLocationCountries([rule]), rule).toEqual({
        kind: "any",
      });
    }
  });

  it("drops a match only for a known mismatch", () => {
    const us = talentRoleLocationCountries(["US"]);
    expect(talentPoolLocationVerdict(us, "Austin, TX")).toBe("compatible");
    expect(talentPoolLocationVerdict(us, "Paris, France")).toBe("incompatible");
    expect(talentPoolLocationVerdict(us, "Greater Boston Area")).toBe(
      "unchecked",
    );
    expect(talentPoolLocationVerdict(us, null)).toBe("unchecked");
    expect(talentPoolLocationVerdict({ kind: "any" }, "Paris, France")).toBe(
      "compatible",
    );
    expect(
      talentPoolLocationVerdict({ kind: "unknown" }, "Paris, France"),
    ).toBe("unchecked");
  });
});
