import {
  autonomousSourcingMoveBands,
  autonomousSourcingMoveDirections,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  autonomousSourcingMoveReadJsonSchema,
  autonomousSourcingMoveReadLimits,
  autonomousSourcingMoveReadOutputSchema,
  resolveAutonomousSourcingMoveReadOutput,
} from "../src/index.ts";

const facts = [{ id: "t1" }, { id: "v1" }, { id: "e1" }] as const;

const answer = {
  factors: [
    {
      direction: "more_likely",
      factId: "t1",
      note: "Has been at the employer for a long time.",
    },
    {
      direction: "more_likely",
      factId: "v1",
      note: "Probably fully vested, an estimate from tenure.",
    },
  ],
  score: 70,
  summary: "Long tenure and probable vesting make a move more likely.",
};

function mutated(change: (copy: typeof answer) => void): unknown {
  const copy = structuredClone(answer);
  change(copy);
  return copy;
}

function parses(value: unknown): boolean {
  return autonomousSourcingMoveReadOutputSchema.safeParse(value).success;
}

describe("autonomousSourcingMoveReadOutputSchema", () => {
  it("accepts a valid answer and a score at both edges", () => {
    expect(parses(answer)).toBe(true);
    expect(parses({ ...answer, score: 0 })).toBe(true);
    expect(parses({ ...answer, score: 100 })).toBe(true);
  });

  it("refuses a score out of range or not whole, and a band the model was not asked for", () => {
    for (const score of [-1, 101, 50.5, "50", null]) {
      expect(parses({ ...answer, score })).toBe(false);
    }
    expect(parses({ ...answer, band: "high" })).toBe(false);
  });

  it("refuses no factor, six factors, an unknown direction and an extra key", () => {
    expect(parses({ ...answer, factors: [] })).toBe(false);
    const factor = answer.factors[0];
    expect(parses({ ...answer, factors: Array(6).fill(factor) })).toBe(false);
    expect(parses({ ...answer, factors: Array(5).fill(factor) })).toBe(true);
    expect(
      parses(
        mutated((copy) => {
          copy.factors[0]!.direction = "sideways";
        }),
      ),
    ).toBe(false);
    expect(
      parses(
        mutated((copy) => {
          (copy.factors[0] as Record<string, unknown>).weight = 3;
        }),
      ),
    ).toBe(false);
  });

  it("refuses a note or a summary that is empty, too long or more than one line", () => {
    for (const text of [
      "",
      " padded ",
      "two\nlines",
      "x".repeat(autonomousSourcingMoveReadLimits.noteLength + 1),
    ]) {
      expect(
        parses(
          mutated((copy) => {
            copy.factors[0]!.note = text;
          }),
        ),
      ).toBe(false);
    }
    for (const text of [
      "",
      "two\nlines",
      "x".repeat(autonomousSourcingMoveReadLimits.summaryLength + 1),
    ]) {
      expect(parses({ ...answer, summary: text })).toBe(false);
    }
    expect(
      parses({
        ...answer,
        summary: "x".repeat(autonomousSourcingMoveReadLimits.summaryLength),
      }),
    ).toBe(true);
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

describe("autonomousSourcingMoveReadJsonSchema", () => {
  it("is strict: no extra keys, every key required and nothing nullable", () => {
    const objects = collectObjects(autonomousSourcingMoveReadJsonSchema);
    expect(objects).toHaveLength(2);
    for (const object of objects) {
      expect(object.additionalProperties).toBe(false);
      expect([...(object.required as string[])].sort()).toEqual(
        Object.keys(object.properties as JsonObject).sort(),
      );
    }
    expect(JSON.stringify(autonomousSourcingMoveReadJsonSchema)).not.toContain(
      '"null"',
    );
  });

  it("agrees with the zod schema on limits and enums", () => {
    const schema = autonomousSourcingMoveReadJsonSchema.properties;
    const limits = autonomousSourcingMoveReadLimits;
    expect(schema.score).toEqual({
      maximum: limits.scoreMaximum,
      minimum: 0,
      type: "integer",
    });
    expect(schema.summary.maxLength).toBe(limits.summaryLength);
    expect(schema.factors.maxItems).toBe(limits.factorsMaximum);
    expect(schema.factors.minItems).toBe(1);
    expect(schema.factors.items.properties.note.maxLength).toBe(
      limits.noteLength,
    );
    expect(schema.factors.items.properties.factId.maxLength).toBe(
      limits.factIdLength,
    );
    expect(schema.factors.items.properties.direction.enum).toEqual([
      ...autonomousSourcingMoveDirections,
    ]);
    expect(Object.keys(schema).sort()).toEqual(
      Object.keys(autonomousSourcingMoveReadOutputSchema.shape).sort(),
    );
  });
});

describe("resolveAutonomousSourcingMoveReadOutput", () => {
  it("scores a valid answer and computes the band in code", () => {
    expect(resolveAutonomousSourcingMoveReadOutput(answer, facts)).toEqual({
      band: "high",
      droppedFactorCount: 0,
      factors: answer.factors,
      score: 70,
      status: "scored",
      summary: answer.summary,
    });
    const bands = [0, 33, 34, 66, 67, 100].map((score) => {
      const resolved = resolveAutonomousSourcingMoveReadOutput(
        { ...answer, score },
        facts,
      );
      return resolved.status === "scored" ? resolved.band : null;
    });
    expect(bands).toEqual(["low", "low", "medium", "medium", "high", "high"]);
    for (const band of bands) {
      expect(autonomousSourcingMoveBands).toContain(band);
    }
  });

  it("drops a factor that cites a fact that was not supplied or a citation already used", () => {
    const resolved = resolveAutonomousSourcingMoveReadOutput(
      {
        ...answer,
        factors: [
          { direction: "more_likely", factId: "h1", note: "Unsupplied." },
          { direction: "less_likely", factId: "t1", note: "Supplied." },
          { direction: "more_likely", factId: "t1", note: "Repeated." },
        ],
      },
      facts,
    );
    expect(resolved).toMatchObject({
      droppedFactorCount: 2,
      factors: [{ factId: "t1", note: "Supplied." }],
      status: "scored",
    });
  });

  it("is invalid with no valid factor when every factor cites nothing supplied", () => {
    expect(
      resolveAutonomousSourcingMoveReadOutput(
        {
          ...answer,
          factors: [
            { direction: "more_likely", factId: "h1", note: "Unsupplied." },
            { direction: "more_likely", factId: "", note: "Empty." },
          ],
        },
        facts,
      ),
    ).toEqual({ invalidReason: "no_valid_factor", status: "invalid" });
  });

  it("is output_invalid for anything the schema refuses and never throws on model text", () => {
    for (const value of [
      undefined,
      null,
      1,
      "text",
      [],
      {},
      { ...answer, extra: 1 },
      { ...answer, score: 101 },
      Symbol.for("s"),
    ]) {
      expect(() =>
        resolveAutonomousSourcingMoveReadOutput(value, facts),
      ).not.toThrow();
      expect(resolveAutonomousSourcingMoveReadOutput(value, facts)).toEqual({
        invalidReason: "output_invalid",
        status: "invalid",
      });
    }
  });

  it("refuses a protected attribute in the summary and in any note, of every category", () => {
    for (const text of [
      "Probably a young woman who is ready to move.",
      "Belongs to a minority ethnic group.",
      "A devout christian engineer.",
      "Has a disability.",
      "Is gay and ready to move.",
      "Is pregnant.",
      "A single mother of two.",
    ]) {
      expect(
        resolveAutonomousSourcingMoveReadOutput(
          { ...answer, summary: text },
          facts,
        ),
        text,
      ).toEqual({ invalidReason: "protected_attribute", status: "invalid" });
      expect(
        resolveAutonomousSourcingMoveReadOutput(
          mutated((copy) => {
            copy.factors[1]!.note = text;
          }),
          facts,
        ),
        text,
      ).toEqual({ invalidReason: "protected_attribute", status: "invalid" });
    }
  });

  it("refuses a protected note even when its factor would have been dropped", () => {
    expect(
      resolveAutonomousSourcingMoveReadOutput(
        {
          ...answer,
          factors: [
            { direction: "more_likely", factId: "t1", note: "Fine." },
            { direction: "more_likely", factId: "zz", note: "Is pregnant." },
          ],
        },
        facts,
      ),
    ).toEqual({ invalidReason: "protected_attribute", status: "invalid" });
  });

  it("refuses an email, a link or a phone number as personal data", () => {
    for (const text of [
      "Reach the person at someone@example.com now.",
      "Profile at https://example.com/in/someone says so.",
      "Call +44 20 7946 0958 about it.",
    ]) {
      expect(
        resolveAutonomousSourcingMoveReadOutput(
          { ...answer, summary: text },
          facts,
        ),
        text,
      ).toEqual({ invalidReason: "personal_data", status: "invalid" });
      expect(
        resolveAutonomousSourcingMoveReadOutput(
          mutated((copy) => {
            copy.factors[0]!.note = text;
          }),
          facts,
        ),
        text,
      ).toEqual({ invalidReason: "personal_data", status: "invalid" });
    }
  });
});
