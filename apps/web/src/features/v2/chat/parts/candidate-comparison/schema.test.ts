// @vitest-environment node

import { describe, expect, it } from "vitest";

import { candidateComparisonSample } from "@/features/v2/sample-data/chat/candidate-comparison";

import { candidateComparisonSchema } from "./schema";

const compared = {
  state: "compared",
  roleId: "fe",
  candidates: [
    { id: "c1", name: "Tom Okafor", verdict: "strong", company: "Quillpay" },
    { id: "c3", name: "Rahul Mehta", verdict: "maybe", company: "Tessellate" },
  ],
  rows: [
    {
      mustHave: "Shipped production TypeScript",
      cells: [
        { status: "met", quote: "Built the checkout SDK" },
        { status: "unclear", quote: "No evidence", evidence: "note" },
      ],
    },
  ],
} as const;

const differentRoles = {
  state: "differentRoles",
  candidates: [
    { id: "c1", name: "Tom Okafor", roleId: "fe" },
    { id: "a2", name: "Chris Adeyemi", roleId: "ae" },
  ],
} as const;

function candidate(id: string) {
  return { id, name: `Person ${id}`, verdict: "maybe", company: "Quillpay" };
}

describe("candidateComparisonSchema", () => {
  it("accepts the sample and both states", () => {
    expect(
      candidateComparisonSchema.safeParse(candidateComparisonSample).success,
    ).toBe(true);
    expect(candidateComparisonSchema.safeParse(compared).success).toBe(true);
    expect(candidateComparisonSchema.safeParse(differentRoles).success).toBe(
      true,
    );
  });

  it("rejects a row whose cells do not match the candidates", () => {
    const [cell] = compared.rows[0].cells;

    expect(
      candidateComparisonSchema.safeParse({
        ...compared,
        rows: [{ mustHave: "One cell", cells: [cell] }],
      }).success,
    ).toBe(false);
  });

  it("rejects one candidate and four candidates", () => {
    const [first] = compared.candidates;

    expect(
      candidateComparisonSchema.safeParse({
        ...compared,
        candidates: [first],
        rows: [{ mustHave: "x", cells: [compared.rows[0].cells[0]] }],
      }).success,
    ).toBe(false);

    const four = ["a", "b", "c", "d"].map(candidate);

    expect(
      candidateComparisonSchema.safeParse({
        ...compared,
        candidates: four,
        rows: [
          {
            mustHave: "x",
            cells: four.map(() => ({ status: "met", quote: "q" })),
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate candidate ids", () => {
    expect(
      candidateComparisonSchema.safeParse({
        ...compared,
        candidates: [candidate("c1"), candidate("c1")],
      }).success,
    ).toBe(false);
  });

  it("rejects a comparison with no rows", () => {
    expect(
      candidateComparisonSchema.safeParse({ ...compared, rows: [] }).success,
    ).toBe(false);
  });

  it("rejects different roles that share one role", () => {
    expect(
      candidateComparisonSchema.safeParse({
        state: "differentRoles",
        candidates: [
          { id: "c1", name: "Tom Okafor", roleId: "fe" },
          { id: "c2", name: "Aiko Tanaka", roleId: "fe" },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects an unknown state", () => {
    expect(
      candidateComparisonSchema.safeParse({ ...compared, state: "unknown" })
        .success,
    ).toBe(false);
  });
});
