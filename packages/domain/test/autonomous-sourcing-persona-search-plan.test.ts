import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/persona-search-plan.vectors.json" with { type: "json" };
import {
  autonomousSourcingCycleRolePersonaPlanStatuses,
  autonomousSourcingPersonaSearchCompanySkipReasons,
  autonomousSourcingPersonaSearchFailureReasons,
  autonomousSourcingPersonaSearchPlanLoadOutcomes,
  autonomousSourcingPersonaSearchPlanRefusals,
  autonomousSourcingPersonaSearchPlanSaveOutcomes,
  autonomousSourcingPersonaSearchPlanStops,
  autonomousSourcingPersonaSearchScopes,
  autonomousSourcingPersonaSearchStatuses,
  autonomousSourcingPersonaSearchVariantKinds,
  buildAutonomousSourcingPersonaSearchPlan,
  compileAutonomousSourcingPersonaSearchVariants,
  fingerprintAutonomousSourcingPersonaSearchText,
  normalizeAutonomousSourcingPersonaSearchText,
  orderAutonomousSourcingPersonasForSearch,
  type AutonomousSourcingPersonaSearchCompanySkipReason,
  type AutonomousSourcingPersonaSearchPlanInput,
  type AutonomousSourcingPersonaSearchVariant,
  type AutonomousSourcingPersonaSearchVariantKind,
  type AutonomousSourcingSearchTextEmployment,
} from "../src/index.js";

describe("autonomous sourcing persona search plan lists", () => {
  // Each list is a literal in SQL as well. Pinning it here makes a change a deliberate edit of both.
  const pinned: ReadonlyArray<readonly [string, readonly string[], string[]]> =
    [
      ["scopes", autonomousSourcingPersonaSearchScopes, ["company", "market"]],
      [
        "variant kinds",
        autonomousSourcingPersonaSearchVariantKinds,
        ["all_titles", "title", "place"],
      ],
      [
        "statuses",
        autonomousSourcingPersonaSearchStatuses,
        [
          "planned",
          "dispatched",
          "persisted",
          "failed",
          "ambiguous",
          "not_sent",
        ],
      ],
      [
        "failure reasons",
        autonomousSourcingPersonaSearchFailureReasons,
        [
          "provider_not_configured",
          "provider_invalid_request",
          "provider_authentication_failed",
          "provider_credits_exhausted",
          "provider_not_entitled",
          "provider_rate_limited",
          "provider_unavailable",
          "provider_timeout",
          "provider_response_malformed",
          "provider_response_oversized",
          "provider_response_over_cardinality",
          "search_interrupted",
          "search_outcome_unknown",
          "results_not_stored",
          "query_refused",
          "cycle_cap_reached",
          "monthly_cap_reached",
          "not_enabled",
          "role_inactive",
          "not_reached",
          "configuration_unavailable",
          "target_removed",
          "company_excluded",
          "persona_retired",
          "company_dropped",
        ],
      ],
      [
        "company skip reasons",
        autonomousSourcingPersonaSearchCompanySkipReasons,
        [
          "removed",
          "excluded",
          "client",
          "stage_dropped",
          "dropped",
          "not_searchable",
        ],
      ],
      [
        "plan statuses",
        autonomousSourcingCycleRolePersonaPlanStatuses,
        ["planned", "exhausted", "not_reached"],
      ],
      [
        "plan stops",
        autonomousSourcingPersonaSearchPlanStops,
        ["search_limit", "cycle_cap_reached", "monthly_cap_reached"],
      ],
      [
        "plan refusals",
        autonomousSourcingPersonaSearchPlanRefusals,
        [
          "persona_not_current",
          "company_not_in_persona",
          "company_not_plannable",
          "fingerprint_exhausted",
          "fingerprint_duplicate",
          "pair_duplicate",
          "search_limit",
          "market_per_persona",
          "market_share",
          "market_before_company",
          "cycle_cap",
          "monthly_cap",
        ],
      ],
      [
        "load outcomes",
        autonomousSourcingPersonaSearchPlanLoadOutcomes,
        [
          "loaded",
          "already_planned",
          "not_found",
          "invalid_request",
          "not_role_personas",
          "stale",
        ],
      ],
      [
        "save outcomes",
        autonomousSourcingPersonaSearchPlanSaveOutcomes,
        [
          "planned",
          "replayed",
          "refused",
          "not_found",
          "invalid_request",
          "not_role_personas",
          "stale",
        ],
      ],
    ];

  it.each(pinned)("pins the %s", (_name, actual, expected) => {
    expect([...actual]).toEqual(expected);
    expect(new Set(actual).size).toBe(actual.length);
  });
});

describe("compileAutonomousSourcingPersonaSearchVariants", () => {
  for (const vector of vectors.variants) {
    it(vector.name, () => {
      const words = (vector as { protectedWords?: string[] }).protectedWords;
      const compiled = compileAutonomousSourcingPersonaSearchVariants({
        company: vector.input.company,
        employment: vector.input
          .employment as AutonomousSourcingSearchTextEmployment,
        locations: vector.input.locations,
        mentionsProtectedAttribute: (text) =>
          (words ?? []).some((word) => text.toLowerCase().includes(word)),
        titles: vector.input.titles,
      });
      expect(compiled).toEqual(vector.expected);
    });
  }

  it("holds no text twice after normalising", () => {
    for (const vector of vectors.variants) {
      const compiled = compileAutonomousSourcingPersonaSearchVariants({
        company: vector.input.company,
        employment: vector.input
          .employment as AutonomousSourcingSearchTextEmployment,
        locations: vector.input.locations,
        mentionsProtectedAttribute: () => false,
        titles: vector.input.titles,
      });
      const keys = compiled.map((candidate) =>
        normalizeAutonomousSourcingPersonaSearchText(candidate.text),
      );
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe("autonomous sourcing persona search fingerprints", () => {
  for (const vector of vectors.fingerprints) {
    it(`normalises and hashes ${JSON.stringify(vector.normalized)}`, async () => {
      expect(normalizeAutonomousSourcingPersonaSearchText(vector.text)).toBe(
        vector.normalized,
      );
      await expect(
        fingerprintAutonomousSourcingPersonaSearchText(vector.text),
      ).resolves.toBe(vector.fingerprint);
    });
  }

  it("gives texts that differ only in case or white space one fingerprint", async () => {
    const [left, right] = await Promise.all([
      fingerprintAutonomousSourcingPersonaSearchText("Staff  Engineer at Acme"),
      fingerprintAutonomousSourcingPersonaSearchText(" staff engineer AT acme"),
    ]);
    expect(left).toBe(right);
    expect(left).toMatch(/^[0-9a-f]{64}$/u);
  });
});

describe("orderAutonomousSourcingPersonasForSearch", () => {
  for (const vector of vectors.ordering) {
    it(vector.name, () => {
      expect(
        orderAutonomousSourcingPersonasForSearch(vector.personas).map(
          (persona) => persona.personaId,
        ),
      ).toEqual(vector.expected);
    });
  }

  it("leaves its input alone", () => {
    const personas = vectors.ordering[0]!.personas;
    const before = JSON.stringify(personas);
    orderAutonomousSourcingPersonasForSearch(personas);
    expect(JSON.stringify(personas)).toBe(before);
  });
});

type VectorVariant = readonly [string, number, string, string];

function variantOf(
  vector: VectorVariant,
): AutonomousSourcingPersonaSearchVariant {
  const [kind, index, fingerprint, outcome] = vector;
  return {
    fingerprint,
    outcome: outcome === "refused" ? "refused" : "sendable",
    text: `text-${fingerprint}`,
    variantIndex: index,
    variantKind: kind as AutonomousSourcingPersonaSearchVariantKind,
  };
}

describe("buildAutonomousSourcingPersonaSearchPlan", () => {
  const countKeys = vectors.plan.countOrder;

  for (const scenario of vectors.plan.scenarios) {
    it(scenario.name, () => {
      const input: AutonomousSourcingPersonaSearchPlanInput = {
        exhaustedFingerprints: scenario.input.exhausted,
        headroom: {
          cycleMicroUsd: scenario.input.cycleHeadroom,
          monthMicroUsd: scenario.input.monthHeadroom,
        },
        limits: {
          marketSearchesPerPersona: scenario.input.marketPerPersona,
          marketSpendShareMaxPercent: scenario.input.sharePercent,
          searchesMax: scenario.input.searchesMax,
        },
        personas: scenario.input.personas.map((persona) => ({
          approvedCount: persona.a,
          companies: persona.c.map((company) => ({
            listPosition: company.pos,
            skipReason:
              company.skip as AutonomousSourcingPersonaSearchCompanySkipReason | null,
            targetCompanyId: company.id,
            variants: company.v.map((entry) =>
              variantOf(entry as unknown as VectorVariant),
            ),
          })),
          createdAt: persona.t,
          exhausted: "x" in persona && persona.x === true,
          marketVariants: persona.m.map((entry) =>
            variantOf(entry as unknown as VectorVariant),
          ),
          personaId: persona.id,
          rejectedCount: persona.r,
          versionId: `${persona.id}-version`,
        })),
        reserveMicroUsd: scenario.input.reserve,
      };
      const plan = buildAutonomousSourcingPersonaSearchPlan(input);

      expect(plan.stopReason).toBe(scenario.expected.stop);
      expect(
        plan.searches.map((search) => [
          search.personaId,
          search.targetCompanyId,
          search.variantKind,
          search.variantIndex,
          search.fingerprint,
          search.status,
        ]),
      ).toEqual(scenario.expected.searches);
      expect(plan.searches.map((search) => search.ordinal)).toEqual(
        plan.searches.map((_, ordinal) => ordinal),
      );
      for (const search of plan.searches) {
        expect(search.scope).toBe(
          search.targetCompanyId === null ? "market" : "company",
        );
        expect(search.versionId).toBe(`${search.personaId}-version`);
        expect(search.queryText).toBe(
          search.status === "planned" ? `text-${search.fingerprint}` : null,
        );
        expect(search.failureReason).toBe(
          search.status === "planned" ? null : "query_refused",
        );
      }
      expect(
        plan.personas.map((persona) => ({
          counts: countKeys.map(
            (key) =>
              persona.counts[key as keyof typeof persona.counts] as number,
          ),
          id: persona.personaId,
          rank: persona.rank,
          status: persona.status,
        })),
      ).toEqual(scenario.expected.personas);
      expect(plan.personas.map((persona) => persona.versionId)).toEqual(
        plan.personas.map((persona) => `${persona.personaId}-version`),
      );
    });
  }

  it("holds every plan to its own rules", () => {
    for (const scenario of vectors.plan.scenarios) {
      const planned = scenario.expected.searches.filter(
        (entry) => entry[5] === "planned",
      );
      const fingerprints = scenario.expected.searches.map((entry) => entry[4]);
      expect(new Set(fingerprints).size).toBe(fingerprints.length);
      expect(planned.length).toBeLessThanOrEqual(scenario.input.searchesMax);
      const market = planned.filter((entry) => entry[1] === null).length;
      expect(market * 100).toBeLessThanOrEqual(
        scenario.input.sharePercent * planned.length,
      );
      const firstMarket = scenario.expected.searches.findIndex(
        (entry) => entry[1] === null,
      );
      if (firstMarket >= 0) {
        expect(
          scenario.expected.searches
            .slice(firstMarket)
            .every((entry) => entry[1] === null),
        ).toBe(true);
      }
      expect(planned.length * scenario.input.reserve).toBeLessThanOrEqual(
        Math.min(scenario.input.cycleHeadroom, scenario.input.monthHeadroom),
      );
    }
  });

  it("builds the same plan from the same input", () => {
    const scenario = vectors.plan.scenarios[0]!;
    const make = () =>
      buildAutonomousSourcingPersonaSearchPlan({
        exhaustedFingerprints: [],
        headroom: { cycleMicroUsd: 1_000_000, monthMicroUsd: 1_000_000 },
        limits: {
          marketSearchesPerPersona: 0,
          marketSpendShareMaxPercent: 25,
          searchesMax: 40,
        },
        personas: scenario.input.personas.map((persona) => ({
          approvedCount: persona.a,
          companies: persona.c.map((company) => ({
            listPosition: company.pos,
            skipReason: null,
            targetCompanyId: company.id,
            variants: company.v.map((entry) =>
              variantOf(entry as unknown as VectorVariant),
            ),
          })),
          createdAt: persona.t,
          exhausted: false,
          marketVariants: [],
          personaId: persona.id,
          rejectedCount: persona.r,
          versionId: `${persona.id}-version`,
        })),
        reserveMicroUsd: 47_000,
      });
    expect(make()).toEqual(make());
  });
});
