import { describe, expect, it } from "vitest";

import {
  autonomousSourcingAntiPatternHitSchema,
  autonomousSourcingJudgeJsonSchema,
  autonomousSourcingJudgeOutputSchema,
  autonomousSourcingJudgementInvalidReasons,
  autonomousSourcingJudgementProtectedAttributeFindings,
  autonomousSourcingMustHaveReadingSchema,
} from "../src/index.ts";

const profile = {
  antiPatterns: [{ evidence: "Beta Bank", id: "a1" }],
  mustHaves: [
    { evidence: "Led a team of 12 engineers", id: "m1", reading: "met" },
    { evidence: null, id: "m2", reading: "cant_tell" },
  ],
  reason: "Leads a payments team but one must-have is unclear.",
  ref: "p1",
  verdict: "maybe",
};
const output = { profiles: [profile] };

describe("autonomousSourcingJudgeOutputSchema", () => {
  it("accepts a valid answer", () => {
    expect(autonomousSourcingJudgeOutputSchema.safeParse(output).success).toBe(
      true,
    );
  });

  it("accepts evidence that runs across a line break", () => {
    const multiline = {
      profiles: [
        {
          ...profile,
          mustHaves: [
            {
              evidence: "Led a team\nof 12 engineers",
              id: "m1",
              reading: "met",
            },
          ],
        },
      ],
    };
    expect(
      autonomousSourcingJudgeOutputSchema.safeParse(multiline).success,
    ).toBe(true);
  });

  it.each([
    ["an extra key", { profiles: [{ ...profile, score: 1 }] }],
    ["no profile", { profiles: [] }],
    ["nine profiles", { profiles: Array.from({ length: 9 }, () => profile) }],
    ["a bad ref", { profiles: [{ ...profile, ref: "p9" }] }],
    [
      "a ref that is not a ref",
      { profiles: [{ ...profile, ref: "result-1" }] },
    ],
    [
      "a bad must-have id",
      {
        profiles: [
          {
            ...profile,
            mustHaves: [{ evidence: null, id: "x1", reading: "met" }],
          },
        ],
      },
    ],
    [
      "a bad anti-pattern id",
      {
        profiles: [
          { ...profile, antiPatterns: [{ evidence: "Beta Bank", id: "m1" }] },
        ],
      },
    ],
    [
      "an unknown reading",
      {
        profiles: [
          {
            ...profile,
            mustHaves: [{ evidence: null, id: "m1", reading: "yes" }],
          },
        ],
      },
    ],
    ["an unknown verdict", { profiles: [{ ...profile, verdict: "great" }] }],
    [
      "an empty evidence",
      {
        profiles: [
          {
            ...profile,
            mustHaves: [{ evidence: "", id: "m1", reading: "met" }],
          },
        ],
      },
    ],
    [
      "an over-long evidence",
      {
        profiles: [
          {
            ...profile,
            antiPatterns: [{ evidence: "x".repeat(301), id: "a1" }],
          },
        ],
      },
    ],
    [
      "a multi-line reason",
      { profiles: [{ ...profile, reason: "One.\nTwo." }] },
    ],
    [
      "an over-long reason",
      { profiles: [{ ...profile, reason: "x".repeat(301) }] },
    ],
    ["an empty reason", { profiles: [{ ...profile, reason: "" }] }],
    [
      "twenty-one must-haves",
      {
        profiles: [
          {
            ...profile,
            mustHaves: Array.from({ length: 21 }, (_, index) => ({
              evidence: null,
              id: `m${String(index + 1)}`,
              reading: "cant_tell",
            })),
          },
        ],
      },
    ],
    [
      "a missing evidence key",
      { profiles: [{ ...profile, mustHaves: [{ id: "m1", reading: "met" }] }] },
    ],
  ])("rejects %s", (_name, value) => {
    expect(autonomousSourcingJudgeOutputSchema.safeParse(value).success).toBe(
      false,
    );
  });
});

type JsonObject = Record<string, unknown>;

function collectObjects(
  schema: unknown,
  found: JsonObject[] = [],
): JsonObject[] {
  if (typeof schema !== "object" || schema === null) return found;
  const record = schema as JsonObject;
  if (record.type === "object") found.push(record);
  for (const value of Object.values(record)) collectObjects(value, found);
  return found;
}

describe("autonomousSourcingJudgeJsonSchema", () => {
  const objects = collectObjects(autonomousSourcingJudgeJsonSchema);

  it("is strict: no extra keys, and every key is required", () => {
    expect(objects).toHaveLength(4);
    for (const object of objects) {
      expect(object.additionalProperties).toBe(false);
      expect([...(object.required as string[])].sort()).toEqual(
        Object.keys(object.properties as JsonObject).sort(),
      );
    }
  });

  it("agrees with the zod schema on what it accepts and rejects", () => {
    const answer = autonomousSourcingJudgeJsonSchema.properties.profiles.items;
    expect(answer.properties.ref.pattern).toBe("^p[1-8]$");
    expect(answer.properties.mustHaves.items.properties.id.pattern).toBe(
      "^m[0-9]{1,2}$",
    );
    expect(answer.properties.antiPatterns.items.properties.id.pattern).toBe(
      "^a[0-9]{1,2}$",
    );
    expect(answer.properties.mustHaves.maxItems).toBe(20);
    expect(answer.properties.antiPatterns.maxItems).toBe(20);
    expect(autonomousSourcingJudgeJsonSchema.properties.profiles.maxItems).toBe(
      8,
    );
    expect(answer.properties.verdict.enum).toEqual(["strong", "maybe", "no"]);
    expect(answer.properties.mustHaves.items.properties.reading.enum).toEqual([
      "met",
      "not_met",
      "cant_tell",
    ]);
    expect(answer.properties.reason.maxLength).toBe(300);
    expect(answer.properties.mustHaves.items.properties.evidence.type).toEqual([
      "string",
      "null",
    ]);
  });
});

describe("stored shapes", () => {
  it("require exactly the keys the table check holds", () => {
    expect(
      autonomousSourcingMustHaveReadingSchema.safeParse({
        evidence: "Led a team",
        modelReading: "met",
        reading: "met",
        stableKey: "must_have:1",
      }).success,
    ).toBe(true);
    expect(
      autonomousSourcingMustHaveReadingSchema.safeParse({
        evidence: null,
        reading: "cant_tell",
        stableKey: "must_have:1",
      }).success,
    ).toBe(false);
    expect(
      autonomousSourcingAntiPatternHitSchema.safeParse({
        evidence: "Beta Bank",
        stableKey: "anti_pattern:1",
      }).success,
    ).toBe(true);
    expect(
      autonomousSourcingAntiPatternHitSchema.safeParse({
        evidence: null,
        stableKey: "anti_pattern:1",
      }).success,
    ).toBe(false);
  });

  it("names the closed set of invalid reasons", () => {
    expect(autonomousSourcingJudgementInvalidReasons).toEqual([
      "output_invalid",
      "missing_from_answer",
      "must_have_coverage",
      "unknown_anti_pattern",
      "protected_attribute",
    ]);
  });
});

describe("autonomousSourcingJudgementProtectedAttributeFindings", () => {
  it("flags a reason that states a gender or an age", () => {
    expect(
      autonomousSourcingJudgementProtectedAttributeFindings(
        "She is a female engineer.",
      ),
    ).toHaveLength(1);
    expect(
      autonomousSourcingJudgementProtectedAttributeFindings(
        "Looks under 30 for this level.",
      ),
    ).toHaveLength(1);
  });

  it("flags a reason that mentions any other protected category", () => {
    for (const reason of [
      "Strong fit, a devout Christian engineer.",
      "Hispanic candidate with a payments background.",
      "A disability might slow the onboarding.",
      "Openly gay and a good communicator.",
      "On maternity cover, so a short tenure.",
      "Married with two children, will not relocate.",
    ]) {
      expect(
        autonomousSourcingJudgementProtectedAttributeFindings(reason),
      ).toEqual([{ path: "reason" }]);
    }
  });

  it("does not flag years of experience", () => {
    expect(
      autonomousSourcingJudgementProtectedAttributeFindings(
        "Ten years of payments experience, 10 years at one employer.",
      ),
    ).toHaveLength(0);
  });

  it("does not flag nationality or language", () => {
    for (const reason of [
      "Fluent in German and French, based in Berlin.",
      "A Brazilian national with the right to work in Portugal.",
      "Native Spanish speaker who has run payments in Mexico.",
    ]) {
      expect(
        autonomousSourcingJudgementProtectedAttributeFindings(reason),
      ).toHaveLength(0);
    }
  });
});
