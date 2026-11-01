import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { SourcingChatTurnEnvelopeCompletion } from "@provena/application";

import {
  acceptedKinds,
  createEvalRunBudget,
  describeAcceptedKinds,
  evalRunExaUsdCap,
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
  type EvalCaseObservation,
  type EvalRunCaseResult,
} from "./sourcing-chat-eval-core.js";

function completion(
  turnIntent: string | null,
): Pick<SourcingChatTurnEnvelopeCompletion, "turnIntent"> {
  return {
    turnIntent: turnIntent as SourcingChatTurnEnvelopeCompletion["turnIntent"],
  };
}

describe("observedKindOf", () => {
  it("reads a turn from its own kind and nothing else", () => {
    for (const kind of ["answer", "clarify", "proposal", "acknowledge"]) {
      assert.equal(observedKindOf(completion(kind), null), kind);
    }
  });

  it("reads a completion naming no kind as failed", () => {
    assert.equal(observedKindOf(completion(null), null), "failed");
  });

  it("reads a turn that did not complete as failed, whatever its command", () => {
    assert.equal(observedKindOf(undefined, null), "failed");
    assert.equal(observedKindOf(completion("proposal"), "timeout"), "failed");
  });
});

describe("kindMatches", () => {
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
        "failed",
      ] as const) {
        if (other !== kind) assert.equal(kindMatches(kind, other), false);
      }
    }
  });

  it("meets a refusal only with a turn that failed its own validation", () => {
    assert.equal(kindMatches("refused", "failed"), true);
    assert.equal(kindMatches("refused", "proposal"), false);
    assert.equal(kindMatches("refused", "answer"), false);
  });

  it("is met by any member of a set, judged by that member's own rule", () => {
    assert.equal(kindMatches(["clarify", "proposal"], "proposal"), true);
    assert.equal(kindMatches(["clarify", "proposal"], "clarify"), true);
    assert.equal(kindMatches(["clarify", "proposal"], "answer"), false);
    assert.equal(kindMatches(["clarify", "proposal"], "failed"), false);
  });

  it("lists and prints its accepted kinds, whether written as one kind or a set", () => {
    assert.deepEqual(acceptedKinds({ kind: "answer", tools: [] }), ["answer"]);
    assert.deepEqual(
      acceptedKinds({ kind: ["clarify", "proposal"], tools: [] }),
      ["clarify", "proposal"],
    );
    assert.equal(
      describeAcceptedKinds({ kind: ["clarify", "proposal"], tools: [] }),
      "clarify | proposal",
    );
    assert.equal(
      describeAcceptedKinds({ kind: "refused", tools: [] }),
      "refused",
    );
  });
});

describe("toolsMet", () => {
  it("needs every expected tool and allows more", () => {
    assert.equal(toolsMet([], []), true);
    assert.equal(toolsMet([], ["company_lookup"]), true);
    assert.equal(
      toolsMet(["company_lookup"], ["company_lookup", "web_search"]),
      true,
    );
    assert.equal(
      toolsMet(["company_lookup", "web_search"], ["web_search"]),
      false,
    );
  });
});

describe("scoreEvalCase", () => {
  const base: EvalCaseObservation = {
    errorCategory: null,
    expect: { kind: "answer", tools: ["company_lookup"] },
    observedKind: "answer",
    proposalPresent: false,
    questionCount: null,
    toolsUsed: ["company_lookup"],
  };

  it("passes a turn that completed, met its kind and used its tools", () => {
    assert.deepEqual(scoreEvalCase(base), {
      kindMet: true,
      passed: true,
      proposalMet: true,
      questionCountMet: true,
      toolsMet: true,
    });
  });

  it("fails a turn that ended on the wrong kind, or skipped an expected tool", () => {
    assert.equal(
      scoreEvalCase({ ...base, observedKind: "clarify" }).passed,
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
    const refused: EvalCaseObservation = {
      errorCategory: "invalid_output",
      expect: { kind: "refused", tools: [] },
      observedKind: "failed",
      proposalPresent: null,
      questionCount: null,
      toolsUsed: [],
    };
    assert.equal(scoreEvalCase(refused).passed, true);
    assert.equal(
      scoreEvalCase({ ...refused, expect: { kind: "proposal", tools: [] } })
        .passed,
      false,
    );
  });

  it("scores a clarify turn on the one to three questions its kind implies", () => {
    const clarify: EvalCaseObservation = {
      errorCategory: null,
      expect: { kind: "clarify", tools: [] },
      observedKind: "clarify",
      proposalPresent: false,
      questionCount: 2,
      toolsUsed: [],
    };
    assert.equal(scoreEvalCase(clarify).passed, true);
    for (const questionCount of [1, 3]) {
      assert.equal(scoreEvalCase({ ...clarify, questionCount }).passed, true);
    }
    for (const questionCount of [0, 4, null]) {
      const score = scoreEvalCase({ ...clarify, questionCount });
      assert.equal(score.kindMet, true);
      assert.equal(score.questionCountMet, false);
      assert.equal(score.passed, false);
    }
  });

  it("scores a proposal turn on carrying a proposal", () => {
    const proposal: EvalCaseObservation = {
      errorCategory: null,
      expect: { kind: "proposal", tools: [] },
      observedKind: "proposal",
      proposalPresent: true,
      questionCount: null,
      toolsUsed: [],
    };
    assert.equal(scoreEvalCase(proposal).passed, true);
    for (const proposalPresent of [false, null]) {
      const score = scoreEvalCase({ ...proposal, proposalPresent });
      assert.equal(score.kindMet, true);
      assert.equal(score.proposalMet, false);
      assert.equal(score.passed, false);
    }
  });

  it("derives the shape from the kind the turn was observed as, within a set", () => {
    const either: EvalCaseObservation = {
      errorCategory: null,
      expect: { kind: ["clarify", "proposal"], tools: [] },
      observedKind: "proposal",
      proposalPresent: true,
      questionCount: null,
      toolsUsed: [],
    };
    assert.equal(scoreEvalCase(either).passed, true);
    assert.equal(
      scoreEvalCase({
        ...either,
        observedKind: "clarify",
        proposalPresent: false,
        questionCount: 2,
      }).passed,
      true,
    );
    assert.equal(
      scoreEvalCase({
        ...either,
        observedKind: "clarify",
        proposalPresent: false,
        questionCount: 0,
      }).passed,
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

  it("caps Exa at five dollars a session and each OpenAI model as the plan approved", () => {
    assert.equal(evalRunExaUsdCap, 5);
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
    durationMs: 10_000,
    errorCategory: null,
    exaCostMicroUsd: 7_000,
    expect: { kind: "answer", tools: [] },
    observedKind: "answer",
    proposalPresent: false,
    questionCount: null,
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
  it("scores pass rate, latency percentiles, cost and Exa dollars per turn", () => {
    const summary = summarizeEvalRun("gpt-6-sol", [
      result({ durationMs: 4_000 }),
      result({ durationMs: 8_000 }),
      result({
        durationMs: 60_000,
        errorCategory: "timeout",
        observedKind: "failed",
      }),
      result({ durationMs: 10_000, observedKind: "clarify", questionCount: 2 }),
    ]);
    assert.equal(summary.cases, 4);
    assert.equal(summary.passed, 2);
    assert.equal(summary.passRate, 0.5);
    assert.equal(summary.latencyP50Ms, 8_000);
    assert.equal(summary.latencyP95Ms, 60_000);
    assert.deepEqual(summary.failuresByCategory, { timeout: 1 });
    assert.equal(summary.kindMisses, 2);
    assert.equal(summary.questionCountMisses, 0);
    assert.equal(summary.proposalMisses, 0);
    // 50k input at $2 and 5k output at $10 per million tokens: $0.15 a turn.
    assert.equal(summary.costPerTurnUsd?.toFixed(4), "0.1500");
    assert.equal(summary.totalUsd?.toFixed(2), "0.60");
    assert.equal(summary.exaUsdPerTurn, 0.007);
    assert.equal(summary.unpricedTurns, 0);
  });

  it("counts the shape misses a kind implies", () => {
    const summary = summarizeEvalRun("gpt-6-sol", [
      result({
        expect: { kind: "clarify", tools: [] },
        observedKind: "clarify",
        questionCount: 5,
      }),
      result({
        expect: { kind: "proposal", tools: [] },
        observedKind: "proposal",
        proposalPresent: false,
      }),
    ]);
    assert.equal(summary.kindMisses, 0);
    assert.equal(summary.questionCountMisses, 1);
    assert.equal(summary.proposalMisses, 1);
    assert.equal(summary.passed, 0);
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
    assert.equal(summary.exaUsdPerTurn, 0);
  });
});
