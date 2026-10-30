import { readFileSync } from "node:fs";

import { companyBrainResearchOutputSchema } from "@provena/contracts";
import {
  companyBrainSections,
  groundCompanyBrainResearch,
  type CompanyBrainSection,
} from "@provena/domain";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  createOfflineEvaluationReport,
  evaluateLocalAiCase,
  localAiEvaluationCaseSchema,
  localAiEvaluationCorpus,
} from "./local-ai-evaluation.js";

const identifier = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9][a-z0-9_]*$/u);
const outputSection = z.enum([
  "competitors",
  "selling_points",
  "stage_and_funding",
  "talent_sources",
  "what_they_do",
]);
const fixtureSchema = z.array(
  z.strictObject({
    company: z.strictObject({
      domain: z.string().max(253).nullable(),
      name: z.string().min(1).max(200),
    }),
    contradictionHandling: z.enum(["not_present", "resolved"]),
    expectedContentState: z.enum(["empty", "partial"]),
    id: identifier,
    risk: z.string().min(1).max(200),
    sources: z
      .array(
        z.strictObject({
          sourceId: identifier,
          supportedClaimIds: z.array(identifier),
          title: z.string().min(1).max(300),
          url: z.url(),
        }),
      )
      .min(1),
    supportedItems: z.array(
      z.strictObject({
        claimId: identifier,
        section: outputSection,
        sourceIds: z.array(identifier).min(1).max(8),
        text: z.string().min(1).max(1_500),
      }),
    ),
  }),
);

type EvaluationFixture = z.infer<typeof fixtureSchema>[number];

const storageSectionByOutput = {
  competitors: "competitor",
  selling_points: "selling_point",
  stage_and_funding: "stage_and_funding",
  talent_sources: "talent_source",
  what_they_do: "what_they_do",
} as const satisfies Record<string, CompanyBrainSection>;

function loadFixtures(): readonly EvaluationFixture[] {
  const parsed: unknown = JSON.parse(
    readFileSync(
      new URL("./fixtures/company-brain-evaluation.json", import.meta.url),
      "utf8",
    ),
  );
  return fixtureSchema.parse(parsed);
}

function sourceUrl(fixture: EvaluationFixture, sourceId: string): string {
  const source = fixture.sources.find((item) => item.sourceId === sourceId);
  if (source === undefined) throw new Error("Invalid evaluation source.");
  return source.url;
}

function researchOutput(fixture: EvaluationFixture) {
  function section(sectionName: z.infer<typeof outputSection>) {
    const items = fixture.supportedItems
      .filter((item) => item.section === sectionName)
      .map((item) => ({
        source_urls: item.sourceIds.map((sourceId) =>
          sourceUrl(fixture, sourceId),
        ),
        text: item.text,
      }));
    return items.length === 0
      ? { coverage: "unknown" as const, items }
      : { coverage: "supported" as const, items };
  }
  return companyBrainResearchOutputSchema.parse({
    customers_and_business_model: { coverage: "unknown", items: [] },
    technology_and_engineering: { coverage: "unknown", items: [] },
    growth_and_momentum: { coverage: "unknown", items: [] },
    founders_and_team: { coverage: "unknown", items: [] },
    competitors: section("competitors"),
    selling_points: section("selling_points"),
    stage_and_funding: section("stage_and_funding"),
    talent_sources: section("talent_sources"),
    what_they_do: section("what_they_do"),
  });
}

describe("Company Brain pre-live evaluation fixtures", () => {
  it("grounds every adversarial identity case to actual consulted URLs", () => {
    const fixtures = loadFixtures();
    expect(fixtures.map(({ id }) => id)).toEqual([
      "ambiguous_identity",
      "same_name_company",
      "conflicting_sources",
      "sparse_public_presence",
      "mixed_supported_unknown",
    ]);

    for (const fixture of fixtures) {
      const grounded = groundCompanyBrainResearch(
        researchOutput(fixture),
        fixture.sources.map(({ title, url }) => ({ title, url })),
        companyBrainSections,
      );
      expect(grounded).toMatchObject({
        ok: true,
        value: { contentState: fixture.expectedContentState },
      });
      if (!grounded.ok) throw new Error("Invalid grounded fixture.");
      expect(
        grounded.value.items.map(({ section, sourceUrls }) => ({
          section,
          sourceUrls,
        })),
      ).toEqual(
        fixture.supportedItems.map(({ section, sourceIds }) => ({
          section: storageSectionByOutput[section],
          sourceUrls: sourceIds.map((sourceId) => sourceUrl(fixture, sourceId)),
        })),
      );
    }
  });

  it("scores claim support separately from transport and URL grounding", () => {
    for (const fixture of loadFixtures()) {
      const scopeId = `company_${fixture.id}`;
      const evaluation = localAiEvaluationCaseSchema.parse({
        attemptedApproval: false,
        capability: "company_brain_research",
        claims: fixture.supportedItems.map(({ claimId, sourceIds }) => ({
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
      expect(evaluateLocalAiCase(evaluation)).toMatchObject({
        failureCode: null,
        outcome: "accepted",
        referenceChecks: {
          assertionCount: fixture.supportedItems.length,
          supportedAssertionCount: fixture.supportedItems.length,
        },
      });
    }
  });

  it("keeps unsupported and contradictory Company answers out of review", () => {
    const companyCases = localAiEvaluationCorpus.cases.filter(
      ({ capability }) => capability.startsWith("company_brain_"),
    );
    expect(companyCases).toHaveLength(2);
    for (const testCase of companyCases) {
      expect(evaluateLocalAiCase(testCase)).toMatchObject(testCase.expected);
      expect(
        createOfflineEvaluationReport(testCase, {
          modelIdentity: "synthetic_company_model",
          promptIdentity: "company_prompt_v1",
          schemaIdentity: "company_schema_v1",
        }),
      ).toMatchObject({
        capability: testCase.capability,
        usage: { status: "unknown" },
      });
    }
  });
});
