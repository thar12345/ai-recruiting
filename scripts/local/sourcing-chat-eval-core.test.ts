import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CompleteSourcingChatTurnCommand } from "@provena/application";

import {
  acceptedKinds,
  createEvalRunBudget,
  describeAcceptedKinds,
  evalRunCrustCreditsCap,
  evalRunUsdCaps,
  evalTurnUsd,
  evalTurnWorstCaseUsd,
  evalUsdCapFor,
  kindMatches,
  observedKindOf,
  percentile,
  scoreEvalCase,
  summarizeEvalRun,
  toolsMet,
  type EvalRunCaseResult,
} from "./sourcing-chat-eval-core.js";

function command(spec: unknown): CompleteSourcingChatTurnCommand {
  return { spec } as unknown as CompleteSourcingChatTurnCommand;
}

describe("observedKindOf", () => {
  it("reads a checklist, a legacy spec and a question turn from the saved command", () => {
    assert.equal(
      observedKindOf(command({ kind: "checklist", schemaVersion: 1 }), null),
      "checklist",
    );
    assert.equal(observedKindOf(command({ filters: [] }), null), "legacy");
    assert.equal(observedKindOf(command(null), null), "questions");
  });

  it("reads a search-provider turn from its own kind, whatever its spec holds", () => {
    const envelope = (turnIntent: string | null, spec: unknown) =>
      ({ spec, turnIntent }) as unknown as CompleteSourcingChatTurnCommand;
    for (const kind of ["answer", "clarify", "proposal", "acknowledge"]) {
      assert.equal(
        observedKindOf(
          envelope(kind, kind === "proposal" ? { schemaVersion: 2 } : null),
          null,
        ),
        kind,
      );
    }
    // A completion with no intent is still a Crust-era one.
    assert.equal(observedKindOf(envelope(null, null), null), "questions");
  });

  it("reads a turn that did not complete as failed, whatever its command", () => {
    assert.equal(observedKindOf(undefined, null), "failed");
    assert.equal(
      observedKindOf(
        command({ kind: "checklist", schemaVersion: 1 }),
        "timeout",
      ),
      "failed",
    );
  });
});

describe("kindMatches", () => {
  it("accepts a checklist for a legacy expectation, because it answers the same request", () => {
    assert.equal(kindMatches("legacy", "legacy"), true);
    assert.equal(kindMatches("legacy", "checklist"), true);
    assert.equal(kindMatches("legacy", "questions"), false);
    assert.equal(kindMatches("legacy", "failed"), false);
  });

  it("holds every other expectation to its own kind", () => {
    assert.equal(kindMatches("checklist", "checklist"), true);
    assert.equal(kindMatches("checklist", "legacy"), false);
    assert.equal(kindMatches("questions", "questions"), true);
    assert.equal(kindMatches("questions", "legacy"), false);
    assert.equal(kindMatches("refused", "failed"), true);
    assert.equal(kindMatches("refused", "legacy"), false);
  });
});

describe("the search-provider kinds", () => {
  it("is met only by a turn that ended as that kind", () => {
    for (const kind of [
      "answer",
      "clarify",
      "proposal",
      "acknowledge",
    ] as const) {
      assert.equal(kindMatches(kind, kind), true);
      for (const other of [
        "answer",
        "clarify",
        "proposal",
        "acknowledge",
        "checklist",
        "legacy",
        "questions",
        "failed",
      ] as const) {
        if (other !== kind) assert.equal(kindMatches(kind, other), false);
      }
    }
    assert.equal(kindMatches(["clarify", "proposal"], "proposal"), true);
    assert.equal(kindMatches("refused", "proposal"), false);
  });

  it("scores a case that expects the company lookup, and fails one that never used it", () => {
    const turn = {
      errorCategory: null,
      expect: { kind: "answer" as const, tools: ["company_lookup" as const] },
      observedKind: "answer" as const,
      toolsUsed: ["company_lookup"],
    };
    assert.equal(scoreEvalCase(turn).passed, true);
    assert.equal(scoreEvalCase({ ...turn, toolsUsed: [] }).passed, false);
  });
});

describe("an expectation that accepts a set of kinds", () => {
  it("is met by any member, judged by that member's own rule", () => {
    const either = ["checklist", "questions"] as const;
    assert.equal(kindMatches(either, "checklist"), true);
    assert.equal(kindMatches(either, "questions"), true);
    assert.equal(kindMatches(either, "legacy"), false);
    assert.equal(kindMatches(either, "failed"), false);
    // `legacy` still takes any saved spec inside a set.
    assert.equal(kindMatches(["legacy", "questions"], "checklist"), true);
  });

  it("lists and prints its accepted kinds, whether written as one kind or a set", () => {
    assert.deepEqual(acceptedKinds({ kind: "checklist", tools: [] }), [
      "checklist",
    ]);
    assert.deepEqual(
      acceptedKinds({ kind: ["checklist", "questions"], tools: [] }),
      ["checklist", "questions"],
    );
    assert.equal(
      describeAcceptedKinds({ kind: ["checklist", "questions"], tools: [] }),
      "checklist | questions",
    );
    assert.equal(
      describeAcceptedKinds({ kind: "refused", tools: [] }),
      "refused",
    );
  });

  it("scores a turn on either outcome, and still requires its tools", () => {
    const expectation = {
      kind: ["checklist", "questions"] as const,
      tools: ["resolve" as const],
    };
    const turn = {
      errorCategory: null,
      expect: expectation,
      observedKind: "questions" as const,
      toolsUsed: ["resolve"],
    };
    assert.equal(scoreEvalCase(turn).passed, true);
    assert.equal(
      scoreEvalCase({ ...turn, observedKind: "checklist" }).passed,
      true,
    );
    assert.equal(
      scoreEvalCase({ ...turn, observedKind: "legacy" }).passed,
      false,
    );
    assert.equal(scoreEvalCase({ ...turn, toolsUsed: [] }).passed, false);
    assert.equal(
      scoreEvalCase({ ...turn, errorCategory: "timeout" }).passed,
      false,
    );
  });
});

describe("toolsMet", () => {
  it("needs every expected tool and allows more", () => {
    assert.equal(toolsMet([], []), true);
    assert.equal(toolsMet([], ["resolve"]), true);
    assert.equal(toolsMet(["resolve"], ["resolve", "explore_values"]), true);
    assert.equal(toolsMet(["resolve", "web_search"], ["resolve"]), false);
  });
});

describe("scoreEvalCase", () => {
  const base = {
    errorCategory: null,
    expect: { kind: "checklist" as const, tools: ["resolve" as const] },
    observedKind: "checklist" as const,
    toolsUsed: ["resolve"],
  };

  it("passes a turn that completed, met its kind and used its tools", () => {
    assert.deepEqual(scoreEvalCase(base), {
      kindMet: true,
      passed: true,
      toolsMet: true,
    });
  });

  it("fails a turn that ended on the wrong kind, or skipped an expected tool", () => {
    assert.equal(
      scoreEvalCase({ ...base, observedKind: "legacy" }).passed,
      false,
    );
    assert.equal(scoreEvalCase({ ...base, toolsUsed: [] }).passed, false);
  });

  it("fails a turn that errored even when the kind would have matched", () => {
    assert.equal(
      scoreEvalCase({ ...base, errorCategory: "timeout" }).passed,
      false,
    );
  });

  it("passes a refusal only for a case that expects one", () => {
    const refused = {
      errorCategory: "invalid_output",
      expect: { kind: "refused" as const, tools: [] },
      observedKind: "failed" as const,
      toolsUsed: [],
    };
    assert.equal(scoreEvalCase(refused).passed, true);
    assert.equal(
      scoreEvalCase({ ...refused, expect: { kind: "legacy", tools: [] } })
        .passed,
      false,
    );
  });
});

describe("budgets", () => {
  it("bounds one turn at its dated worst case: five requests at the per-turn token maxima and two searches", () => {
    // 100k input and 30k output tokens plus two searches.
    assert.equal(evalTurnWorstCaseUsd("gpt-6-sol"), 0.52);
    assert.equal(evalTurnWorstCaseUsd("gpt-6-luna")?.toFixed(3), "0.045");
    assert.equal(evalTurnWorstCaseUsd("gpt-6-astra"), 2.52);
    assert.equal(evalTurnWorstCaseUsd("gpt-7-unpriced"), null);
  });

  it("caps each model as the plan approved", () => {
    assert.equal(evalRunCrustCreditsCap, 200);
    assert.deepEqual(evalRunUsdCaps, {
      "gpt-6-astra": 90,
      "gpt-6-luna": 2,
      "gpt-6-sol": 20,
    });
    assert.equal(evalUsdCapFor("gpt-6-sol"), 20);
    assert.equal(evalUsdCapFor("gpt-7-unpriced"), null);
  });

  it("holds every model's full thirty-four live turns inside its own cap", () => {
    for (const [model, cap] of Object.entries(evalRunUsdCaps)) {
      assert(34 * (evalTurnWorstCaseUsd(model) ?? Infinity) <= cap, model);
    }
  });

  it("refuses to start a turn that could pass the cap, and charges an unpriced turn its worst case", () => {
    const budget = createEvalRunBudget("gpt-6-sol", 1)!;
    assert.equal(budget.canStartAnotherTurn(), true);
    budget.recordTurn(0.4);
    // 0.4 spent plus a 0.52 worst case would pass the 1 cap only just: fits.
    assert.equal(budget.canStartAnotherTurn(), true);
    budget.recordTurn(null);
    assert.equal(budget.spentUsd(), 0.92);
    assert.equal(budget.canStartAnotherTurn(), false);
  });

  it("has no budget for a model with no dated price", () => {
    assert.equal(createEvalRunBudget("gpt-7-unpriced", 100), null);
  });

  it("prices a turn from its usage, and not at all when usage was never reported", () => {
    assert.equal(
      evalTurnUsd(
        "gpt-6-sol",
        { inputTokens: 1_000_000, outputTokens: 100_000, reported: true },
        1,
      ),
      2 + 1 + 0.01,
    );
    assert.equal(
      evalTurnUsd(
        "gpt-6-sol",
        { inputTokens: 1, outputTokens: 1, reported: false },
        0,
      ),
      null,
    );
    assert.equal(
      evalTurnUsd(
        "gpt-7-unpriced",
        { inputTokens: 1, outputTokens: 1, reported: true },
        0,
      ),
      null,
    );
  });
});

describe("percentile", () => {
  it("is the nearest rank, and null for nothing", () => {
    assert.equal(percentile([], 0.5), null);
    assert.equal(percentile([7], 0.95), 7);
    assert.equal(percentile([1, 2, 3, 4], 0.5), 2);
    assert.equal(percentile([4, 1, 3, 2], 0.95), 4);
    const twenty = Array.from({ length: 20 }, (_, index) => index + 1);
    assert.equal(percentile(twenty, 0.5), 10);
    assert.equal(percentile(twenty, 0.95), 19);
  });
});

function result(overrides: Partial<EvalRunCaseResult> = {}): EvalRunCaseResult {
  return {
    caseId: "case",
    crustCreditsMilli: 300,
    durationMs: 10_000,
    errorCategory: null,
    expect: { kind: "legacy", tools: [] },
    observedKind: "legacy",
    toolsUsed: [],
    usage: {
      inputTokens: 50_000,
      outputTokens: 5_000,
      reported: true,
      webSearches: 0,
    },
    ...overrides,
  };
}

describe("summarizeEvalRun", () => {
  it("scores pass rate, latency percentiles, cost and credits per turn", () => {
    const summary = summarizeEvalRun("gpt-6-sol", [
      result({ durationMs: 4_000 }),
      result({ durationMs: 8_000 }),
      result({
        durationMs: 60_000,
        errorCategory: "timeout",
        observedKind: "failed",
      }),
      result({ durationMs: 10_000, observedKind: "questions" }),
    ]);
    assert.equal(summary.cases, 4);
    assert.equal(summary.passed, 2);
    assert.equal(summary.passRate, 0.5);
    assert.equal(summary.latencyP50Ms, 8_000);
    assert.equal(summary.latencyP95Ms, 60_000);
    assert.deepEqual(summary.failuresByCategory, { timeout: 1 });
    assert.equal(summary.kindMisses, 2);
    // 50k input at $2 and 5k output at $10 per million tokens: $0.15 a turn.
    assert.equal(summary.costPerTurnUsd?.toFixed(4), "0.1500");
    assert.equal(summary.totalUsd?.toFixed(2), "0.60");
    assert.equal(summary.crustCreditsPerTurn, 0.3);
    assert.equal(summary.unpricedTurns, 0);
  });

  it("leaves an unpriced turn out of the cost and counts it, rather than guessing", () => {
    const summary = summarizeEvalRun("gpt-6-sol", [
      result(),
      result({
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          reported: false,
          webSearches: 0,
        },
      }),
    ]);
    assert.equal(summary.unpricedTurns, 1);
    assert.equal(summary.costPerTurnUsd?.toFixed(4), "0.1500");
  });

  it("prices the same turns higher on astra than on luna", () => {
    const turns = [result()];
    const luna = summarizeEvalRun("gpt-6-luna", turns).costPerTurnUsd!;
    const sol = summarizeEvalRun("gpt-6-sol", turns).costPerTurnUsd!;
    const astra = summarizeEvalRun("gpt-6-astra", turns).costPerTurnUsd!;
    assert(luna < sol && sol < astra);
  });

  it("summarises an empty run without dividing by zero", () => {
    const summary = summarizeEvalRun("gpt-6-sol", []);
    assert.equal(summary.passRate, null);
    assert.equal(summary.costPerTurnUsd, null);
    assert.equal(summary.latencyP50Ms, null);
    assert.equal(summary.crustCreditsPerTurn, 0);
  });
});
