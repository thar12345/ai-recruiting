import { describe, expect, it } from "vitest";

import vectors from "../../src/talent-intelligence/role-function.vectors.json" with { type: "json" };
import {
  classifyTalentRoleFunction,
  isTalentFunctionKey,
  normalizeTalentRoleTitle,
  talentFunctionCrustdataLabels,
  talentFunctionKeys,
  talentFunctionTitleRules,
} from "../../src/index.js";

describe("talent role function vectors", () => {
  it("has the vectors this suite expects", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(vectors.titleFunctions.length).toBeGreaterThanOrEqual(40);
  });

  it.each(vectors.titleFunctions)("reads $title as $expected", (vector) => {
    expect(classifyTalentRoleFunction(vector.title)).toBe(vector.expected);
  });

  it("covers every function a rule can give", () => {
    const ruleKeys = new Set(
      talentFunctionTitleRules.map((rule) => rule.functionKey),
    );
    const expected = new Set(
      vectors.titleFunctions.flatMap((vector) =>
        vector.expected === null ? [] : [vector.expected],
      ),
    );
    expect(expected).toEqual(ruleKeys);
  });
});

describe("talent role function catalogue", () => {
  it("never gives other from a rule", () => {
    expect(
      talentFunctionTitleRules.some(
        (rule) => (rule.functionKey as string) === "other",
      ),
    ).toBe(false);
    for (const vector of vectors.titleFunctions) {
      expect(classifyTalentRoleFunction(vector.title)).not.toBe("other");
    }
  });

  it("recognises exactly the listed keys", () => {
    for (const key of talentFunctionKeys) {
      expect(isTalentFunctionKey(key)).toBe(true);
    }
    expect(isTalentFunctionKey("data")).toBe(false);
    expect(isTalentFunctionKey("Sales")).toBe(false);
    expect(isTalentFunctionKey(null)).toBe(false);
    expect(new Set(talentFunctionKeys).size).toBe(talentFunctionKeys.length);
  });

  it("gives every key a label entry and no two keys one label", () => {
    expect(Object.keys(talentFunctionCrustdataLabels).sort()).toEqual(
      [...talentFunctionKeys].sort(),
    );
    const labels = Object.values(talentFunctionCrustdataLabels).filter(
      (label): label is string => label !== null,
    );
    expect(new Set(labels).size).toBe(labels.length);
    expect(talentFunctionCrustdataLabels.other).toBeNull();
  });

  it("normalises a title before matching", () => {
    expect(normalizeTalentRoleTitle("  FP&A / Vice-President,  Ops ")).toBe(
      "fp a vice president ops",
    );
  });
});
