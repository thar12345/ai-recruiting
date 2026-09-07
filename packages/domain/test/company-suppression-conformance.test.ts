import { describe, expect, it } from "vitest";

import {
  normalizeSuppressionEmail,
  normalizeSuppressionLinkedInUrl,
} from "../src/index.js";
import vectors from "../src/company-suppression.vectors.json" with { type: "json" };

describe("shared SQL/TypeScript suppression vectors", () => {
  it("has a closed, uniquely named conformance format for the future SQL executor", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(new Set(vectors.cases.map((item) => item.name)).size).toBe(
      vectors.cases.length,
    );
    for (const item of vectors.cases) {
      expect(Object.keys(item).sort()).toEqual([
        "expected",
        "input",
        "kind",
        "name",
      ]);
      expect(["email", "linkedin_url"]).toContain(item.kind);
      expect(item.input === null || typeof item.input === "string").toBe(true);
      expect(item.expected === null || typeof item.expected === "string").toBe(
        true,
      );
    }
  });

  it.each(vectors.cases)("$name", ({ kind, input, expected }) => {
    const result =
      kind === "email"
        ? normalizeSuppressionEmail(input)
        : normalizeSuppressionLinkedInUrl(input);
    expect(result.ok ? result.value.normalizedValue : null).toBe(expected);
    if (expected !== null) {
      const replay =
        kind === "email"
          ? normalizeSuppressionEmail(expected)
          : normalizeSuppressionLinkedInUrl(expected);
      expect(replay.ok ? replay.value.normalizedValue : null).toBe(expected);
    }
  });
});
