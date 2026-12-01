import { autonomousSourcingPersonaSearchCodeCheckReasons } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  autonomousSourcingRolePersonaMatchCounts,
  matchAutonomousSourcingProfileToRolePersona,
  type AutonomousSourcingRolePersonaMatch,
  type AutonomousSourcingRolePersonaMatchCriteria,
} from "../src/autonomous-sourcing/index.js";
import vectors from "./autonomous-sourcing-role-persona-match.vectors.json" with { type: "json" };

type VectorCase = Readonly<{
  name: string;
  criteria?: Readonly<Record<string, unknown>>;
  profile?: Readonly<Record<string, unknown>>;
  expect: Readonly<
    | { matched: true; targetCompanyId: string | null }
    | { matched: false; reason: string }
  >;
}>;

const asOf = new Date(vectors.asOf);

function criteriaOf(
  patch: VectorCase["criteria"],
): AutonomousSourcingRolePersonaMatchCriteria {
  return {
    ...vectors.base.criteria,
    ...patch,
  } as AutonomousSourcingRolePersonaMatchCriteria;
}

function run(vector: VectorCase): AutonomousSourcingRolePersonaMatch {
  return matchAutonomousSourcingProfileToRolePersona(
    { ...vectors.base.profile, ...vector.profile },
    criteriaOf(vector.criteria),
    asOf,
  );
}

describe("matchAutonomousSourcingProfileToRolePersona", () => {
  it.each(vectors.cases as readonly VectorCase[])("$name", (vector) => {
    expect(run(vector)).toEqual(vector.expect);
  });

  it("has a vector that fails each code check reason, in the order the checks run", () => {
    const failing = (vectors.cases as readonly VectorCase[])
      .filter((vector) => !vector.expect.matched)
      .map((vector) => (vector.expect as { reason: string }).reason);
    for (const reason of autonomousSourcingPersonaSearchCodeCheckReasons) {
      expect(failing).toContain(reason);
    }
    const first = autonomousSourcingPersonaSearchCodeCheckReasons.map(
      (reason) => failing.indexOf(reason),
    );
    expect(first.every((index) => index >= 0)).toBe(true);
  });

  it("covers both scopes, every employment state and every education level", () => {
    const cases = vectors.cases as readonly VectorCase[];
    expect(cases.some((vector) => vector.criteria?.scope === "market")).toBe(
      true,
    );
    for (const employment of ["former", "either"]) {
      expect(
        cases.some((vector) => vector.criteria?.employment === employment),
      ).toBe(true);
    }
    for (const level of ["none", "master", "doctorate"]) {
      expect(
        cases.some((vector) => vector.criteria?.educationLevel === level),
      ).toBe(true);
    }
  });

  it("is a pure function of its inputs", () => {
    const vector = (vectors.cases as readonly VectorCase[])[0]!;
    const profile = JSON.stringify({
      ...vectors.base.profile,
      ...vector.profile,
    });
    const criteria = JSON.stringify(criteriaOf(vector.criteria));
    run(vector);
    expect(JSON.stringify({ ...vectors.base.profile, ...vector.profile })).toBe(
      profile,
    );
    expect(JSON.stringify(criteriaOf(vector.criteria))).toBe(criteria);
  });

  it("reads a profile that is not an object as one with no job", () => {
    expect(
      matchAutonomousSourcingProfileToRolePersona(
        null,
        criteriaOf(undefined),
        asOf,
      ),
    ).toEqual({ matched: false, reason: "employer" });
    expect(
      matchAutonomousSourcingProfileToRolePersona(
        "not a profile",
        criteriaOf({ scope: "market", searchedTargetCompanyId: null }),
        asOf,
      ),
    ).toEqual({ matched: false, reason: "employer" });
  });
});

describe("autonomousSourcingRolePersonaMatchCounts", () => {
  it("starts every count at zero, unreadable rows included, and nothing more", () => {
    expect(autonomousSourcingRolePersonaMatchCounts()).toEqual({
      quarantined: 0,
      employer: 0,
      excludedEmployer: 0,
      title: 0,
      location: 0,
      experience: 0,
      tenure: 0,
      pastEmployer: 0,
      education: 0,
    });
  });
});
