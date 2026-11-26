import { autonomousSourcingProtectedAttributeCategories } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  autonomousSourcingProtectedAttributeCategory,
  autonomousSourcingTextMentionsProtectedAttribute,
  textMentionsProtectedAttribute,
} from "../src/index.ts";
import vectors from "./autonomous-sourcing-protected-attribute.vectors.json" with { type: "json" };

describe("autonomous sourcing protected attribute screen vectors", () => {
  it("has positives for every category", () => {
    expect(vectors.positives.map((entry) => entry.category)).toEqual([
      ...autonomousSourcingProtectedAttributeCategories,
    ]);
  });

  for (const { category, texts } of vectors.positives) {
    it.each(texts)(`names ${category} for %j`, (text) => {
      expect(autonomousSourcingProtectedAttributeCategory(text)).toBe(category);
      expect(autonomousSourcingTextMentionsProtectedAttribute(text)).toBe(true);
    });
  }

  it.each(vectors.negatives)("passes %j", (text) => {
    expect(autonomousSourcingProtectedAttributeCategory(text)).toBeNull();
    expect(autonomousSourcingTextMentionsProtectedAttribute(text)).toBe(false);
  });

  it.each(vectors.knownOverRefusals)(
    "refuses $text as a known over-refusal",
    ({ text, category }) => {
      expect(autonomousSourcingProtectedAttributeCategory(text)).toBe(category);
    },
  );
});

describe("autonomousSourcingProtectedAttributeCategory", () => {
  it("answers age_or_gender whenever the existing check does", () => {
    for (const text of [
      ...vectors.positives.flatMap((entry) => entry.texts),
      ...vectors.negatives,
      ...vectors.knownOverRefusals.map((entry) => entry.text),
    ]) {
      if (textMentionsProtectedAttribute(text)) {
        expect(autonomousSourcingProtectedAttributeCategory(text)).toBe(
          "age_or_gender",
        );
      }
    }
  });

  it("puts age and gender before the other categories", () => {
    expect(
      autonomousSourcingProtectedAttributeCategory(
        "Prefers women and married candidates",
      ),
    ).toBe("age_or_gender");
  });

  it("names the first category in the domain order when several match", () => {
    expect(
      autonomousSourcingProtectedAttributeCategory(
        "Religious candidates with children",
      ),
    ).toBe("religion");
  });

  it("reads curly apostrophes and decomposed letters like their plain forms", () => {
    expect(
      autonomousSourcingProtectedAttributeCategory("Candidate’s religion"),
    ).toBe("religion");
    expect(
      autonomousSourcingProtectedAttributeCategory("Résumé with kids"),
    ).toBe("marital_or_family_status");
  });

  it("matches a word, not a fragment of one", () => {
    expect(
      autonomousSourcingProtectedAttributeCategory("Gaylord Hotels"),
    ).toBeNull();
    expect(autonomousSourcingProtectedAttributeCategory("Kidsafe")).toBeNull();
    expect(
      autonomousSourcingProtectedAttributeCategory("Trace the root cause"),
    ).toBeNull();
  });

  it("never matches a nationality or a language", () => {
    for (const text of [
      "Irish",
      "Indian engineers",
      "Mandarin",
      "Arabic speakers",
      "Hebrew",
      "Spanish and Portuguese",
      "German nationals",
    ]) {
      expect(autonomousSourcingProtectedAttributeCategory(text)).toBeNull();
    }
  });

  it("passes an empty text", () => {
    expect(autonomousSourcingProtectedAttributeCategory("")).toBeNull();
  });
});
