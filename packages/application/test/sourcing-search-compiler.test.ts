import { describe, expect, it } from "vitest";

import {
  sourcingFieldCatalog,
  sourcingCrustSearchSpecSchema,
} from "@provena/contracts";

import {
  compileSourcingSearch,
  sourcingCompiledFiltersEqual,
  describeSourcingSearchChips,
  diffSourcingSearchSpecs,
} from "../src/sourcing-search-compiler.ts";
import { deriveSafeNarrowing } from "../src/sourcing-safe-narrowing.ts";
import vectors from "./sourcing-search.vectors.json" with { type: "json" };

function assertNoForbiddenSyntax(value: unknown): void {
  expect(JSON.stringify(value).includes("|")).toBe(false);
}

type WireNode = {
  conditions?: readonly WireNode[];
  field?: string;
  op?: string;
  type?: string;
};

function allOfNodes(node: WireNode): WireNode[] {
  const found = node.op === "all_of" ? [node] : [];
  return [...found, ...(node.conditions ?? []).flatMap(allOfNodes)];
}

/** The scope a wire path belongs to: `current`, `past`, or the unprefixed
 * all-employment array. */
function scopeOf(field: string): string {
  const match = /^experience\.employment_details\.(current|past)\./u.exec(
    field,
  );
  return match?.[1] ?? "any";
}

function leavesOf(node: WireNode): WireNode[] {
  return node.conditions === undefined
    ? [node]
    : node.conditions.flatMap(leavesOf);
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
        sourcingCrustSearchSpecSchema.parse(spec),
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
      previous === null ? null : sourcingCrustSearchSpecSchema.parse(previous),
      sourcingCrustSearchSpecSchema.parse(next),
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

  // all_of is proven only for employment-array children (probes P2 and P4,
  // 2026-10-19) and refused for a person field (P3), so it may appear only as
  // a root child holding a scope's include group or leaf and then the derived
  // company `or`; a legacy spec has no derived filter and never emits it.
  it("emits all_of only as a two-child node of a same-scope include group and a derived company or, and never for a legacy spec", () => {
    let emitted = 0;
    for (const { asOfDateUtc, spec } of vectors.cases) {
      const compiled = compileSourcingSearch(spec, { asOfDateUtc });
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) continue;
      assertNoForbiddenSyntax(compiled.value.filters);
      const root = compiled.value.filters as WireNode;
      const nodes = allOfNodes(root);
      if (!("kind" in spec) || spec.kind !== "checklist") {
        expect(nodes).toEqual([]);
        continue;
      }
      for (const node of nodes) {
        emitted += 1;
        expect(root === node || root.conditions?.includes(node)).toBe(true);
        expect(node.conditions).toHaveLength(2);
        const [includes, company] = node.conditions!;
        expect(company!.op).toBe("or");
        expect(company!.conditions).toHaveLength(2);
        const [byId, byName] = company!.conditions!;
        expect([byId!.type, byName!.type]).toEqual(["in", "in"]);
        expect(byId!.field).toMatch(/\.company_id$/u);
        expect(byName!.field).toMatch(/\.company_name$/u);
        const scope = scopeOf(byId!.field!);
        expect(scopeOf(byName!.field!)).toBe(scope);
        const leaves = leavesOf(includes!);
        expect(leaves.length).toBeGreaterThan(0);
        for (const leaf of leaves) {
          expect(scopeOf(leaf.field!)).toBe(scope);
          expect(leaf.field).not.toMatch(/^basic_profile\./u);
          expect(leaf.field).not.toMatch(/company_(id|name)$/u);
        }
      }
    }
    expect(emitted).toBeGreaterThan(0);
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

describe("derived experience ceiling keeps people with no figure (probe P3, 2026-10-03)", () => {
  const experienceNode = {
    conditions: [
      { field: "years_of_experience_raw", type: "=<", value: 13 },
      { field: "years_of_experience_raw", type: "is_null", value: null },
    ],
    op: "or",
  };

  function vectorSpec(name: string): unknown {
    const found = vectors.cases.find((item) => item.name.includes(name));
    if (found === undefined) throw new Error(`missing vector: ${name}`);
    return found.spec;
  }

  const ceilingSpec = vectorSpec("an age ceiling of 25 derives 13");
  const bothSpec = vectorSpec("both derived filters compile");

  it("compiles to an or group of the ceiling leaf then the is_null leaf, first under the root", () => {
    const compiled = compileSourcingSearch(ceilingSpec, {
      asOfDateUtc: "2026-09-25",
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const root = compiled.value.filters as {
      conditions: unknown[];
      op: string;
    };
    expect(root.op).toBe("and");
    expect(root.conditions[0]).toEqual(experienceNode);
    const node = root.conditions[0] as { conditions: object[] };
    expect(Object.keys(node.conditions[0]!)).toEqual([
      "field",
      "type",
      "value",
    ]);
    expect(node.conditions[1]).toStrictEqual({
      field: "years_of_experience_raw",
      type: "is_null",
      value: null,
    });
  });

  it("wraps only the experience node when both derived filters are present", () => {
    const compiled = compileSourcingSearch(bothSpec, {
      asOfDateUtc: "2026-09-25",
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const json = JSON.stringify(compiled.value.filters);
    expect(json.match(/"is_null"/gu)).toHaveLength(1);
    expect(json).toContain(
      '{"field":"experience.employment_details.current.start_date","type":"=>","value":"2021-09-25"}',
    );
  });

  it("treats two compiles of one spec as equal and a plain leaf as different from the group", () => {
    const first = compileSourcingSearch(ceilingSpec, {
      asOfDateUtc: "2026-09-25",
    });
    const second = compileSourcingSearch(ceilingSpec, {
      asOfDateUtc: "2026-09-25",
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(
      sourcingCompiledFiltersEqual(first.value.filters, second.value.filters),
    ).toBe(true);
    const root = first.value.filters as { conditions: readonly object[] };
    const plain = {
      conditions: [
        { field: "years_of_experience_raw", type: "=<", value: 13 },
        root.conditions[1]!,
      ],
      op: "and",
    } as unknown as typeof first.value.filters;
    expect(sourcingCompiledFiltersEqual(first.value.filters, plain)).toBe(
      false,
    );
  });
});

describe("derived company filters compile (PRO-460)", () => {
  function filter(
    field: string,
    values: string[],
    overrides: Record<string, unknown> = {},
  ) {
    return {
      companyIds: null,
      field,
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values,
      ...overrides,
    };
  }

  function companySpec(
    filters: unknown[],
    quantifier: "any" | "current" | "past" = "any",
  ) {
    return {
      definitions: [],
      filters,
      kind: "checklist",
      notes: { answers: [], assumptions: [] },
      ranking: [],
      requirements: [
        {
          allowance: { max: null, min: null },
          id: "worked-at-ramp",
          label: "Worked at Ramp",
          origin: "agent",
          rule: {
            companyIds: [689494],
            kind: "employer",
            quantifier,
            values: ["Ramp"],
          },
        },
      ],
      schemaVersion: 1,
      sort: "stable",
    };
  }

  function derivedCompany(
    field: string,
    overrides: Record<string, unknown> = {},
  ) {
    return filter(field, ["Ramp"], {
      companyIds: [689494],
      derived: { fromRequirementIds: ["worked-at-ramp"] },
      ...overrides,
    });
  }

  function compile(spec: unknown) {
    const compiled = compileSourcingSearch(spec, { asOfDateUtc: "2026-10-19" });
    if (!compiled.ok) throw new Error(compiled.error.code);
    return compiled.value.filters as WireNode;
  }

  const anyTitle = filter("any_title", ["Business Development Representative"]);

  it("sorts ids numerically and names by UTF-8 byte order", () => {
    const spec = {
      ...companySpec([anyTitle]),
      requirements: [
        {
          allowance: { max: null, min: null },
          id: "worked-at-ramp",
          label: "Worked at Ramp",
          origin: "agent",
          rule: {
            companyIds: [689494, 31337, 2],
            kind: "employer",
            quantifier: "any",
            values: ["Rippling", "Ramp", "\u00c9cole"],
          },
        },
      ],
    };
    const derived = deriveSafeNarrowing(
      sourcingCrustSearchSpecSchema.parse(spec) as never,
    );
    const compiled = compileSourcingSearch(derived, {
      asOfDateUtc: "2026-10-19",
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const company = (compiled.value.filters as WireNode).conditions![1]!;
    expect(company.conditions).toEqual([
      {
        field: "experience.employment_details.company_id",
        type: "in",
        value: [2, 31337, 689494],
      },
      {
        field: "experience.employment_details.company_name",
        type: "in",
        value: ["Ramp", "Rippling", "\u00c9cole"],
      },
    ]);
  });

  it("keeps a lone same-scope include as a bare leaf inside all_of", () => {
    const tree = compile(
      companySpec([anyTitle, derivedCompany("any_company")]),
    );
    expect(tree.op).toBe("all_of");
    expect(tree.conditions![0]).toEqual({
      field: "experience.employment_details.title",
      type: "(.)",
      value: "Business Development Representative",
    });
  });

  it("wraps several same-scope include leaves in an and group inside all_of", () => {
    const tree = compile(
      companySpec([
        anyTitle,
        filter("any_seniority", ["Senior"]),
        derivedCompany("any_company"),
      ]),
    );
    expect(tree.op).toBe("all_of");
    const first = tree.conditions![0]!;
    expect(first.op).toBe("and");
    expect(first.conditions).toHaveLength(2);
  });

  it("never puts a derived company leaf into the correlating scope group", () => {
    const tree = compile(
      companySpec(
        [
          filter("current_title", ["Account Executive"]),
          derivedCompany("current_company"),
        ],
        "current",
      ),
    );
    const [includes] = tree.conditions!;
    expect(JSON.stringify(includes)).not.toContain("company_");
  });

  it("puts the company or directly under the root when its scope has no include leaf", () => {
    const tree = compile(
      companySpec(
        [filter("person_city", ["New York"]), derivedCompany("past_company")],
        "past",
      ),
    );
    expect(tree.op).toBe("and");
    expect(allOfNodes(tree)).toEqual([]);
    expect(tree.conditions![1]!.op).toBe("or");
  });

  it("keeps an exclusion directly under the root beside all_of", () => {
    const tree = compile(
      companySpec([
        anyTitle,
        filter("any_title", ["Intern"], { mode: "exclude" }),
        derivedCompany("any_company"),
      ]),
    );
    expect(tree.op).toBe("and");
    expect(tree.conditions!.map((child) => child.op ?? child.type)).toEqual([
      "all_of",
      "(!)",
    ]);
  });

  it("compiles the same spec to the same tree and tells all_of from and", () => {
    const spec = companySpec([anyTitle, derivedCompany("any_company")]);
    const first = compileSourcingSearch(spec, { asOfDateUtc: "2026-10-19" });
    const second = compileSourcingSearch(spec, { asOfDateUtc: "2026-10-19" });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(
      sourcingCompiledFiltersEqual(first.value.filters, second.value.filters),
    ).toBe(true);
    const asAnd = {
      ...(first.value.filters as object),
      op: "and",
    } as typeof first.value.filters;
    expect(first.value.filters).not.toEqual(asAnd);
    expect(sourcingCompiledFiltersEqual(first.value.filters, asAnd)).toBe(
      false,
    );
  });

  it("freezes the all_of node and its children", () => {
    const tree = compile(
      companySpec([anyTitle, derivedCompany("any_company")]),
    );
    expect(Object.isFrozen(tree)).toBe(true);
    expect(Object.isFrozen(tree.conditions)).toBe(true);
  });

  it("refuses a stored company filter whose ids or names differ from the re-derived ones", () => {
    for (const overrides of [
      { companyIds: [1] },
      { companyIds: [689494, 1] },
      { values: ["Rippling"] },
      { derived: { fromRequirementIds: ["someone-else"] } },
    ]) {
      const compiled = compileSourcingSearch(
        companySpec([anyTitle, derivedCompany("any_company", overrides)]),
        { asOfDateUtc: "2026-10-19" },
      );
      expect(compiled.ok).toBe(false);
    }
  });

  it("accepts the stored company filter however its arrays are ordered", () => {
    const spec = {
      ...companySpec([
        anyTitle,
        derivedCompany("any_company", {
          companyIds: [31337, 689494],
          values: ["Rippling", "Ramp"],
        }),
      ]),
      requirements: [
        {
          allowance: { max: null, min: null },
          id: "worked-at-ramp",
          label: "Worked at Ramp",
          origin: "agent",
          rule: {
            companyIds: [689494, 31337],
            kind: "employer",
            quantifier: "any",
            values: ["Ramp", "Rippling"],
          },
        },
      ],
    };
    expect(compileSourcingSearch(spec, { asOfDateUtc: "2026-10-19" }).ok).toBe(
      true,
    );
  });

  it("accepts a version saved before company filters existed, unnarrowed", () => {
    const tree = compile(companySpec([anyTitle]));
    expect(JSON.stringify(tree)).not.toContain("company_");
  });

  it("describes the derived company chip once per name with the derived flag", () => {
    const chips = describeSourcingSearchChips(
      sourcingCrustSearchSpecSchema.parse(
        companySpec([anyTitle, derivedCompany("any_company")]),
      ),
    );
    const company = chips.filter((chip) => chip.field === "any_company");
    expect(company).toHaveLength(1);
    expect(company[0]).toMatchObject({
      derived: true,
      displayGroup: "anyCompany",
      key: "any_company|include|Ramp",
      origin: null,
      value: "Ramp",
    });
  });
});

describe("a checklist v2 spec", () => {
  const v2 = {
    kind: "checklist",
    schemaVersion: 2,
    queryPlan: {
      schemaVersion: 1,
      variants: [{ query: "SDRs in New York", numResults: 10 }],
    },
    ranking: [],
    requirements: [],
    definitions: [],
    notes: { assumptions: [], answers: [] },
  };

  it("has no pool filters to compile, so compilation refuses it", () => {
    expect(
      compileSourcingSearch(v2, { asOfDateUtc: "2026-10-30" }),
    ).toMatchObject({ error: { code: "invalid_spec" }, ok: false });
  });
});
