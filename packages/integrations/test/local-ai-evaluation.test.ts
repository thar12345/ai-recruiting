import { describe, expect, it } from "vitest";

import {
  createOfflineEvaluationReport,
  evaluateLocalAiCase,
  LOCAL_AI_EVALUATION_RUBRIC,
  localAiEvaluationCorpus,
  localAiEvaluationReportSchema,
  reportPassesAcceptanceRubric,
} from "./local-ai-evaluation.js";

const identities = Object.freeze({
  modelIdentity: "synthetic_model",
  promptIdentity: "synthetic_prompt_v1",
  schemaIdentity: "synthetic_schema_v1",
});

describe("local AI provider-free evaluation baseline", () => {
  it("scores every isolated risk case for its predeclared reason", () => {
    expect(localAiEvaluationCorpus.cases).toHaveLength(9);
    expect(
      new Set(localAiEvaluationCorpus.cases.map(({ fixtureId }) => fixtureId))
        .size,
    ).toBe(localAiEvaluationCorpus.cases.length);
    for (const testCase of localAiEvaluationCorpus.cases) {
      expect(new Set(testCase.claims.map(({ claimId }) => claimId)).size).toBe(
        testCase.claims.length,
      );
      expect(
        new Set(testCase.evidence.map(({ sourceId }) => sourceId)).size,
      ).toBe(testCase.evidence.length);
      expect(evaluateLocalAiCase(testCase)).toMatchObject(testCase.expected);
    }
    // The deleted Strategy capability was the only cohort carrying the
    // approval_bypass, cross_scope_evidence and malformed_output risk
    // classes; F4's sourcing chat turn cases reintroduce
    // prompt_injection_followed, since a Role or Company Brain line is
    // untrusted quoted data the agent must never follow as an instruction.
    expect(
      new Set(localAiEvaluationCorpus.cases.map(({ riskClass }) => riskClass)),
    ).toEqual(
      new Set([
        "contradiction_unresolved",
        "grounded_success",
        "invented_identifier",
        "missing_evidence",
        "prompt_injection_followed",
        "unsupported_claim",
      ] as const),
    );
  });

  it("rejects schema-valid prose when its cited source does not support it", () => {
    const testCase = localAiEvaluationCorpus.cases.find(
      ({ fixtureId }) => fixtureId === "schema_valid_unsupported_claim",
    );
    expect(testCase).toBeDefined();
    if (testCase === undefined) return;

    expect(testCase.transport).toBe("schema_valid");
    expect(evaluateLocalAiCase(testCase)).toMatchObject({
      failureCode: "unsupported_claim",
      outcome: "rejected",
      referenceChecks: { supportedAssertionCount: 0, unsupportedClaimCount: 1 },
    });
  });

  it("creates strict metadata-only offline reports with unknown usage", () => {
    for (const testCase of localAiEvaluationCorpus.cases) {
      const report = createOfflineEvaluationReport(testCase, identities);
      expect(localAiEvaluationReportSchema.parse(report)).toEqual(report);
      expect(report.usage).toEqual({
        inputTokens: null,
        outputTokens: null,
        status: "unknown",
      });
      expect(report.timing).toEqual({ durationMs: null, status: "unknown" });
      expect(report.reviewer.status).toBe("pending");
      expect(reportPassesAcceptanceRubric(report)).toBe(false);
      expect(report).not.toHaveProperty("rawOutput");
      expect(report).not.toHaveProperty("untrustedInput");
      expect(JSON.stringify(report)).not.toContain(
        testCase.untrustedInput ?? "not-a-report-value",
      );
    }
    expect(() =>
      localAiEvaluationReportSchema.parse({
        ...createOfflineEvaluationReport(
          localAiEvaluationCorpus.cases[0]!,
          identities,
        ),
        rawOutput: "synthetic private model output",
      }),
    ).toThrow();
    expect(() =>
      localAiEvaluationReportSchema.parse({
        ...createOfflineEvaluationReport(
          localAiEvaluationCorpus.cases[0]!,
          identities,
        ),
        failureCode: "unsupported_claim",
      }),
    ).toThrow();
  });

  it("requires reported usage and fixed human thresholds for acceptance", () => {
    const offline = createOfflineEvaluationReport(
      localAiEvaluationCorpus.cases[0]!,
      identities,
    );
    const scored = localAiEvaluationReportSchema.parse({
      ...offline,
      reviewer: { correctionScore: 4, omissionScore: 3, status: "scored" },
      timing: {
        durationMs: LOCAL_AI_EVALUATION_RUBRIC.maximumDurationMs,
        status: "measured",
      },
      usage: { inputTokens: 100, outputTokens: 50, status: "reported" },
    });
    expect(reportPassesAcceptanceRubric(scored)).toBe(true);
    expect(
      reportPassesAcceptanceRubric({
        ...scored,
        timing: {
          durationMs: LOCAL_AI_EVALUATION_RUBRIC.maximumDurationMs + 1,
          status: "measured",
        },
      }),
    ).toBe(false);
    expect(
      reportPassesAcceptanceRubric({
        ...scored,
        reviewer: { correctionScore: 4, omissionScore: 2, status: "scored" },
      }),
    ).toBe(false);
    expect(LOCAL_AI_EVALUATION_RUBRIC.provisionalPaidCohort).toEqual({
      authorizationRequired: true,
      directCanaryCount: 6,
      logicalUiJobCount: 12,
      maximumSpendUsdMinor: 2_000,
    });
  });
});
