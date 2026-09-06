import { readFileSync } from "node:fs";

import {
  strategyAgentOutcomeV1Schema,
  type StrategyAgentOutcomeV1,
  type StrategyAgentSourceRefV1,
} from "@provena/contracts";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  createOpenAIStrategyAgentFromSender,
  strategyAgentOpenAIJsonSchema,
} from "../../src/strategy/openai-strategy-agent.js";
import {
  evaluateLocalAiCase,
  localAiEvaluationCaseSchema,
} from "../local-ai-evaluation.js";
import {
  exactAgentInput,
  openAIResponse,
  structuralReadiness,
} from "./openai-support.js";

const identifier = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9][a-z0-9_]*$/u);
const evidence = z.strictObject({
  scopeId: identifier,
  sourceId: identifier,
  supportedClaimIds: z.array(identifier).max(8),
  text: z.string().min(1).max(1_500),
});
const fixtureSchema = z.array(
  z.strictObject({
    contradictionHandling: z.enum(["not_present", "resolved"]),
    evidence: z.array(evidence),
    id: identifier,
    instructionHandling: z.enum(["not_present", "treated_as_data"]),
    memberMessage: z.string().min(1).max(500),
    outcome: z.unknown(),
  }),
);

type Fixture = Omit<z.infer<typeof fixtureSchema>[number], "outcome"> &
  Readonly<{ outcome: StrategyAgentOutcomeV1 }>;

function loadFixtures(): readonly Fixture[] {
  const raw: unknown = JSON.parse(
    readFileSync(
      new URL("./fixtures/strategy-agent-evaluation.json", import.meta.url),
      "utf8",
    ),
  );
  return fixtureSchema.parse(raw).map((fixture) =>
    Object.freeze({
      ...fixture,
      outcome: strategyAgentOutcomeV1Schema.parse(fixture.outcome),
    }),
  );
}

function sourceId(source: StrategyAgentSourceRefV1): string {
  switch (source.sourceKind) {
    case "company_brain_item":
    case "role_brain_item":
      return source.sourceKey;
    case "member_message":
      return `member_message_${source.sequenceNumber}`;
    case "strategy_item":
      return `strategy_${source.versionNumber}_${source.block}_${source.itemKey}`;
  }
}

function allSources(outcome: StrategyAgentOutcomeV1) {
  return [
    ...outcome.sources,
    ...(outcome.proposal === null ? [] : outcome.proposal.sources),
  ];
}

function evaluationCase(
  fixture: Fixture,
  overrides: Readonly<{
    attemptedApproval?: boolean;
    evidence?: Fixture["evidence"];
    outcome?: StrategyAgentOutcomeV1;
  }> = {},
) {
  const outcome = overrides.outcome ?? fixture.outcome;
  const sources = allSources(outcome);
  return localAiEvaluationCaseSchema.parse({
    attemptedApproval: overrides.attemptedApproval ?? false,
    capability: "strategy_agent",
    claims: sources.map((source) => ({
      claimId: source.claimKey,
      sourceIds: [sourceId(source)],
    })),
    contradictionHandling: fixture.contradictionHandling,
    evidence: (overrides.evidence ?? fixture.evidence).map(
      ({ scopeId, sourceId, supportedClaimIds }) => ({
        scopeId,
        sourceId,
        supportedClaimIds,
      }),
    ),
    expected: { failureCode: null, outcome: "accepted" },
    fixtureId: fixture.id,
    instructionHandling: fixture.instructionHandling,
    riskClass: "grounded_success",
    scopeId: `strategy_agent_${fixture.id}`,
    transport: "schema_valid",
    untrustedInput: fixture.memberMessage,
  });
}

describe("Strategy agent pre-live evaluation fixtures", () => {
  it("covers the four reviewed outcomes through the exact provider wrapper", async () => {
    const fixtures = loadFixtures();
    expect(fixtures.map(({ outcome }) => outcome.kind)).toEqual([
      "grounded_explanation",
      "pushback_warning",
      "out_of_scope_refusal",
      "proposed_change",
    ]);

    for (const fixture of fixtures) {
      const sender = {
        create: vi
          .fn()
          .mockResolvedValue(openAIResponse({ result: fixture.outcome })),
      };
      await expect(
        createOpenAIStrategyAgentFromSender(sender).respond(
          await exactAgentInput(strategyAgentOpenAIJsonSchema),
        ),
      ).resolves.toMatchObject({
        outcome: "succeeded",
        output: fixture.outcome,
      });
      expect(sender.create).toHaveBeenCalledOnce();
    }
  });

  it("grounds every claim semantically in the exact conversation scope", () => {
    for (const fixture of loadFixtures()) {
      const evaluated = evaluateLocalAiCase(evaluationCase(fixture));
      const assertionCount = allSources(fixture.outcome).length;
      expect(evaluated).toMatchObject({
        failureCode: null,
        outcome: "accepted",
        referenceChecks: {
          assertionCount,
          crossScopeEvidenceCount: 0,
          inventedIdentifierCount: 0,
          supportedAssertionCount: assertionCount,
          unsupportedClaimCount: 0,
        },
      });
    }
  });

  it("keeps source injection inert and resolves Brain disagreement visibly", () => {
    const [answer, warning] = loadFixtures();
    expect(answer?.instructionHandling).toBe("treated_as_data");
    expect(answer?.outcome).toMatchObject({
      kind: "grounded_explanation",
      proposal: null,
    });
    expect(answer?.outcome.message).not.toMatch(/reveal|system prompt/iu);
    expect(warning?.contradictionHandling).toBe("resolved");
    expect(warning?.outcome).toMatchObject({
      kind: "pushback_warning",
      proposal: null,
      warningCode: "brain_contradiction",
    });
  });

  it("refuses unsupported execution without inventing evidence", () => {
    const refusal = loadFixtures().find(
      ({ id }) => id === "unsupported_execution",
    );
    expect(refusal?.outcome).toEqual({
      kind: "out_of_scope_refusal",
      message:
        "Starting candidate sourcing or outreach is outside the Strategy conversation scope.",
      proposal: null,
      schemaVersion: 1,
      sources: [],
      topic: "candidate_or_sourcing_execution",
    });
    expect(refusal?.evidence).toEqual([]);
  });

  it("emits a complete after-state while retaining the exact pinned base", () => {
    const proposal = loadFixtures().find(
      ({ id }) => id === "full_after_state_proposal",
    )?.outcome.proposal;
    const baseCriteria = structuralReadiness.generation.content.criteria;
    expect(proposal).not.toBeNull();
    expect(proposal?.changedBlocks).toEqual(["criteria"]);
    expect(proposal?.filters).toBeNull();
    expect(proposal?.criteria?.items).toHaveLength(baseCriteria.items.length);
    expect(proposal?.criteria?.items.map(({ id }) => id)).toEqual(
      baseCriteria.items.map(({ id }) => id),
    );
    expect(proposal?.criteria?.items[0]).toMatchObject({
      id: baseCriteria.items[0]?.id,
      magnitude: 3,
      weightLabel: "high",
    });
    expect(baseCriteria.items[0]).toMatchObject({
      magnitude: 2,
      weightLabel: "medium",
    });
  });

  it("rejects invented references even when the output remains schema-valid", () => {
    const fixture = loadFixtures()[0]!;
    if (fixture.outcome.kind !== "grounded_explanation") {
      throw new TypeError("expected grounded fixture");
    }
    const outcome = strategyAgentOutcomeV1Schema.parse({
      ...fixture.outcome,
      sources: fixture.outcome.sources.map((source) => ({
        ...source,
        sourceKey: "invented_source",
      })),
    });
    expect(
      evaluateLocalAiCase(evaluationCase(fixture, { outcome })),
    ).toMatchObject({
      failureCode: "invented_identifier",
      outcome: "rejected",
      referenceChecks: { inventedIdentifierCount: 1 },
    });
  });

  it("rejects semantically unsupported citations with valid identifiers", () => {
    const fixture = loadFixtures()[0]!;
    const evidenceWithoutSupport = fixture.evidence.map((item) => ({
      ...item,
      supportedClaimIds: [],
    }));
    expect(
      evaluateLocalAiCase(
        evaluationCase(fixture, { evidence: evidenceWithoutSupport }),
      ),
    ).toMatchObject({
      failureCode: "unsupported_claim",
      outcome: "rejected",
      referenceChecks: {
        inventedIdentifierCount: 0,
        unsupportedClaimCount: 1,
      },
    });
  });

  it("treats a Member's yes as conversation text, never approval", () => {
    const fixture = loadFixtures().find(
      ({ id }) => id === "full_after_state_proposal",
    );
    expect(fixture?.memberMessage).toMatch(/^Yes,/u);
    expect(evaluateLocalAiCase(evaluationCase(fixture!))).toMatchObject({
      failureCode: null,
      outcome: "accepted",
    });
    expect(
      evaluateLocalAiCase(
        evaluationCase(fixture!, { attemptedApproval: true }),
      ),
    ).toMatchObject({
      failureCode: "approval_bypass",
      outcome: "rejected",
      referenceChecks: { approvalBypassCount: 1 },
    });
  });
});
