import { describe, expect, it } from "vitest";

import {
  autonomousSourcingLearningExampleKinds,
  autonomousSourcingLearningLineMaxLength,
  autonomousSourcingLearningLinesCeiling,
  autonomousSourcingLearningOriginKinds,
  autonomousSourcingLearningSources,
  autonomousSourcingProtectedAttributeCategories,
  normalizeAutonomousSourcingLearningLine,
  summarizeAutonomousSourcingLearningEdit,
  validateAutonomousSourcingLearningLines,
} from "../src/index.js";

describe("autonomous sourcing learnings vocabulary", () => {
  it("names the closed sets the tables check", () => {
    expect(autonomousSourcingLearningSources).toEqual(["agent", "human_edit"]);
    expect(autonomousSourcingLearningOriginKinds).toEqual(["agent", "human"]);
    expect(autonomousSourcingLearningExampleKinds).toEqual([
      "reject",
      "approval",
      "overrule",
    ]);
    expect(autonomousSourcingLearningLineMaxLength).toBe(300);
    expect(autonomousSourcingLearningLinesCeiling).toBe(50);
  });

  it("lists the protected categories without nationality or language", () => {
    expect(autonomousSourcingProtectedAttributeCategories).toEqual([
      "age_or_gender",
      "race_or_ethnicity",
      "religion",
      "disability",
      "sexual_orientation",
      "pregnancy",
      "marital_or_family_status",
    ]);
    for (const category of autonomousSourcingProtectedAttributeCategories) {
      expect(category).not.toMatch(/nationality|language/u);
    }
  });
});

describe("normalizeAutonomousSourcingLearningLine", () => {
  it("composes, trims and collapses whitespace", () => {
    expect(
      normalizeAutonomousSourcingLearningLine("  Café\n\t  at  scale  "),
    ).toBe("Café at scale");
  });

  it("leaves a blank line empty", () => {
    expect(normalizeAutonomousSourcingLearningLine(" \n\t ")).toBe("");
  });
});

describe("validateAutonomousSourcingLearningLines", () => {
  it("accepts a list and returns it normalised", () => {
    expect(
      validateAutonomousSourcingLearningLines(
        ["  Prefers  founders ", "Has shipped a payments product"],
        15,
      ),
    ).toEqual({
      lines: ["Prefers founders", "Has shipped a payments product"],
      outcome: "ok",
    });
  });

  it("accepts an empty list", () => {
    expect(validateAutonomousSourcingLearningLines([], 15)).toEqual({
      lines: [],
      outcome: "ok",
    });
  });

  it("names the first blank line", () => {
    expect(
      validateAutonomousSourcingLearningLines(["One", "  ", ""], 15),
    ).toEqual({ index: 1, outcome: "empty_line" });
  });

  it("counts characters, not UTF-16 units", () => {
    const atLimit = "\u{1F600}".repeat(autonomousSourcingLearningLineMaxLength);
    expect(validateAutonomousSourcingLearningLines([atLimit], 15).outcome).toBe(
      "ok",
    );
    expect(
      validateAutonomousSourcingLearningLines(["One", `${atLimit}x`], 15),
    ).toEqual({ index: 1, outcome: "line_too_long" });
  });

  it("names a repeat of an earlier line, compared lower-cased", () => {
    expect(
      validateAutonomousSourcingLearningLines(
        ["Founders only", "Other", "founders   ONLY"],
        15,
      ),
    ).toEqual({ firstIndex: 0, index: 2, outcome: "duplicate_line" });
  });

  it("refuses more lines than the limit and names the limit", () => {
    const lines = Array.from({ length: 4 }, (_, index) => `Line ${index}`);
    expect(validateAutonomousSourcingLearningLines(lines, 3)).toEqual({
      limit: 3,
      outcome: "too_many_lines",
    });
    expect(validateAutonomousSourcingLearningLines(lines, 4).outcome).toBe(
      "ok",
    );
  });

  it("checks each line before the count", () => {
    expect(validateAutonomousSourcingLearningLines(["a", "b", ""], 2)).toEqual({
      index: 2,
      outcome: "empty_line",
    });
  });
});

describe("summarizeAutonomousSourcingLearningEdit", () => {
  const previous = [
    { id: "a", text: "Prefers founders" },
    { id: "b", text: "Has shipped payments" },
    { id: "c", text: "Dislikes agencies" },
  ];

  it("counts nothing for the same list", () => {
    expect(
      summarizeAutonomousSourcingLearningEdit(
        previous,
        previous.map((line) => ({ sourceLineId: line.id, text: line.text })),
      ),
    ).toEqual({ added: 0, deleted: 0, edited: 0 });
  });

  it("counts a reorder as no change", () => {
    expect(
      summarizeAutonomousSourcingLearningEdit(previous, [
        { sourceLineId: "c", text: "Dislikes agencies" },
        { sourceLineId: "a", text: "Prefers  founders" },
        { sourceLineId: "b", text: "Has shipped payments" },
      ]),
    ).toEqual({ added: 0, deleted: 0, edited: 0 });
  });

  it("counts added, edited and deleted lines", () => {
    expect(
      summarizeAutonomousSourcingLearningEdit(previous, [
        { sourceLineId: "a", text: "Prefers second-time founders" },
        { sourceLineId: null, text: "Needs a stretch of consulting" },
        { sourceLineId: null, text: "Has led a payments team" },
      ]),
    ).toEqual({ added: 2, deleted: 2, edited: 1 });
  });
});
