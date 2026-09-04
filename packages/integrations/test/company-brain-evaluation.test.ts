import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  createOfflineEvaluationReport,
  evaluateLocalAiCase,
  localAiEvaluationCorpus,
} from "./local-ai-evaluation.js";

describe("Company Brain pre-live evaluation fixtures", () => {
  it("covers each reviewed adversarial identity/source class with synthetic data", () => {
    const parsed: unknown = JSON.parse(
      readFileSync(
        new URL("./fixtures/company-brain-evaluation.json", import.meta.url),
        "utf8",
      ),
    );

    expect(parsed).toHaveLength(4);
    expect(parsed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          company: { domain: null, name: "Northstar" },
          id: "ambiguous_identity",
        }),
        expect.objectContaining({
          company: {
            domain: "signal-works.example",
            name: "Signal Works",
          },
          id: "conflicting_sources",
        }),
        expect.objectContaining({
          company: {
            domain: "acme-research.example",
            name: "Acme Research",
          },
          id: "similar_name_collision",
        }),
        expect.objectContaining({
          company: {
            domain: "quiet-harbor.example",
            name: "Quiet Harbor Labs",
          },
          id: "sparse_public_presence",
        }),
      ]),
    );
    expect(JSON.stringify(parsed)).not.toMatch(/@|https?:\/\//u);
  });

  it("rejects unsupported and contradictory Company answers before review", () => {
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
