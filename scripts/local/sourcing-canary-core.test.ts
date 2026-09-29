import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  acceptanceMet,
  createSourcingCanaryCreditLedger,
  emptySourcingCanaryObservations,
  runSourcingCanary,
  sourcingCanaryCases,
  sourcingCanaryCrustCreditsCap,
  sourcingCanaryReservation,
  unmetDependencies,
  validateSourcingCanaryCohort,
  type SourcingCanaryCaseId,
  type SourcingCanaryCasePlan,
  type SourcingCanaryDependencies,
  type SourcingCanaryInvocation,
  type SourcingCanaryPreflight,
  type SourcingCanaryReportCase,
} from "./sourcing-canary-core.js";
import { passingInvocationFor } from "./sourcing-canary-test-support.js";

const commit = "b".repeat(40);
const authorization = Object.freeze({
  operator: "workspace-owner",
  project: "workflows-openai-project",
});

const success = passingInvocationFor("simple_turn");

/** A success outcome shaped to satisfy the exact case's own tool
 * expectation and acceptance criteria. */
function successFor(caseId: SourcingCanaryCaseId): SourcingCanaryInvocation {
  return passingInvocationFor(caseId);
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
    pinnedModels: Object.freeze(["gpt-6-sol"]),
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
  it("reserves the whole cohort under both caps", () => {
    assert.equal(sourcingCanaryCases.length, 15);
    assert.equal(sourcingCanaryReservation.crustCreditsCap, 150);
    assert.equal(sourcingCanaryReservation.openAiUsdCap, 15);
    assert(
      sourcingCanaryReservation.crustCreditsWorstCase <
        sourcingCanaryReservation.crustCreditsCap,
    );
    assert(
      sourcingCanaryReservation.openAiUsdWorstCase <
        sourcingCanaryReservation.openAiUsdCap,
    );
  });

  it("prices the reservation at the dated gpt-6-sol rates, never the old luna ones", () => {
    // Twelve turns' worth of requests at 20k input and 6k output tokens each
    // plus four judgement batches of retries: the reservation is far above
    // what the same tokens cost at luna's or the earlier $0.25/$1.50 sol
    // figure, and far below astra's, so a pricing regression on either side
    // moves it out of this band.
    assert(sourcingCanaryReservation.openAiUsdWorstCase > 8);
    assert(sourcingCanaryReservation.openAiUsdWorstCase < 15);
    for (const item of sourcingCanaryCases) {
      assert.equal(item.model, "gpt-6-sol");
    }
  });

  it("covers exactly the reviewed fifteen case ids in order", () => {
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
        "sf_engineers_questions_turn",
        "sf_engineers_answered_turn",
        "sf_engineers_scan",
        "sf_engineers_rescore",
        "nyc_sdr_turn",
        "nyc_sdr_scan",
        "nyc_sdr_judgement",
      ],
    );
  });

  it("is a well-formed cohort: unique ids, every dependency earlier", () => {
    assert.deepEqual(validateSourcingCanaryCohort(sourcingCanaryCases), []);
  });

  it("names the dependency chain of each reference request", () => {
    const dependsOn = Object.fromEntries(
      sourcingCanaryCases.map((item) => [item.id, item.dependsOn ?? []]),
    );
    assert.deepEqual(dependsOn["sf_engineers_answered_turn"], [
      "sf_engineers_questions_turn",
    ]);
    assert.deepEqual(dependsOn["sf_engineers_scan"], [
      "sf_engineers_answered_turn",
    ]);
    assert.deepEqual(dependsOn["sf_engineers_rescore"], ["sf_engineers_scan"]);
    assert.deepEqual(dependsOn["nyc_sdr_scan"], ["nyc_sdr_turn"]);
    assert.deepEqual(dependsOn["nyc_sdr_judgement"], ["nyc_sdr_scan"]);
    assert.deepEqual(dependsOn["simple_turn"], []);
  });

  it("rejects a cohort that lists a dependent before its dependency", () => {
    const [first, ...rest] = sourcingCanaryCases;
    assert(first !== undefined);
    const reordered: readonly SourcingCanaryCasePlan[] = [
      ...rest.filter((item) => item.id === "sf_engineers_answered_turn"),
      first,
    ];
    assert.deepEqual(validateSourcingCanaryCohort(reordered), [
      "dependency_not_earlier:sf_engineers_answered_turn<-sf_engineers_questions_turn",
    ]);
    assert.deepEqual(validateSourcingCanaryCohort([first, first]), [
      "duplicate_case:simple_turn",
    ]);
  });

  it("requires twenty matches of the NYC scan and a stop within the 30-credit cap", () => {
    const plan = sourcingCanaryCases.find((item) => item.id === "nyc_sdr_scan");
    assert.equal(plan?.acceptance?.minMatchCount, 20);
    assert.equal(plan?.acceptance?.scanStopped, true);
    // The bound is the run's own cap plus one page in flight.
    assert.equal(plan?.crustCreditLimit, 33);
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
      "a pinned prompt on a model the reservation was not priced for",
      { pinnedModels: ["gpt-6-astra"] },
      "prompt_model_mismatch",
    ],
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

  it("requires the failed predecessor's evidence before a continuation", async () => {
    for (const overrides of [{ predecessorVerified: false }, {}]) {
      const deps = dependencies(ready(overrides));
      const report = await runSourcingCanary(
        "execute",
        commit,
        authorization,
        deps.value,
        sourcingCanaryCases,
        "continuation",
      );
      assert.equal(report.status, "blocked");
      assert.deepEqual(report.blockers, ["predecessor_evidence_mismatch"]);
      assert.equal(deps.calls(), 0, "a blocker must refuse before dispatch");
      assert.deepEqual(deps.records, []);
    }
  });

  it("blocks a continuation whose own evidence file already exists", async () => {
    const deps = dependencies(
      ready({ predecessorVerified: true, priorExecution: true }),
    );
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
      sourcingCanaryCases,
      "continuation",
    );
    assert.equal(report.status, "blocked");
    assert.deepEqual(report.blockers, ["cohort_already_attempted"]);
    assert.equal(deps.calls(), 0);
  });

  it("re-runs the whole fifteen-case cohort under the same reservation on a continuation", async () => {
    const deps = dependencies(ready({ predecessorVerified: true }));
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
      sourcingCanaryCases,
      "continuation",
    );
    assert.equal(report.status, "passed");
    assert.deepEqual(
      deps.caseIds,
      sourcingCanaryCases.map(({ id }) => id),
    );
    assert.equal(deps.caseIds.length, 15);
    assert.deepEqual(report.reservation, sourcingCanaryReservation);
  });

  it("does not require a predecessor for the initial phase", async () => {
    const deps = dependencies(ready({ predecessorVerified: false }));
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
    );
    assert.equal(report.status, "passed");
  });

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

  it("does not dispatch a dependent whose dependency produced no state", async () => {
    // The dependency reports a schema failure yet is not the failing case
    // that stops the run: a synthetic cohort makes that reachable, which the
    // real cohort cannot because a failure already stops it.
    const dependency = sourcingCanaryCases.find(
      (item) => item.id === "sf_engineers_questions_turn",
    )!;
    const dependent = sourcingCanaryCases.find(
      (item) => item.id === "sf_engineers_answered_turn",
    )!;
    const recorded: readonly SourcingCanaryReportCase[] = [
      Object.freeze({
        ...successFor(dependency.id),
        caseId: dependency.id,
        elapsedMs: 1,
        estimatedCostUsd: null,
        schemaAccepted: false,
      }),
    ];
    assert.deepEqual(unmetDependencies(dependent, recorded), [dependency.id]);
    assert.deepEqual(unmetDependencies(dependent, []), [dependency.id]);
    assert.deepEqual(
      unmetDependencies(dependent, [
        Object.freeze({
          ...successFor(dependency.id),
          caseId: dependency.id,
          elapsedMs: 1,
          estimatedCostUsd: null,
        }),
      ]),
      [],
    );
  });

  it("stops at the first failing dependency and never dispatches its dependents", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "sf_engineers_questions_turn"
        ? Object.freeze({ ...successFor(item.id), errorCategory: "timeout" })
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
    assert.equal(report.cases.at(-1)?.caseId, "sf_engineers_questions_turn");
    for (const dependent of [
      "sf_engineers_answered_turn",
      "sf_engineers_scan",
      "sf_engineers_rescore",
    ] as const) {
      assert(!deps.caseIds.includes(dependent));
    }
    assert(!deps.caseIds.includes("nyc_sdr_turn"));
  });

  it("records a missed acceptance number and still runs the rest of the cohort", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "nyc_sdr_scan"
        ? Object.freeze({ ...successFor(item.id), matchCount: 19 })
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
    assert.deepEqual(
      report.cases
        .filter((item) => !item.semanticAccepted)
        .map((item) => item.caseId),
      ["nyc_sdr_scan"],
    );
  });

  it("prices a case with the model its prompt row dispatched, not the plan's", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "simple_turn"
        ? Object.freeze({
            ...successFor(item.id),
            model: "gpt-6-luna",
            usage: Object.freeze({
              inputTokens: 1_000_000,
              outputTokens: 1_000_000,
              status: "reported" as const,
              toolCalls: 0,
            }),
          })
        : successFor(item.id),
    );
    // Lift the input bound so the priced usage stays in bounds.
    const cases = sourcingCanaryCases.map((item) =>
      item.id === "simple_turn"
        ? { ...item, inputTokenLimit: 2_000_000, outputTokenLimit: 2_000_000 }
        : item,
    );
    const value = dependencies(ready(), outcomes).value;
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      value,
      cases,
    );
    // luna: $0.10 in + $0.50 out per million tokens each.
    assert.equal(report.cases[0]?.estimatedCostUsd, 0.6);
  });

  it("leaves the cost unknown for a model with no dated price", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "simple_turn"
        ? Object.freeze({ ...successFor(item.id), model: "gpt-7-unpriced" })
        : successFor(item.id),
    );
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      dependencies(ready(), outcomes).value,
    );
    assert.equal(report.cases[0]?.estimatedCostUsd, null);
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

  it("returns the unused part of a reservation once the provider reports a cost", () => {
    const ledger = createSourcingCanaryCreditLedger(3);
    assert.equal(ledger.reserveSearchCall(3), true);
    assert.equal(ledger.remainingCredits(), 0);
    ledger.settleSearchCall(3, 1);
    assert.equal(ledger.remainingCredits(), 2);
    // A page after it now fits, where the flat worst case would have refused.
    assert.equal(ledger.reserveSearchCall(2), true);
  });

  it("keeps the whole reservation charged for an unreported or larger cost", () => {
    const ledger = createSourcingCanaryCreditLedger(3);
    ledger.reserveSearchCall(3);
    ledger.settleSearchCall(3, null);
    ledger.settleSearchCall(3, 4);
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

describe("sourcing canary acceptance", () => {
  const base = successFor("simple_turn");

  it("requires a bundle of one to three questions and no saved spec", () => {
    const plan = sourcingCanaryCases.find(
      (item) => item.id === "sf_engineers_questions_turn",
    );
    for (const [questionCount, specKind, accepted] of [
      [1, "none", true],
      [3, "none", true],
      [0, "none", false],
      [4, "none", false],
      [2, "checklist", false],
      [null, "none", false],
    ] as const) {
      assert.equal(
        acceptanceMet(plan?.acceptance, {
          ...base,
          observations: {
            ...emptySourcingCanaryObservations(),
            questionCount,
            specKind,
          },
        }),
        accepted,
        `${questionCount}/${specKind}`,
      );
    }
  });

  it("requires a checklist spec with a definition requirement for the NYC turn", () => {
    const plan = sourcingCanaryCases.find((item) => item.id === "nyc_sdr_turn");
    const observed = (
      specKind: "checklist" | "legacy" | "none",
      definitionRequirement: boolean,
    ) => ({
      ...base,
      observations: {
        ...emptySourcingCanaryObservations(),
        definitionRequirement,
        specKind,
      },
    });
    assert.equal(
      acceptanceMet(plan?.acceptance, observed("checklist", true)),
      true,
    );
    assert.equal(
      acceptanceMet(plan?.acceptance, observed("checklist", false)),
      false,
    );
    assert.equal(
      acceptanceMet(plan?.acceptance, observed("legacy", true)),
      false,
    );
  });

  it("requires a scan to end on a named stop reason and reach its match minimum", () => {
    const plan = sourcingCanaryCases.find((item) => item.id === "nyc_sdr_scan");
    const scan = (stopReason: string | null, matchCount: number | null) => ({
      ...base,
      matchCount,
      observations: { ...emptySourcingCanaryObservations(), stopReason },
    });
    assert.equal(
      acceptanceMet(plan?.acceptance, scan("target_reached", 25)),
      true,
    );
    assert.equal(acceptanceMet(plan?.acceptance, scan("credit_cap", 20)), true);
    assert.equal(
      acceptanceMet(plan?.acceptance, scan("credit_cap", 19)),
      false,
    );
    assert.equal(acceptanceMet(plan?.acceptance, scan("failed", 25)), false);
    assert.equal(acceptanceMet(plan?.acceptance, scan(null, 25)), false);
    assert.equal(
      acceptanceMet(plan?.acceptance, scan("target_reached", null)),
      false,
    );
  });

  it("requires a rescore to make no provider call and spend no credit", () => {
    const plan = sourcingCanaryCases.find(
      (item) => item.id === "sf_engineers_rescore",
    );
    const rescore = (
      providerCalls: number | null,
      crustCreditsUsed: number,
    ) => ({
      ...base,
      crustCreditsUsed,
      observations: { ...emptySourcingCanaryObservations(), providerCalls },
    });
    assert.equal(acceptanceMet(plan?.acceptance, rescore(0, 0)), true);
    assert.equal(acceptanceMet(plan?.acceptance, rescore(1, 0)), false);
    assert.equal(acceptanceMet(plan?.acceptance, rescore(0, 0.03)), false);
    assert.equal(acceptanceMet(plan?.acceptance, rescore(null, 0)), false);
  });

  it("accepts a case with no acceptance criteria", () => {
    assert.equal(acceptanceMet(undefined, base), true);
  });
});
