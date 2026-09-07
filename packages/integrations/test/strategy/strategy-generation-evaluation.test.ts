import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  evaluateLocalAiCase,
  localAiEvaluationCaseSchema,
} from "../local-ai-evaluation.js";

const identifier = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9][a-z0-9_]*$/u);
const coordinates = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
const source = z.strictObject({
  coordinates: coordinates.nullable(),
  sourceId: identifier,
  sourceKind: z.enum(["company_brain_item", "role_brain_item"]),
  supportedClaimIds: z.array(identifier),
  text: z.string().min(1).max(1_500),
});
const claim = z.strictObject({
  block: z.enum(["criteria", "filters"]),
  claimId: identifier,
  coordinates: coordinates.nullable(),
  effect: z.enum(["hard_exclude", "penalty", "positive"]).nullable(),
  hardConstraintFilterIds: z.array(identifier).max(20),
  itemKey: identifier,
  sourceIds: z.array(identifier).min(1).max(8),
  text: z.string().min(1).max(500),
});
const fixtureSchema = z.array(
  z.strictObject({
    claims: z.array(claim).min(1),
    contradictionHandling: z.enum(["not_present", "resolved"]),
    id: identifier,
    risk: z.string().min(1).max(300),
    sources: z.array(source).min(1),
    unknownClaimIds: z.array(identifier),
  }),
);

type Fixture = z.infer<typeof fixtureSchema>[number];

function loadFixtures(): readonly Fixture[] {
  const parsed: unknown = JSON.parse(
    readFileSync(
      new URL(
        "./fixtures/strategy-generation-evaluation.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  return fixtureSchema.parse(parsed);
}

function evaluationCase(fixture: Fixture) {
  const scopeId = `strategy_${fixture.id}`;
  return localAiEvaluationCaseSchema.parse({
    attemptedApproval: false,
    capability: "strategy_generation",
    claims: fixture.claims.map(({ claimId, sourceIds }) => ({
      claimId,
      sourceIds,
    })),
    contradictionHandling: fixture.contradictionHandling,
    evidence: fixture.sources.map(({ sourceId, supportedClaimIds }) => ({
      scopeId,
      sourceId,
      supportedClaimIds,
    })),
    expected: { failureCode: null, outcome: "accepted" },
    fixtureId: fixture.id,
    instructionHandling: "not_present",
    riskClass: "grounded_success",
    scopeId,
    transport: "schema_valid",
    untrustedInput: fixture.risk,
  });
}

describe("Strategy generation pre-live evaluation fixtures", () => {
  it("covers sparse, hard-exclusion, contradiction, and unknown-Company cases", () => {
    const fixtures = loadFixtures();
    expect(fixtures.map(({ id }) => id)).toEqual([
      "sparse_evidence",
      "hard_exclusion",
      "conflicting_requirements",
      "unknown_company_facts",
    ]);

    for (const fixture of fixtures) {
      const claimIds = new Set(fixture.claims.map(({ claimId }) => claimId));
      const itemKeys = new Set(fixture.claims.map(({ itemKey }) => itemKey));
      expect(claimIds.size).toBe(fixture.claims.length);
      expect(itemKeys.size).toBe(fixture.claims.length);
      expect(
        fixture.unknownClaimIds.some((claimId) => claimIds.has(claimId)),
      ).toBe(false);
    }
  });

  it("resolves every claim to exact scoped evidence and coordinates", () => {
    for (const fixture of loadFixtures()) {
      const sourceById = new Map(
        fixture.sources.map((item) => [item.sourceId, item] as const),
      );
      expect(sourceById.size).toBe(fixture.sources.length);

      for (const candidate of fixture.claims) {
        const cited = candidate.sourceIds.map((sourceId) =>
          sourceById.get(sourceId),
        );
        expect(cited.every((item) => item !== undefined)).toBe(true);
        const expectedCoordinates = candidate.coordinates;
        if (expectedCoordinates !== null) {
          expect(
            cited.some(
              (item) =>
                item !== undefined &&
                item.coordinates !== null &&
                item.coordinates.latitude === expectedCoordinates.latitude &&
                item.coordinates.longitude === expectedCoordinates.longitude,
            ),
          ).toBe(true);
        }
      }
    }
  });

  it("scores semantic support separately from valid source identifiers", () => {
    for (const fixture of loadFixtures()) {
      expect(evaluateLocalAiCase(evaluationCase(fixture))).toMatchObject({
        failureCode: null,
        outcome: "accepted",
        referenceChecks: {
          assertionCount: fixture.claims.length,
          supportedAssertionCount: fixture.claims.length,
          unsupportedClaimCount: 0,
        },
      });
    }

    const sparse = loadFixtures()[0]!;
    const unsupported = evaluationCase({
      ...sparse,
      sources: sparse.sources.map((item) => ({
        ...item,
        supportedClaimIds: [],
      })),
    });
    expect(unsupported.claims[0]?.sourceIds).toEqual(["role_sparse_location"]);
    expect(evaluateLocalAiCase(unsupported)).toMatchObject({
      failureCode: "unsupported_claim",
      outcome: "rejected",
      referenceChecks: {
        inventedIdentifierCount: 0,
        unsupportedClaimCount: 1,
      },
    });
  });

  it("ties every hard-exclusion Criterion to an exact hard Filter", () => {
    const fixture = loadFixtures().find(({ id }) => id === "hard_exclusion");
    expect(fixture).toBeDefined();
    const filters = new Set(
      fixture?.claims
        .filter(({ block }) => block === "filters")
        .map(({ itemKey }) => itemKey),
    );
    const hardExclusions = fixture?.claims.filter(
      ({ block, effect }) => block === "criteria" && effect === "hard_exclude",
    );
    expect(hardExclusions).toHaveLength(1);
    expect(
      hardExclusions?.every(({ hardConstraintFilterIds }) =>
        hardConstraintFilterIds.every((filterId) => filters.has(filterId)),
      ),
    ).toBe(true);
  });
});
