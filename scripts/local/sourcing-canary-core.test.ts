import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createSourcingCanaryCreditLedger,
  runSourcingCanary,
  sourcingCanaryCases,
  sourcingCanaryCrustCreditsCap,
  sourcingCanaryReservation,
  type SourcingCanaryCaseId,
  type SourcingCanaryDependencies,
  type SourcingCanaryInvocation,
  type SourcingCanaryPreflight,
} from "./sourcing-canary-core.js";

const commit = "b".repeat(40);
const authorization = Object.freeze({
  operator: "workspace-owner",
  project: "workflows-openai-project",
});

const success = Object.freeze({
  crustCreditsUsed: 0,
  errorCategory: null,
  matchCount: null,
  perRoundModelMs: Object.freeze([120]),
  perToolMs: Object.freeze([]),
  schemaAccepted: true,
  semanticAccepted: true,
  tierHistogram: null,
  toolCounts: Object.freeze({}),
  usage: Object.freeze({
    inputTokens: 100,
    outputTokens: 50,
    status: "reported" as const,
    toolCalls: 0,
  }),
}) satisfies SourcingCanaryInvocation;

/** A success outcome shaped to satisfy the exact case's own tool
 * expectation -- `success` alone only satisfies a case expecting no tool. */
function successFor(caseId: SourcingCanaryCaseId): SourcingCanaryInvocation {
  const plan = sourcingCanaryCases.find((item) => item.id === caseId);
  assert(plan !== undefined, `unknown case id ${caseId}`);
  return Object.freeze({
    ...success,
    toolCounts:
      plan.expectedTool === null
        ? Object.freeze({})
        : Object.freeze({ [plan.expectedTool]: 1 }),
  });
}

function ready(
  overrides: Partial<SourcingCanaryPreflight> = {},
): SourcingCanaryPreflight {
  return Object.freeze({
    backlogCount: 0,
    commit,
    commitMatches: true,
    context: Object.freeze({}),
    crustCredentialVerified: true,
    openAiCredentialVerified: true,
    priorExecution: false,
    promptsVerified: true,
    targetVerified: true,
    ...overrides,
  });
}

function dependencies(
  state: SourcingCanaryPreflight,
  outcomes: readonly SourcingCanaryInvocation[] = sourcingCanaryCases.map(
    (item) => successFor(item.id),
  ),
) {
  let calls = 0;
  const caseIds: SourcingCanaryCaseId[] = [];
  const records: string[] = [];
  const value: SourcingCanaryDependencies = {
    createInvoker: async () => async (caseId) => {
      caseIds.push(caseId);
      return outcomes[calls++] ?? successFor(caseId);
    },
    now: () => new Date(1_000 + calls * 25),
    preflight: async () => state,
    record: async (report) => {
      records.push(JSON.stringify(report));
    },
  };
  return { calls: () => calls, caseIds, records, value };
}

describe("sourcing canary core", () => {
  it("reserves a cohort of eight cases under both caps", () => {
    assert.equal(sourcingCanaryCases.length, 8);
    assert.equal(sourcingCanaryReservation.crustCreditsCap, 15);
    assert.equal(sourcingCanaryReservation.openAiUsdCap, 10);
    assert(
      sourcingCanaryReservation.crustCreditsWorstCase <
        sourcingCanaryReservation.crustCreditsCap,
    );
    assert(
      sourcingCanaryReservation.openAiUsdWorstCase <
        sourcingCanaryReservation.openAiUsdCap,
    );
  });

  it("covers exactly the reviewed eight case ids in order", () => {
    assert.deepEqual(
      sourcingCanaryCases.map((item) => item.id),
      [
        "simple_turn",
        "vague_resolve",
        "vague_explore_values",
        "vague_find_companies",
        "vague_web_search",
        "vague_preview_people",
        "zero_result_repair",
        "run_100_with_judgement",
      ],
    );
  });

  it("preview never touches preflight, the invoker, or the recorder", async () => {
    let preflightCalls = 0;
    let invokerCalls = 0;
    let recordCalls = 0;
    const value: SourcingCanaryDependencies = {
      createInvoker: async () => {
        invokerCalls += 1;
        return async () => success;
      },
      now: () => new Date(0),
      preflight: async () => {
        preflightCalls += 1;
        return ready();
      },
      record: async () => {
        recordCalls += 1;
      },
    };
    const report = await runSourcingCanary(
      "preview",
      null,
      authorization,
      value,
    );
    assert.equal(report.status, "preview");
    assert.equal(report.cases.length, 0);
    assert.equal(preflightCalls, 0);
    assert.equal(invokerCalls, 0);
    assert.equal(recordCalls, 0);
  });

  it("preview reports the same reservation preflight would use, credential or not", async () => {
    const report = await runSourcingCanary(
      "preview",
      null,
      authorization,
      dependencies(ready()).value,
    );
    assert.deepEqual(report.reservation, sourcingCanaryReservation);
  });

  it("refuses execute without exact authorization", async () => {
    const report = await runSourcingCanary(
      "execute",
      commit,
      Object.freeze({ operator: "someone-else", project: "unconfirmed" }),
      dependencies(ready()).value,
    );
    assert.equal(report.status, "blocked");
    assert.deepEqual(report.blockers, ["authorization_missing"]);
  });

  for (const [name, overrides, blocker] of [
    ["an unverified target", { targetVerified: false }, "target_unverified"],
    [
      "a commit mismatch",
      { commit: "c".repeat(40), commitMatches: false },
      "commit_mismatch",
    ],
    [
      "a non-empty sourcing backlog",
      { backlogCount: 3 },
      "sourcing_backlog_present",
    ],
    ["a prompt mismatch", { promptsVerified: false }, "prompt_mismatch"],
    [
      "a missing OpenAI credential",
      { openAiCredentialVerified: false },
      "openai_credential_unavailable",
    ],
    [
      "a missing Crust credential",
      { crustCredentialVerified: false },
      "crust_credential_unavailable",
    ],
    [
      "a prior execution's evidence file",
      { priorExecution: true },
      "cohort_already_attempted",
    ],
    [
      "an incomplete preflight context",
      { context: undefined },
      "preflight_incomplete",
    ],
  ] as const) {
    it(`refuses to dispatch on ${name}`, async () => {
      const state = ready(overrides);
      const deps = dependencies(state);
      const report = await runSourcingCanary(
        "execute",
        commit,
        authorization,
        deps.value,
      );
      assert.equal(report.status, "blocked");
      assert(report.blockers.includes(blocker));
      assert.equal(deps.calls(), 0, "a blocker must refuse before dispatch");
    });
  }

  it("stops on the first failing case and spends nothing further", async () => {
    const outcomes = sourcingCanaryCases.map((item, index) =>
      index === 2
        ? Object.freeze({ ...successFor(item.id), schemaAccepted: false })
        : successFor(item.id),
    );
    const deps = dependencies(ready(), outcomes);
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
    );
    assert.equal(report.status, "failed");
    assert.equal(report.cases.length, 3);
    assert.equal(deps.calls(), 3);
    assert.deepEqual(deps.caseIds, [
      "simple_turn",
      "vague_resolve",
      "vague_explore_values",
    ]);
  });

  it("records a case whose expected tool never ran and still runs the rest", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "vague_resolve"
        ? Object.freeze({
            ...successFor(item.id),
            toolCounts: Object.freeze({}),
          })
        : successFor(item.id),
    );
    const deps = dependencies(ready(), outcomes);
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
    );
    assert.equal(report.status, "failed");
    assert.equal(report.cases.length, sourcingCanaryCases.length);
    assert.equal(deps.calls(), sourcingCanaryCases.length);
    const missed = report.cases.filter((item) => !item.semanticAccepted);
    assert.deepEqual(
      missed.map((item) => item.caseId),
      ["vague_resolve"],
    );
  });

  it("fails simple_turn if a tool ran when none was expected", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "simple_turn"
        ? Object.freeze({
            ...successFor(item.id),
            toolCounts: Object.freeze({ resolve: 1 }),
          })
        : successFor(item.id),
    );
    const deps = dependencies(ready(), outcomes);
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
    );
    assert.equal(report.status, "failed");
    assert.equal(report.cases[0]?.caseId, "simple_turn");
    assert.equal(report.cases[0]?.semanticAccepted, false);
    assert.equal(report.cases.length, sourcingCanaryCases.length);
  });

  it("fails a case whose usage exceeds its pinned bounds", async () => {
    const outcomes = sourcingCanaryCases.map((item, index) =>
      index === 0
        ? Object.freeze({
            ...successFor(item.id),
            usage: Object.freeze({ ...success.usage, outputTokens: 999_999 }),
          })
        : successFor(item.id),
    );
    const deps = dependencies(ready(), outcomes);
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
    );
    assert.equal(report.status, "failed");
    assert.equal(report.cases[0]?.semanticAccepted, false);
  });

  it("fails a case whose Crust spend exceeds its pinned limit", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "run_100_with_judgement"
        ? Object.freeze({ ...successFor(item.id), crustCreditsUsed: 999 })
        : successFor(item.id),
    );
    const deps = dependencies(ready(), outcomes);
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
    );
    assert.equal(report.status, "failed");
    assert.equal(report.cases.at(-1)?.caseId, "run_100_with_judgement");
  });

  it("passes the whole cohort and records every case", async () => {
    const deps = dependencies(ready());
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
    );
    assert.equal(report.status, "passed");
    assert.equal(report.cases.length, sourcingCanaryCases.length);
    assert.equal(deps.calls(), sourcingCanaryCases.length);
    // Recorded once per case, plus the initial "running" write and the
    // final "passed" write.
    assert.equal(deps.records.length, sourcingCanaryCases.length + 2);
  });
});

describe("sourcing canary credit ledger", () => {
  it("admits a call within the remaining budget and debits it", () => {
    const ledger = createSourcingCanaryCreditLedger(1);
    assert.equal(ledger.reserveSearchCall(0.4), true);
    assert.equal(ledger.remainingCredits(), 0.6);
  });

  it("refuses a call the remaining budget cannot cover, before dispatch", () => {
    const ledger = createSourcingCanaryCreditLedger(0.5);
    assert.equal(ledger.reserveSearchCall(0.6), false);
    // Refusal never debits: the full budget is still there for a smaller call.
    assert.equal(ledger.remainingCredits(), 0.5);
    assert.equal(ledger.reserveSearchCall(0.5), true);
    assert.equal(ledger.remainingCredits(), 0);
  });

  it("never lets the cohort's own worst case exceed the pinned cap", () => {
    const ledger = createSourcingCanaryCreditLedger(
      sourcingCanaryCrustCreditsCap,
    );
    for (const item of sourcingCanaryCases) {
      assert.equal(
        ledger.reserveSearchCall(item.crustCreditLimit),
        true,
        `case ${item.id} must fit inside the pinned cap`,
      );
    }
    assert(ledger.remainingCredits() >= 0);
  });
});
