import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/brief.vectors.json" with { type: "json" };
import {
  autonomousSourcingBriefFingerprint,
  autonomousSourcingBriefLimits,
  autonomousSourcingBriefMissingParts,
  autonomousSourcingBriefSchemaVersion,
  autonomousSourcingBriefSourceKinds,
  autonomousSourcingCareerStagePhrases,
  buildAutonomousSourcingBrief,
  canonicalAutonomousSourcingBriefJson,
  isAutonomousSourcingBrief,
  replaceAutonomousSourcingCareerStagePhrases,
  type AutonomousSourcingBrief,
  type AutonomousSourcingBriefInputs,
} from "../src/index.js";

type BuildVector = (typeof vectors.builds)[number];

function inputsOf(entry: BuildVector): AutonomousSourcingBriefInputs {
  return structuredClone(entry.inputs) as AutonomousSourcingBriefInputs;
}

function build(entry: BuildVector, inputs = inputsOf(entry)) {
  return buildAutonomousSourcingBrief(inputs, {
    mentionsProtectedAttribute: (text) =>
      (entry.protectedTexts as readonly string[]).includes(text),
  });
}

function textsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsOf);
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, nested]) =>
      key === "text"
        ? textsOf(nested)
        : Array.isArray(nested) || typeof nested === "object"
          ? textsOf(nested)
          : [],
    );
  }
  return [];
}

describe("autonomous sourcing brief vectors", () => {
  it("has the vectors this suite expects", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(autonomousSourcingBriefSchemaVersion).toBe(1);
    expect(autonomousSourcingBriefLimits).toEqual({
      itemLength: 1000,
      itemsPerSection: 20,
      roleTitleLength: 200,
      sourceKeyLength: 200,
    });
    expect(autonomousSourcingBriefSourceKinds).toEqual(["role_brain"]);
    expect(autonomousSourcingBriefMissingParts).toEqual([
      "role_brain_not_approved",
      "company_brain_missing",
      "seniority_band_missing",
      "client_stage_unknown",
      "role_title_screened",
    ]);
    expect(Object.isFrozen(autonomousSourcingBriefLimits)).toBe(true);
    expect(Object.isFrozen(autonomousSourcingCareerStagePhrases)).toBe(true);
  });

  describe("career-stage phrases", () => {
    it.each(vectors.phrases)("$text", (entry) => {
      expect(replaceAutonomousSourcingCareerStagePhrases(entry.text)).toEqual({
        replaced: entry.replaced,
        text: entry.expected,
      });
    });

    it("covers every row of the table and a miss", () => {
      expect(autonomousSourcingCareerStagePhrases).toHaveLength(5);
      const ranges = new Set(
        vectors.phrases
          .filter((entry) => entry.replaced > 0)
          .flatMap((entry) =>
            [
              ...entry.expected.matchAll(/\d+ to \d+ years of experience/gu),
            ].map((match) => match[0]),
          ),
      );
      const tableRanges = new Set(
        autonomousSourcingCareerStagePhrases.map(
          (phrase) =>
            `${phrase.minimumYears} to ${phrase.maximumYears} years of experience`,
        ),
      );
      expect([...ranges].sort()).toEqual([...tableRanges].sort());
      expect(vectors.phrases.some((entry) => entry.replaced === 0)).toBe(true);
    });

    it("lets the earlier row win when two rows overlap", () => {
      const overlap = replaceAutonomousSourcingCareerStagePhrases(
        "recent graduate and new grad in one line",
      );
      expect(overlap.replaced).toBe(2);
    });

    it("leaves no phrase of the table in its own output", () => {
      for (const entry of vectors.phrases) {
        expect(
          replaceAutonomousSourcingCareerStagePhrases(entry.expected).replaced,
        ).toBe(0);
      }
    });
  });

  describe("builds", () => {
    it.each(vectors.builds)("$name", (entry) => {
      const result = build(entry);
      expect(result).toEqual(entry.expected);
      if (result.outcome === "ready") {
        expect(isAutonomousSourcingBrief(result.brief)).toBe(true);
      }
    });

    it("answers every missing part alone and all together", () => {
      const missing = vectors.builds.flatMap((entry) =>
        entry.expected.outcome === "not_ready"
          ? [(entry.expected as { missing: string[] }).missing]
          : [],
      );
      for (const part of autonomousSourcingBriefMissingParts) {
        expect(
          missing.some((list) => list.length === 1 && list[0] === part),
        ).toBe(true);
      }
      expect(
        missing.some(
          (list) =>
            list.length === autonomousSourcingBriefMissingParts.length - 1,
        ),
      ).toBe(true);
    });

    it("lists missing parts in the order of the table", () => {
      for (const entry of vectors.builds) {
        if (entry.expected.outcome !== "not_ready") continue;
        const { missing } = entry.expected as { missing: string[] };
        const positions = missing.map((part) =>
          (autonomousSourcingBriefMissingParts as readonly string[]).indexOf(
            part,
          ),
        );
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
      }
    });

    it("never mutates its inputs and freezes what it returns", () => {
      for (const entry of vectors.builds) {
        const inputs = inputsOf(entry);
        const before = structuredClone(inputs);
        const result = build(entry, inputs);
        expect(inputs).toEqual(before);
        expect(Object.isFrozen(result)).toBe(true);
        if (result.outcome === "ready") {
          expect(Object.isFrozen(result.brief)).toBe(true);
          expect(Object.isFrozen(result.brief.mustHaves)).toBe(true);
          expect(Object.isFrozen(result.brief.seniority.band)).toBe(true);
          expect(Object.isFrozen(result.screening)).toBe(true);
          expect(Object.isFrozen(result.source)).toBe(true);
        } else {
          expect(Object.isFrozen(result.missing)).toBe(true);
        }
      }
    });

    it("is deterministic", () => {
      for (const entry of vectors.builds) {
        expect(build(entry)).toEqual(build(entry));
      }
    });

    it("keeps no text beyond the limits, no flagged text and no career-stage phrase", () => {
      for (const entry of vectors.builds) {
        const result = build(entry);
        if (result.outcome !== "ready") continue;
        for (const text of textsOf(result.brief)) {
          expect(Array.from(text).length).toBeLessThanOrEqual(
            Math.max(
              autonomousSourcingBriefLimits.itemLength,
              autonomousSourcingBriefLimits.roleTitleLength,
            ),
          );
          expect(entry.protectedTexts).not.toContain(text);
          expect(
            replaceAutonomousSourcingCareerStagePhrases(text).replaced,
          ).toBe(0);
        }
        for (const list of [
          result.brief.mustHaves,
          result.brief.niceToHaves,
          result.brief.antiPatterns,
          result.brief.targetBackgrounds,
          result.brief.locationRule,
          result.brief.namedCompanies,
          result.brief.seniority.texts,
          result.brief.company.whatTheyDo,
          result.brief.company.sellsTo,
          result.brief.company.stageAndFunding,
          result.brief.company.growth,
        ]) {
          expect(list.length).toBeLessThanOrEqual(
            autonomousSourcingBriefLimits.itemsPerSection,
          );
        }
      }
    });

    it("keeps ids consecutive after drops", () => {
      const dropped = vectors.builds.find((entry) =>
        entry.name.startsWith("a protected item is dropped from every section"),
      );
      if (dropped === undefined) throw new Error("missing vector");
      const result = build(dropped);
      if (result.outcome !== "ready") throw new Error("expected ready");
      expect(result.brief.mustHaves.map((item) => item.id)).toEqual([
        "m1",
        "m2",
      ]);
      expect(result.brief.niceToHaves.map((item) => item.id)).toEqual([
        "n1",
        "n2",
      ]);
      expect(result.brief.antiPatterns.map((item) => item.id)).toEqual([
        "a1",
        "a2",
      ]);
      expect(result.screening.protectedItemsDropped).toBe(11);
    });

    it("carries the Brain versions and the stage lock version as the source", () => {
      const ready = vectors.builds[0];
      if (ready === undefined) throw new Error("missing vector");
      const result = build(ready);
      if (result.outcome !== "ready") throw new Error("expected ready");
      expect(result.source).toEqual({
        clientStageLockVersion: 3,
        companyBrainVersionId: "44444444-4444-4444-8444-444444444444",
        kind: "role_brain",
        roleBrainVersionId: "33333333-3333-4333-8333-333333333333",
      });
    });
  });

  describe("fingerprints", () => {
    it.each(vectors.fingerprints)("$name", async (entry) => {
      const brief = entry.brief as unknown as AutonomousSourcingBrief;
      expect(canonicalAutonomousSourcingBriefJson(brief)).toBe(entry.canonical);
      const fingerprint = await autonomousSourcingBriefFingerprint(brief);
      expect(fingerprint).toBe(entry.expected);
      expect(fingerprint).toMatch(/^[0-9a-f]{64}$/u);
    });

    it("is equal for keys in another order and differs for one changed character", () => {
      const [ready, reordered, changed] = vectors.fingerprints;
      expect(ready?.expected).toBe(reordered?.expected);
      expect(ready?.expected).not.toBe(changed?.expected);
    });

    it("is the fingerprint of every built brief's canonical form", async () => {
      const first = vectors.builds[0];
      if (first === undefined) throw new Error("missing vector");
      const result = build(first);
      if (result.outcome !== "ready") throw new Error("expected ready");
      expect(await autonomousSourcingBriefFingerprint(result.brief)).toBe(
        vectors.fingerprints[0]?.expected,
      );
    });
  });

  describe("validator", () => {
    it.each(vectors.validator)("$rule: $name", (entry) => {
      expect(isAutonomousSourcingBrief(entry.value)).toBe(entry.valid);
    });

    it("exercises every rule with a refusal", () => {
      const refused = new Set(
        vectors.validator
          .filter((entry) => !entry.valid)
          .map((entry) => entry.rule),
      );
      expect([...refused].sort()).toEqual(
        [
          "band",
          "company_keys",
          "entry_keys",
          "ids",
          "list_size",
          "list_type",
          "not_an_object",
          "role",
          "schema_version",
          "seniority_keys",
          "source_key",
          "stage",
          "text",
          "top_level_keys",
        ].sort(),
      );
    });

    it("accepts every brief the builder makes", () => {
      for (const entry of vectors.builds) {
        const result = build(entry);
        if (result.outcome === "ready") {
          expect(isAutonomousSourcingBrief(result.brief)).toBe(true);
        }
      }
    });
  });
});
