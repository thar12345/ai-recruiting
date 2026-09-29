import { describe, expect, it } from "vitest";

import {
  sourcingFieldCatalog,
  sourcingSearchSpecSchema,
} from "@provena/contracts";

import {
  compileSourcingSearch,
  describeSourcingSearchChips,
  diffSourcingSearchSpecs,
} from "../src/sourcing-search-compiler.ts";
import vectors from "./sourcing-search.vectors.json" with { type: "json" };

function assertNoForbiddenSyntax(value: unknown): void {
  const json = JSON.stringify(value);
  expect(json).not.toContain("all_of");
  expect(json.includes("|")).toBe(false);
}

describe("golden sourcing search vectors", () => {
  it("has a closed, uniquely named vector format", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(new Set(vectors.cases.map((item) => item.name)).size).toBe(
      vectors.cases.length,
    );
    expect(new Set(vectors.rejected.map((item) => item.name)).size).toBe(
      vectors.rejected.length,
    );
    expect(new Set(vectors.diffs.map((item) => item.name)).size).toBe(
      vectors.diffs.length,
    );
  });

  it.each(vectors.cases)(
    "compiles and describes: $name",
    ({ asOfDateUtc, spec, expected }) => {
      const compiled = compileSourcingSearch(spec, { asOfDateUtc });
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) return;
      expect(compiled.value.filters).toEqual(expected.filters);
      expect(compiled.value.sorts).toEqual(expected.sorts);
      assertNoForbiddenSyntax(compiled.value.filters);

      const chips = describeSourcingSearchChips(
        sourcingSearchSpecSchema.parse(spec),
      );
      expect(chips).toEqual(expected.chips);
    },
  );

  it.each(vectors.rejected)("refuses: $name", ({ spec, expectedCode }) => {
    const compiled = compileSourcingSearch(spec, {
      asOfDateUtc: "2026-09-17",
    });
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.error.code).toBe(expectedCode);
  });

  it.each(vectors.diffs)("diffs: $name", ({ previous, next, expected }) => {
    const diff = diffSourcingSearchSpecs(
      previous === null ? null : sourcingSearchSpecSchema.parse(previous),
      sourcingSearchSpecSchema.parse(next),
    );
    expect(diff).toEqual(expected);
  });

  it("exercises every catalog row across the golden cases", () => {
    const covered = new Set<string>();
    for (const { spec } of vectors.cases) {
      for (const filter of spec.filters) covered.add(filter.field);
    }
    const missing = sourcingFieldCatalog
      .map((row) => row.key)
      .filter((key) => !covered.has(key));
    expect(missing).toEqual([]);
  });

  it("never emits all_of or pipe syntax in any compiled output", () => {
    for (const { asOfDateUtc, spec } of vectors.cases) {
      const compiled = compileSourcingSearch(spec, { asOfDateUtc });
      expect(compiled.ok).toBe(true);
      if (compiled.ok) assertNoForbiddenSyntax(compiled.value.filters);
    }
  });

  it("keeps every negative directly under the root, never inside a group", () => {
    const negativeTypes = new Set(["(!)", "not_in", "geo_exclude"]);
    let negatives = 0;
    for (const { asOfDateUtc, spec } of vectors.cases) {
      const compiled = compileSourcingSearch(spec, { asOfDateUtc });
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) continue;
      const root = compiled.value.filters;
      const children = "conditions" in root ? root.conditions : [root];
      for (const child of children) {
        if ("conditions" in child) {
          expect(JSON.stringify(child)).not.toMatch(
            /"type":"(\(!\)|not_in|geo_exclude)"/u,
          );
        } else if (negativeTypes.has(child.type)) {
          negatives += 1;
        }
      }
    }
    expect(negatives).toBeGreaterThan(0);
  });

  it("freezes its output and refuses caller mutation", () => {
    const { spec, asOfDateUtc } = vectors.cases[0]!;
    const compiled = compileSourcingSearch(spec, { asOfDateUtc });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(Object.isFrozen(compiled.value)).toBe(true);
    expect(Object.isFrozen(compiled.value.filters)).toBe(true);
    expect(Object.isFrozen(compiled.value.sorts)).toBe(true);
    expect(() => {
      (compiled.value as { sorts: unknown }).sorts = [];
    }).toThrow();
  });

  it("is immune to caller mutation of the input spec after compiling", () => {
    const { asOfDateUtc } = vectors.cases[0]!;
    const mutableSpec = JSON.parse(JSON.stringify(vectors.cases[0]!.spec));
    const compiled = compileSourcingSearch(mutableSpec, { asOfDateUtc });
    const before = JSON.stringify(compiled);
    mutableSpec.filters[0].values = ["mutated-after-the-fact"];
    expect(JSON.stringify(compiled)).toBe(before);
  });

  it("does not depend on the wall clock", () => {
    const { spec, asOfDateUtc, expected } = vectors.cases[0]!;
    const first = compileSourcingSearch(spec, { asOfDateUtc });
    const second = compileSourcingSearch(spec, { asOfDateUtc });
    expect(first).toEqual(second);
    if (first.ok) expect(first.value.filters).toEqual(expected.filters);
  });

  it("rejects an unparseable as-of date before touching the spec", () => {
    const result = compileSourcingSearch(
      { filters: [], ranking: [], sort: "stable" },
      { asOfDateUtc: "not-a-date" },
    );
    expect(result).toEqual({
      error: { code: "invalid_as_of_date", path: "asOfDateUtc" },
      ok: false,
    });
  });
});

describe("checklist safe narrowing at compile", () => {
  const preS4Spec = {
    definitions: [],
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: ["Account Executive"],
      },
    ],
    kind: "checklist",
    notes: { answers: [], assumptions: [] },
    ranking: [],
    requirements: [
      {
        allowance: { max: null, min: null },
        id: "recent-promotion",
        label: "Promoted into current role within the last 4 years",
        origin: "agent",
        rule: { kind: "role_tenure_months", max: 48, min: null },
      },
    ],
    schemaVersion: 1,
    sort: "stable",
  };

  it("compiles a version saved before S4, with no derived filter, unnarrowed", () => {
    const compiled = compileSourcingSearch(preS4Spec, {
      asOfDateUtc: "2026-09-25",
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(JSON.stringify(compiled.value.filters)).not.toContain(
      "experience.employment_details.current.start_date",
    );
  });
});
