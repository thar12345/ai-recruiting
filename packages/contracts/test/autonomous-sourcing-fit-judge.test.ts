import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  autonomousSourcingFitBases,
  autonomousSourcingFitConfidences,
  autonomousSourcingFitRejectionCodes,
  autonomousSourcingFitRepairRequest,
  autonomousSourcingReadings,
  autonomousSourcingVerdicts,
  type AutonomousSourcingSeniorityFit,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  autonomousJudgeProfileProjectionVersion,
  autonomousSourcingFitJudgeJsonSchema,
  autonomousSourcingFitJudgeLimits,
  autonomousSourcingFitJudgeNiceToHaveIdPattern,
  autonomousSourcingFitJudgeOutputSchema,
  autonomousSourcingFitProfileProjectionVersion,
  autonomousSourcingJudgeAntiPatternIdPattern,
  autonomousSourcingJudgeMustHaveIdPattern,
  autonomousSourcingTextMentionsProtectedAttribute,
  resolveAutonomousSourcingFitJudgeOutput,
} from "../src/index.ts";

// The domain owns the vectors; they are read at run time because the contracts
// package may not import the domain package's source.
const vectorsPath = fileURLToPath(
  new URL(
    "../../domain/src/autonomous-sourcing/fit-verdict.vectors.json",
    import.meta.url,
  ),
);
const vectors: {
  schemaVersion: number;
  answers: ReadonlyArray<{
    name: string;
    brief: {
      mustHaves: string[];
      niceToHaves: string[];
      antiPatterns: string[];
    };
    profileTexts: string[];
    seniorityFit: AutonomousSourcingSeniorityFit | null;
    protectedTexts: string[];
    answer: Record<string, unknown>;
    expected: unknown;
    expectedRepair: unknown;
  }>;
} = JSON.parse(readFileSync(vectorsPath, "utf8"));

const answer = {
  antiPatterns: [{ id: "a1", quotes: ["Contractor at Northwind"] }],
  confidence: "medium",
  mustHaves: [
    {
      basis: "stated",
      id: "m1",
      inference: null,
      quotes: ["Led a team of 12 engineers"],
      reading: "met",
    },
    {
      basis: "inferred",
      id: "m2",
      inference: "Ran the ledger on-call, so owns production",
      quotes: ["Owned the ledger on-call"],
      reading: "met",
    },
  ],
  niceToHaves: [{ id: "n1", quotes: [] as string[], reading: "cant_tell" }],
  reason: "Leads a payments team and owns production.",
  stillToCheck: "Confirm the Kafka depth.",
  verdict: "maybe",
};

const context = {
  brief: {
    antiPatternIds: ["a1"],
    mustHaveIds: ["m1", "m2"],
    niceToHaveIds: ["n1"],
  },
  profileTexts: [
    "Led a team of 12 engineers",
    "Owned the ledger on-call",
    "Contractor at Northwind",
  ],
  seniorityFit: null,
} as const;

function parses(value: unknown): boolean {
  return autonomousSourcingFitJudgeOutputSchema.safeParse(value).success;
}

function mutated(change: (copy: typeof answer) => void): unknown {
  const copy = structuredClone(answer);
  change(copy);
  return copy;
}

describe("autonomousSourcingFitJudgeOutputSchema", () => {
  it("accepts a valid answer", () => {
    expect(parses(answer)).toBe(true);
  });

  it("accepts a quote that runs across a line break", () => {
    expect(
      parses(
        mutated((copy) => {
          copy.mustHaves[0]!.quotes = ["Built the platform.\nMigrated it."];
        }),
      ),
    ).toBe(true);
  });

  it("accepts a must-have with no quotes and an empty brief", () => {
    expect(
      parses(
        mutated((copy) => {
          copy.mustHaves[0]!.quotes = [];
          copy.mustHaves[0]!.reading = "cant_tell";
        }),
      ),
    ).toBe(true);
    expect(
      parses({ ...answer, antiPatterns: [], mustHaves: [], niceToHaves: [] }),
    ).toBe(true);
  });

  const malformed: ReadonlyArray<readonly [string, unknown]> = [
    ["an extra key", { ...answer, extra: true }],
    ["a missing key", { ...answer, confidence: undefined }],
    ["a missing stillToCheck", { ...answer, stillToCheck: undefined }],
    [
      "an extra key on a must-have",
      mutated((copy) => {
        Object.assign(copy.mustHaves[0]!, { extra: 1 });
      }),
    ],
    [
      "a must-have id that is not m-number",
      mutated((copy) => {
        copy.mustHaves[0]!.id = "x1";
      }),
    ],
    [
      "a nice-to-have id with the must-have prefix",
      mutated((copy) => {
        copy.niceToHaves[0]!.id = "m1";
      }),
    ],
    [
      "an anti-pattern id with three digits",
      mutated((copy) => {
        copy.antiPatterns[0]!.id = "a123";
      }),
    ],
    [
      "four quotes on a must-have",
      mutated((copy) => {
        copy.mustHaves[0]!.quotes = ["aaa", "bbb", "ccc", "ddd"];
      }),
    ],
    [
      "four quotes on a nice-to-have",
      mutated((copy) => {
        copy.niceToHaves[0]!.quotes = ["aaa", "bbb", "ccc", "ddd"];
      }),
    ],
    [
      "an anti-pattern with no quote",
      mutated((copy) => {
        copy.antiPatterns[0]!.quotes = [];
      }),
    ],
    [
      "an empty quote",
      mutated((copy) => {
        copy.mustHaves[0]!.quotes = [""];
      }),
    ],
    [
      "a quote over 300 characters",
      mutated((copy) => {
        copy.mustHaves[0]!.quotes = ["x".repeat(301)];
      }),
    ],
    [
      "a reading outside the closed list",
      mutated((copy) => {
        copy.mustHaves[0]!.reading = "maybe";
      }),
    ],
    [
      "a basis outside the closed list",
      mutated((copy) => {
        copy.mustHaves[0]!.basis = "guessed";
      }),
    ],
    [
      "a verdict outside the closed list",
      mutated((copy) => {
        copy.verdict = "great";
      }),
    ],
    [
      "a confidence outside the closed list",
      mutated((copy) => {
        copy.confidence = "certain";
      }),
    ],
    [
      "a multi-line reason",
      mutated((copy) => {
        copy.reason = "First line.\nSecond line.";
      }),
    ],
    [
      "a reason with surrounding whitespace",
      mutated((copy) => {
        copy.reason = " Padded. ";
      }),
    ],
    [
      "an empty reason",
      mutated((copy) => {
        copy.reason = "";
      }),
    ],
    [
      "a reason over 300 characters",
      mutated((copy) => {
        copy.reason = "x".repeat(301);
      }),
    ],
    [
      "a still-to-check line over 200 characters",
      mutated((copy) => {
        copy.stillToCheck = "x".repeat(201);
      }),
    ],
    [
      "a multi-line still-to-check line",
      mutated((copy) => {
        copy.stillToCheck = "One.\nTwo.";
      }),
    ],
    [
      "an inference over 200 characters",
      mutated((copy) => {
        copy.mustHaves[1]!.inference = "x".repeat(201);
      }),
    ],
    [
      "a multi-line inference",
      mutated((copy) => {
        copy.mustHaves[1]!.inference = "One.\nTwo.";
      }),
    ],
    [
      "an empty inference",
      mutated((copy) => {
        copy.mustHaves[1]!.inference = "";
      }),
    ],
    ["a string instead of an object", "not an object"],
    ["null", null],
  ];

  it.each(malformed)("rejects %s", (_name, value) => {
    expect(parses(value)).toBe(false);
  });

  it("rejects more than 20 of each list", () => {
    const many = <T>(entry: T): T[] => Array.from({ length: 21 }, () => entry);
    expect(parses({ ...answer, mustHaves: many(answer.mustHaves[0]) })).toBe(
      false,
    );
    expect(
      parses({ ...answer, niceToHaves: many(answer.niceToHaves[0]) }),
    ).toBe(false);
    expect(
      parses({ ...answer, antiPatterns: many(answer.antiPatterns[0]) }),
    ).toBe(false);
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

describe("autonomousSourcingFitJudgeJsonSchema", () => {
  it("is strict: no extra keys, and every key is required", () => {
    const objects = collectObjects(autonomousSourcingFitJudgeJsonSchema);
    expect(objects).toHaveLength(4);
    for (const object of objects) {
      expect(object.additionalProperties).toBe(false);
      expect([...(object.required as string[])].sort()).toEqual(
        Object.keys(object.properties as JsonObject).sort(),
      );
    }
  });

  it("agrees with the zod schema on limits, enums and patterns", () => {
    const schema = autonomousSourcingFitJudgeJsonSchema.properties;
    const limits = autonomousSourcingFitJudgeLimits;
    const mustHave = schema.mustHaves.items.properties;
    const niceToHave = schema.niceToHaves.items.properties;
    const antiPattern = schema.antiPatterns.items.properties;

    expect(schema.mustHaves.maxItems).toBe(limits.mustHavesMaximum);
    expect(schema.niceToHaves.maxItems).toBe(limits.niceToHavesMaximum);
    expect(schema.antiPatterns.maxItems).toBe(limits.antiPatternsMaximum);

    expect(mustHave.id.pattern).toBe(
      autonomousSourcingJudgeMustHaveIdPattern.source,
    );
    expect(niceToHave.id.pattern).toBe(
      autonomousSourcingFitJudgeNiceToHaveIdPattern.source,
    );
    expect(antiPattern.id.pattern).toBe(
      autonomousSourcingJudgeAntiPatternIdPattern.source,
    );

    for (const quotes of [
      mustHave.quotes,
      niceToHave.quotes,
      antiPattern.quotes,
    ]) {
      expect(quotes.maxItems).toBe(limits.quotesMaximum);
      expect(quotes.items.maxLength).toBe(limits.quoteLength);
      expect(quotes.items.minLength).toBe(1);
    }
    expect(mustHave.quotes.minItems).toBe(0);
    expect(niceToHave.quotes.minItems).toBe(0);
    expect(antiPattern.quotes.minItems).toBe(1);

    expect(mustHave.inference.maxLength).toBe(limits.inferenceLength);
    expect(mustHave.inference.type).toEqual(["string", "null"]);
    expect(schema.reason.maxLength).toBe(limits.reasonLength);
    expect(schema.stillToCheck.maxLength).toBe(limits.stillToCheckLength);

    expect(mustHave.reading.enum).toEqual([...autonomousSourcingReadings]);
    expect(niceToHave.reading.enum).toEqual([...autonomousSourcingReadings]);
    expect(mustHave.basis.enum).toEqual([...autonomousSourcingFitBases]);
    expect(schema.verdict.enum).toEqual([...autonomousSourcingVerdicts]);
    expect(schema.confidence.enum).toEqual([
      ...autonomousSourcingFitConfidences,
    ]);
  });

  it("matches the zod schema's property names", () => {
    expect(
      Object.keys(autonomousSourcingFitJudgeJsonSchema.properties).sort(),
    ).toEqual(Object.keys(autonomousSourcingFitJudgeOutputSchema.shape).sort());
  });
});

describe("resolveAutonomousSourcingFitJudgeOutput", () => {
  it("resolves a valid answer with the real screen", () => {
    const resolution = resolveAutonomousSourcingFitJudgeOutput(answer, context);
    expect(resolution).toMatchObject({
      finalVerdict: "no",
      modelVerdict: "maybe",
      outcome: "judged",
    });
  });

  it("returns output_invalid with no repair request on a schema failure", () => {
    for (const value of [null, "text", { ...answer, extra: 1 }, {}]) {
      const resolution = resolveAutonomousSourcingFitJudgeOutput(
        value,
        context,
      );
      expect(resolution).toEqual({
        invalidReason: "output_invalid",
        outcome: "invalid",
        rejections: [
          { code: "output_invalid", id: null, quote: null, section: "answer" },
        ],
      });
      expect(autonomousSourcingFitRepairRequest(resolution)).toBeNull();
    }
  });

  it("never throws on model text", () => {
    for (const value of [
      undefined,
      1,
      [],
      { mustHaves: "x" },
      Symbol.for("s"),
    ]) {
      expect(() =>
        resolveAutonomousSourcingFitJudgeOutput(value, context),
      ).not.toThrow();
    }
  });

  it("screens the reason, the still-to-check line, an inference and a quote", () => {
    const flagged = (text: string) =>
      autonomousSourcingTextMentionsProtectedAttribute(text);
    expect(flagged("Strong fit and a mother of two")).toBe(true);

    expect(
      resolveAutonomousSourcingFitJudgeOutput(
        { ...answer, reason: "Strong fit and a mother of two" },
        context,
      ),
    ).toMatchObject({
      invalidReason: "protected_attribute",
      outcome: "invalid",
    });
    expect(
      resolveAutonomousSourcingFitJudgeOutput(
        { ...answer, stillToCheck: "Confirm whether she is married" },
        context,
      ),
    ).toMatchObject({ invalidReason: "protected_attribute" });
    expect(
      resolveAutonomousSourcingFitJudgeOutput(
        mutated((copy) => {
          copy.mustHaves[1]!.inference = "Probably a Christian volunteer";
        }),
        context,
      ),
    ).toMatchObject({ invalidReason: "protected_attribute" });
  });
});

describe("fit verdict vectors with the real protected attribute screen", () => {
  it("has the vectors this suite expects", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(vectors.answers.length).toBeGreaterThanOrEqual(60);
  });

  it("uses every rejection code the answer can raise", () => {
    const seen = new Set(
      vectors.answers.flatMap((entry) =>
        (entry.expected as { rejections: { code: string }[] }).rejections.map(
          (rejection) => rejection.code,
        ),
      ),
    );
    expect(
      autonomousSourcingFitRejectionCodes.filter(
        (code) => code !== "output_invalid" && !seen.has(code),
      ),
    ).toEqual([]);
  });

  it.each(vectors.answers)("$name", (entry) => {
    expect(parses(entry.answer)).toBe(true);

    const texts = [
      entry.answer.reason as string,
      entry.answer.stillToCheck as string,
      ...(
        entry.answer.mustHaves as {
          inference: string | null;
          quotes: string[];
        }[]
      ).flatMap((mustHave) => [
        ...(mustHave.inference === null ? [] : [mustHave.inference]),
        ...mustHave.quotes,
      ]),
      ...(entry.answer.niceToHaves as { quotes: string[] }[]).flatMap(
        (niceToHave) => niceToHave.quotes,
      ),
      ...(entry.answer.antiPatterns as { quotes: string[] }[]).flatMap(
        (antiPattern) => antiPattern.quotes,
      ),
    ];
    const flagged = [
      ...new Set(
        texts.filter((text) =>
          autonomousSourcingTextMentionsProtectedAttribute(text),
        ),
      ),
    ];
    expect(flagged.sort()).toEqual([...entry.protectedTexts].sort());

    const resolution = resolveAutonomousSourcingFitJudgeOutput(entry.answer, {
      brief: {
        antiPatternIds: entry.brief.antiPatterns,
        mustHaveIds: entry.brief.mustHaves,
        niceToHaveIds: entry.brief.niceToHaves,
      },
      profileTexts: entry.profileTexts,
      seniorityFit: entry.seniorityFit,
    });
    expect(resolution).toEqual(entry.expected);
    expect(autonomousSourcingFitRepairRequest(resolution)).toEqual(
      entry.expectedRepair === null
        ? null
        : { rejections: entry.expectedRepair },
    );
  });
});

describe("the fit judge's profile projection version", () => {
  it("is the next number after the batch judge's", () => {
    expect(autonomousSourcingFitProfileProjectionVersion).toBe(2);
    expect(autonomousSourcingFitProfileProjectionVersion).not.toBe(
      autonomousJudgeProfileProjectionVersion,
    );
    expect(autonomousSourcingFitProfileProjectionVersion).toBe(
      autonomousJudgeProfileProjectionVersion + 1,
    );
  });
});
