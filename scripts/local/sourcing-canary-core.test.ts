import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  acceptanceMet,
  createSourcingCanaryCreditLedger,
  emptySourcingCanaryObservations,
  resolveSourcingCanaryRehearsalCases,
  runSourcingCanary,
  sanitizeSourcingCanaryFailureDetail,
  sourcingCanaryCaseIds,
  sourcingCanaryCases,
  sourcingCanaryCrustCreditsCap,
  sourcingCanaryReservation,
  sourcingCanaryReservationFor,
  unmetDependencies,
  validateSourcingCanaryCohort,
  type SourcingCanaryCaseId,
  type SourcingCanaryCasePlan,
  type SourcingCanaryDependencies,
  type SourcingCanaryInvocation,
  type SourcingCanaryPreflight,
  type SourcingCanaryReportCase,
} from "./sourcing-canary-core.js";
import {
  invalidOutputInvocationFor,
  passingInvocationFor,
} from "./sourcing-canary-test-support.js";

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
  byCase: Partial<Record<SourcingCanaryCaseId, SourcingCanaryInvocation>> = {},
) {
  let calls = 0;
  const caseIds: SourcingCanaryCaseId[] = [];
  const records: string[] = [];
  const value: SourcingCanaryDependencies = {
    createInvoker: async () => async (caseId) => {
      caseIds.push(caseId);
      const index = calls++;
      return byCase[caseId] ?? outcomes[index] ?? successFor(caseId);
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
    assert.equal(sourcingCanaryCases.length, 16);
    assert.equal(sourcingCanaryReservation.crustCreditsCap, 185);
    assert.equal(sourcingCanaryReservation.openAiUsdCap, 15);
    // Three 30-credit scan runs (each with one page in flight), the two
    // full-tool turn chains, the seven F4-F13 turns and the legacy run.
    assert.equal(sourcingCanaryReservation.crustCreditsWorstCase, 180.15);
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

  it("covers exactly the reviewed sixteen case ids in order", () => {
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
        "nyc_sdr_find_more",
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
    assert.deepEqual(dependsOn["nyc_sdr_find_more"], ["nyc_sdr_scan"]);
    assert.deepEqual(dependsOn["nyc_sdr_judgement"], ["nyc_sdr_find_more"]);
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

  it("holds the NYC scan to a named stop within the 30-credit cap and asks twenty Matches of its continuation", () => {
    const scan = sourcingCanaryCases.find((item) => item.id === "nyc_sdr_scan");
    // One 30-credit run cannot reach twenty Matches at the observed density,
    // so the scan alone is not held to a count.
    assert.equal(scan?.acceptance?.minMatchCount, undefined);
    assert.equal(scan?.acceptance?.scanStopped, true);
    assert.equal(scan?.acceptance?.maxCrustCredits, 30);
    // The bound is the run's own cap plus one page in flight.
    assert.equal(scan?.crustCreditLimit, 33);
    const findMore = sourcingCanaryCases.find(
      (item) => item.id === "nyc_sdr_find_more",
    );
    assert.equal(findMore?.acceptance?.minMatchCount, 20);
    assert.equal(findMore?.acceptance?.scanStopped, true);
    assert.equal(findMore?.acceptance?.maxCrustCredits, 30);
    assert.equal(findMore?.crustCreditLimit, 33);
    assert.equal(findMore?.capability, "sourcing_find_more");
    assert.equal(findMore?.inputTokenLimit, 0);
    assert.equal(findMore?.outputTokenLimit, 0);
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

  it("re-runs the whole sixteen-case cohort under the same reservation on a continuation", async () => {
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
    assert.equal(deps.caseIds.length, 16);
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

  it("records a case whose expected tool never ran as a finding and still passes the run", async () => {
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
    assert.equal(report.status, "passed");
    assert.equal(report.cases.length, sourcingCanaryCases.length);
    assert.equal(deps.calls(), sourcingCanaryCases.length);
    assert.deepEqual(
      report.cases
        .filter((item) => item.toolExpectationMet === false)
        .map((item) => item.caseId),
      ["vague_resolve"],
    );
    const missed = report.cases.find((item) => item.caseId === "vague_resolve");
    assert.equal(missed?.semanticAccepted, true);
    assert.equal(missed?.withinBounds, true);
  });

  it("accepts simple_turn when only the free lookup tools ran", async () => {
    for (const toolCounts of [
      {},
      { resolve: 1 },
      { explore_values: 4 },
      { explore_values: 4, resolve: 1 },
    ]) {
      const deps = dependencies(
        ready(),
        sourcingCanaryCases.map((item) =>
          item.id === "simple_turn"
            ? Object.freeze({
                ...successFor(item.id),
                toolCounts: Object.freeze(toolCounts),
              })
            : successFor(item.id),
        ),
      );
      const report = await runSourcingCanary(
        "execute",
        commit,
        authorization,
        deps.value,
      );
      assert.equal(report.status, "passed", JSON.stringify(toolCounts));
      assert.equal(report.cases[0]?.semanticAccepted, true);
    }
  });

  it("records a paid tool on simple_turn as a finding without failing it", async () => {
    for (const toolCounts of [
      { preview_people: 1 },
      { find_companies: 1 },
      { estimate_checklist: 1 },
      { web_search: 1 },
      { explore_values: 2, preview_people: 1 },
    ]) {
      const outcomes = sourcingCanaryCases.map((item) =>
        item.id === "simple_turn"
          ? Object.freeze({
              ...successFor(item.id),
              toolCounts: Object.freeze(toolCounts),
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
      assert.equal(report.status, "passed", JSON.stringify(toolCounts));
      assert.equal(report.cases[0]?.caseId, "simple_turn");
      assert.equal(report.cases[0]?.toolExpectationMet, false);
      assert.equal(report.cases[0]?.semanticAccepted, true);
      assert.equal(report.cases.length, sourcingCanaryCases.length);
    }
  });

  it("records a tool on a case that expects none as a finding, whatever the capability", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "run_100_with_judgement"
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
    assert.equal(report.status, "passed");
    assert.deepEqual(
      report.cases
        .filter((item) => item.toolExpectationMet === false)
        .map((item) => item.caseId),
      ["run_100_with_judgement"],
    );
  });

  it("leaves the bounds of the free-lookup turn cases at the adapter's request maxima, repair round included", () => {
    for (const id of [
      "simple_turn",
      "sf_engineers_questions_turn",
      "nyc_sdr_turn",
    ] as const) {
      const plan = sourcingCanaryCases.find((item) => item.id === id);
      assert.equal(plan?.expectedTool, "free_lookup_only", id);
    }
    const simple = sourcingCanaryCases.find(
      (item) => item.id === "simple_turn",
    );
    // Four tool rounds, a forced final round and one repair round.
    assert.equal(simple?.inputTokenLimit, 6 * 20_000);
    assert.equal(simple?.outputTokenLimit, 6 * 6_000);
    assert.equal(simple?.toolCallLimit, 8);
    assert.equal(simple?.webSearchLimit, 2);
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
        skipReason: null,
        skipped: false,
        toolExpectationMet: true,
        withinBounds: true,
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
          skipReason: null,
          skipped: false,
          toolExpectationMet: true,
          withinBounds: true,
        }),
      ]),
      [],
    );
    // A skipped dependency produced no state either, so its dependents skip.
    assert.deepEqual(
      unmetDependencies(dependent, [
        Object.freeze({
          ...successFor(dependency.id),
          caseId: dependency.id,
          elapsedMs: 0,
          estimatedCostUsd: 0,
          skipReason: "dependency_failed" as const,
          skipped: true,
          toolExpectationMet: null,
          withinBounds: null,
        }),
      ]),
      [dependency.id],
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
      item.id === "nyc_sdr_find_more"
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
      ["nyc_sdr_find_more"],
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

  it("requires a checklist spec with a definition requirement and a pool location for the NYC turn", () => {
    const plan = sourcingCanaryCases.find((item) => item.id === "nyc_sdr_turn");
    const observed = (
      specKind: "checklist" | "legacy" | "none",
      definitionRequirement: boolean,
      poolLocationFilter: boolean | null = true,
    ) => ({
      ...base,
      observations: {
        ...emptySourcingCanaryObservations(),
        definitionRequirement,
        poolLocationFilter,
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
    // A location the agent judged from profiles instead of filtering the pool
    // is the failure the NYC reference exists to catch.
    assert.equal(
      acceptanceMet(plan?.acceptance, observed("checklist", true, false)),
      false,
    );
    assert.equal(
      acceptanceMet(plan?.acceptance, observed("checklist", true, null)),
      false,
    );
  });

  it("requires a NYC scan to end on a named stop reason within its cap, whatever it found", () => {
    const plan = sourcingCanaryCases.find((item) => item.id === "nyc_sdr_scan");
    const scan = (
      stopReason: string | null,
      matchCount: number | null,
      crustCreditsUsed = 10,
    ) => ({
      ...base,
      crustCreditsUsed,
      matchCount,
      observations: { ...emptySourcingCanaryObservations(), stopReason },
    });
    // The reference scan's own result: nine Matches, stopped on the credit cap.
    assert.equal(acceptanceMet(plan?.acceptance, scan("credit_cap", 9)), true);
    assert.equal(acceptanceMet(plan?.acceptance, scan("credit_cap", 0)), true);
    assert.equal(
      acceptanceMet(plan?.acceptance, scan("pool_exhausted", null)),
      true,
    );
    assert.equal(acceptanceMet(plan?.acceptance, scan("failed", 25)), false);
    assert.equal(acceptanceMet(plan?.acceptance, scan(null, 25)), false);
    assert.equal(
      acceptanceMet(plan?.acceptance, scan("credit_cap", 9, 30.03)),
      false,
    );
  });

  it("requires the NYC continuation's whole lineage to reach twenty Matches and end on a named stop reason", () => {
    const plan = sourcingCanaryCases.find(
      (item) => item.id === "nyc_sdr_find_more",
    );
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

describe("sourcing canary invalid-output findings", () => {
  const run = (
    byCase: Partial<Record<SourcingCanaryCaseId, SourcingCanaryInvocation>>,
    state: SourcingCanaryPreflight = ready(),
  ) => {
    const deps = dependencies(state, [], byCase);
    return {
      deps,
      report: runSourcingCanary("execute", commit, authorization, deps.value),
    };
  };

  it("records an invalid-output turn with its detail and continues the whole cohort", async () => {
    const { deps, report: pending } = run({
      vague_resolve: invalidOutputInvocationFor("vague_resolve"),
    });
    const report = await pending;
    assert.equal(report.status, "failed");
    assert.equal(report.cases.length, sourcingCanaryCases.length);
    assert.deepEqual(
      deps.caseIds,
      sourcingCanaryCases.map(({ id }) => id),
    );
    const finding = report.cases.find(
      (item) => item.caseId === "vague_resolve",
    );
    assert.equal(finding?.errorCategory, "invalid_output");
    assert.equal(finding?.errorCode, "sourcing_chat_output_invalid");
    assert.equal(finding?.failureReason, "spec_schema_invalid");
    assert.deepEqual(finding?.failureIssues, [
      { code: "invalid_type", path: "filters.0.values" },
    ]);
    assert.equal(finding?.semanticAccepted, false);
    assert.equal(finding?.skipped, false);
    assert.deepEqual(
      report.cases.filter((item) => item.skipped),
      [],
    );
    assert.notEqual(report.completedAt, null);
  });

  it("skips exactly the dependents of an invalid-output turn, without dispatching them", async () => {
    const { deps, report: pending } = run({
      sf_engineers_questions_turn: invalidOutputInvocationFor(
        "sf_engineers_questions_turn",
      ),
    });
    const report = await pending;
    assert.equal(report.status, "failed");
    assert.equal(report.cases.length, sourcingCanaryCases.length);
    const skipped = report.cases.filter((item) => item.skipped);
    assert.deepEqual(
      skipped.map((item) => item.caseId),
      [
        "sf_engineers_answered_turn",
        "sf_engineers_scan",
        "sf_engineers_rescore",
      ],
    );
    for (const item of skipped) {
      assert.equal(item.skipReason, "dependency_failed");
      assert.equal(item.semanticAccepted, false);
      assert.equal(item.schemaAccepted, false);
      assert.equal(item.errorCategory, null);
      assert.equal(item.errorCode, null);
      assert.deepEqual(item.usage, {
        inputTokens: 0,
        outputTokens: 0,
        status: "reported",
        toolCalls: 0,
      });
      assert.deepEqual(item.toolCounts, {});
      assert.equal(item.crustCreditsUsed, 0);
      assert.equal(item.estimatedCostUsd, 0);
      assert.equal(item.model, null);
      assert.equal(item.elapsedMs, 0);
    }
    // The independent NYC chain still ran to the end.
    for (const id of skipped.map((item) => item.caseId)) {
      assert(!deps.caseIds.includes(id), `${id} must not be dispatched`);
    }
    assert.deepEqual(deps.caseIds.slice(-4), [
      "nyc_sdr_turn",
      "nyc_sdr_scan",
      "nyc_sdr_find_more",
      "nyc_sdr_judgement",
    ]);
    assert.equal(deps.calls(), sourcingCanaryCases.length - 3);
  });

  it("skips a dependent of a skipped case too", async () => {
    const { deps, report: pending } = run({
      nyc_sdr_turn: invalidOutputInvocationFor("nyc_sdr_turn"),
    });
    const report = await pending;
    assert.deepEqual(
      report.cases.filter((item) => item.skipped).map((item) => item.caseId),
      ["nyc_sdr_scan", "nyc_sdr_find_more", "nyc_sdr_judgement"],
    );
    assert(!deps.caseIds.includes("nyc_sdr_scan"));
    assert(!deps.caseIds.includes("nyc_sdr_find_more"));
    assert(!deps.caseIds.includes("nyc_sdr_judgement"));
  });

  it("records a skipped case after each one, so the evidence is never behind", async () => {
    const { deps, report: pending } = run({
      sf_engineers_questions_turn: invalidOutputInvocationFor(
        "sf_engineers_questions_turn",
      ),
    });
    await pending;
    // The initial running write, one per case (executed or skipped), the final.
    assert.equal(deps.records.length, sourcingCanaryCases.length + 2);
  });

  it("records a skip when the invoker finds a dependency's state absent", async () => {
    const missing = Object.freeze({
      ...successFor("sf_engineers_answered_turn"),
      errorCategory: "dependency_missing",
      schemaAccepted: false,
      semanticAccepted: false,
    });
    const { deps, report: pending } = run({
      sf_engineers_answered_turn: missing,
    });
    const report = await pending;
    assert.equal(report.status, "failed");
    assert.deepEqual(
      report.cases.filter((item) => item.skipped).map((item) => item.caseId),
      [
        "sf_engineers_answered_turn",
        "sf_engineers_scan",
        "sf_engineers_rescore",
      ],
    );
    assert(deps.caseIds.includes("nyc_sdr_judgement"));
  });

  it("is never passed while a case is skipped, whatever the other cases did", async () => {
    const { report: pending } = run({
      nyc_sdr_turn: invalidOutputInvocationFor("nyc_sdr_turn"),
    });
    const report = await pending;
    assert.equal(report.status, "failed");
    assert(report.cases.some((item) => item.skipped));
    assert.equal(
      report.cases.filter((item) => !item.skipped && !item.semanticAccepted)
        .length,
      1,
    );
  });

  it("still stops on an invalid-output turn that also broke its bounds", async () => {
    const overBudget = Object.freeze({
      ...invalidOutputInvocationFor("vague_resolve"),
      crustCreditsUsed: 999,
    });
    const { deps, report: pending } = run({ vague_resolve: overBudget });
    const report = await pending;
    assert.equal(report.status, "failed");
    assert.equal(report.cases.at(-1)?.caseId, "vague_resolve");
    assert.deepEqual(deps.caseIds, ["simple_turn", "vague_resolve"]);
  });

  it("still stops on a provider, credential, rate or timeout failure of a turn", async () => {
    for (const [errorCategory, errorCode] of [
      ["timeout", "provider_timeout"],
      ["rate_limit", "provider_rate_limited"],
      ["credits", "provider_out_of_credit"],
      ["configuration", "configuration_unavailable"],
      ["provider_failure", "provider_unknown_failure"],
    ] as const) {
      const { deps, report: pending } = run({
        vague_resolve: Object.freeze({
          ...invalidOutputInvocationFor("vague_resolve"),
          errorCategory,
          errorCode,
          failureIssues: Object.freeze([]),
          failureReason: null,
        }),
      });
      const report = await pending;
      assert.equal(report.status, "failed", errorCode);
      assert.deepEqual(
        deps.caseIds,
        ["simple_turn", "vague_resolve"],
        errorCode,
      );
    }
  });

  it("does not treat a non-turn case's failure as a finding, even under the same code", async () => {
    for (const id of [
      "run_100_with_judgement",
      "sf_engineers_scan",
      "sf_engineers_rescore",
      "nyc_sdr_scan",
      "nyc_sdr_find_more",
      "nyc_sdr_judgement",
    ] as const) {
      const { deps, report: pending } = run({
        [id]: Object.freeze({
          ...invalidOutputInvocationFor(id),
          errorCode: "sourcing_chat_output_invalid",
        }),
      });
      const report = await pending;
      assert.equal(report.status, "failed", id);
      assert.equal(report.cases.at(-1)?.caseId, id, id);
      assert(
        !deps.caseIds.includes("nyc_sdr_judgement") ||
          id === "nyc_sdr_judgement",
      );
    }
  });

  it("still stops on a thrown invoker and on a schema-rejected case", async () => {
    const thrown = dependencies(ready());
    const invoker = thrown.value.createInvoker;
    const throwing: SourcingCanaryDependencies = {
      ...thrown.value,
      createInvoker: async (context) => {
        const inner = await invoker(context);
        return async (caseId) => {
          if (caseId === "vague_resolve") throw new Error("boom");
          return inner(caseId);
        };
      },
    };
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      throwing,
    );
    assert.equal(report.status, "failed");
    assert.equal(report.cases.at(-1)?.caseId, "vague_resolve");
    assert.equal(report.cases.at(-1)?.errorCategory, "provider_failure");
    assert.equal(report.cases.at(-1)?.errorCode, null);
    assert.equal(report.cases.length, 2);
  });
});

describe("sourcing canary attempt phase", () => {
  const attemptRun = (state: SourcingCanaryPreflight) => {
    const deps = dependencies(state);
    return {
      deps,
      report: runSourcingCanary(
        "execute",
        commit,
        authorization,
        deps.value,
        sourcingCanaryCases,
        "attempt",
      ),
    };
  };

  it("requires the verified failed predecessor before an attempt", async () => {
    for (const overrides of [{ predecessorVerified: false }, {}]) {
      const { deps, report: pending } = attemptRun(ready(overrides));
      const report = await pending;
      assert.equal(report.status, "blocked");
      assert.deepEqual(report.blockers, ["predecessor_evidence_mismatch"]);
      assert.equal(deps.calls(), 0);
      assert.deepEqual(deps.records, []);
    }
  });

  it("blocks an attempt whose own evidence file already exists", async () => {
    const { deps, report: pending } = attemptRun(
      ready({ predecessorVerified: true, priorExecution: true }),
    );
    const report = await pending;
    assert.equal(report.status, "blocked");
    assert.deepEqual(report.blockers, ["cohort_already_attempted"]);
    assert.equal(deps.calls(), 0);
  });

  it("keeps every other preflight blocker for an attempt", async () => {
    const { deps, report: pending } = attemptRun(
      ready({
        backlogCount: 1,
        predecessorVerified: true,
        promptsVerified: false,
      }),
    );
    const report = await pending;
    assert.equal(report.status, "blocked");
    assert.deepEqual(report.blockers, [
      "sourcing_backlog_present",
      "prompt_mismatch",
    ]);
    assert.equal(deps.calls(), 0);
  });

  it("re-runs the whole cohort under the same reservation on an attempt", async () => {
    const { deps, report: pending } = attemptRun(
      ready({ predecessorVerified: true }),
    );
    const report = await pending;
    assert.equal(report.status, "passed");
    assert.deepEqual(
      deps.caseIds,
      sourcingCanaryCases.map(({ id }) => id),
    );
    assert.deepEqual(report.reservation, sourcingCanaryReservation);
  });
});

describe("sourcing canary failure detail", () => {
  it("passes the closed vocabulary through untouched", () => {
    const detail = sanitizeSourcingCanaryFailureDetail({
      errorCode: "sourcing_chat_output_invalid",
      failureIssues: [
        { code: "invalid_type", path: "requirements.0.rule.kind" },
        { code: "empty_filters", path: "" },
        { code: "invalid_spec", path: "(root)" },
        { code: "too_small", path: "filters[2].values" },
      ],
      failureReason: "spec_company_ungrounded",
      ungroundedCompanyIdCount: 2,
    });
    assert.deepEqual(detail, {
      errorCode: "sourcing_chat_output_invalid",
      failureIssues: [
        { code: "invalid_type", path: "requirements.0.rule.kind" },
        { code: "empty_filters", path: "(root)" },
        { code: "invalid_spec", path: "(root)" },
        { code: "too_small", path: "filters[2].values" },
      ],
      failureReason: "spec_company_ungrounded",
      ungroundedCompanyIdCount: 2,
    });
  });

  it("keeps at most ten issues", () => {
    const detail = sanitizeSourcingCanaryFailureDetail({
      failureIssues: Array.from({ length: 25 }, (_, index) => ({
        code: "invalid_type",
        path: `filters.${index}`,
      })),
    });
    assert.equal(detail.failureIssues.length, 10);
    assert.equal(detail.failureIssues[9]?.path, "filters.9");
  });

  it("replaces anything that is not a code, a schema path or a count", () => {
    const detail = sanitizeSourcingCanaryFailureDetail({
      errorCode: "Some sentence with spaces",
      failureIssues: [
        { code: "Ramp Inc", path: "filters.Senior Engineer at Ramp" },
        { code: "invalid_type", path: "x".repeat(201) },
      ],
      failureReason: "the model said hello",
      ungroundedCompanyIdCount: -1,
    });
    assert.deepEqual(detail, {
      errorCode: "(redacted)",
      failureIssues: [
        { code: "(redacted)", path: "(redacted)" },
        { code: "invalid_type", path: "(redacted)" },
      ],
      failureReason: "(redacted)",
      ungroundedCompanyIdCount: null,
    });
  });

  it("defaults an absent detail to none", () => {
    assert.deepEqual(sanitizeSourcingCanaryFailureDetail(undefined), {
      errorCode: null,
      failureIssues: [],
      failureReason: null,
      ungroundedCompanyIdCount: null,
    });
  });

  it("is applied to every recorded case, so an invoker's stray text never reaches the report", async () => {
    const leaky = Object.freeze({
      ...invalidOutputInvocationFor("vague_resolve"),
      failureIssues: Object.freeze([
        Object.freeze({
          code: "invalid_type",
          path: "Founding Account Executive",
        }),
      ]),
      failureReason: "spec company Ramp ungrounded",
    });
    const deps = dependencies(ready(), [], { vague_resolve: leaky });
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
    );
    const serialized = JSON.stringify(report);
    assert(!serialized.includes("Founding Account Executive"));
    assert(!serialized.includes("Ramp"));
    const finding = report.cases.find(
      (item) => item.caseId === "vague_resolve",
    );
    assert.equal(finding?.failureReason, "(redacted)");
    assert.deepEqual(finding?.failureIssues, [
      { code: "invalid_type", path: "(redacted)" },
    ]);
  });
});

describe("sourcing canary outcome acceptance (S7 attempt 4)", () => {
  const base = successFor("simple_turn");

  function planOf(id: SourcingCanaryCaseId): SourcingCanaryCasePlan {
    const plan = sourcingCanaryCases.find((item) => item.id === id);
    assert(plan !== undefined);
    return plan;
  }

  it("holds every turn case to a completed turn: a saved spec or a question bundle", () => {
    for (const plan of sourcingCanaryCases) {
      if (plan.capability !== "sourcing_chat_turn") continue;
      assert.equal(plan.acceptance?.turnCompleted, true, plan.id);
    }
    const acceptance = planOf("simple_turn").acceptance;
    const turn = (
      observations: Partial<SourcingCanaryInvocation["observations"]>,
      errorCategory: string | null = null,
    ) => ({
      ...base,
      errorCategory,
      observations: { ...emptySourcingCanaryObservations(), ...observations },
    });
    assert.equal(
      acceptanceMet(acceptance, turn({ specKind: "checklist" })),
      true,
    );
    assert.equal(acceptanceMet(acceptance, turn({ specKind: "legacy" })), true);
    assert.equal(
      acceptanceMet(acceptance, turn({ questionCount: 2, specKind: "none" })),
      true,
    );
    // A reply with no spec and no bundle decided nothing.
    assert.equal(acceptanceMet(acceptance, turn({ specKind: "none" })), false);
    assert.equal(acceptanceMet(acceptance, turn({ specKind: null })), false);
    assert.equal(
      acceptanceMet(
        acceptance,
        turn({ specKind: "checklist" }, "invalid_output"),
      ),
      false,
    );
  });

  it("holds the SF scan and the NYC continuation to a match count and the 30-credit cap", () => {
    for (const [id, minimum] of [
      ["nyc_sdr_find_more", 20],
      ["sf_engineers_scan", 1],
    ] as const) {
      const plan = planOf(id);
      assert.equal(plan.acceptance?.minMatchCount, minimum, id);
      assert.equal(plan.acceptance?.maxCrustCredits, 30, id);
      const scan = (matchCount: number, crustCreditsUsed: number) => ({
        ...base,
        crustCreditsUsed,
        matchCount,
        observations: {
          ...emptySourcingCanaryObservations(),
          stopReason: "target_reached",
        },
      });
      assert.equal(acceptanceMet(plan.acceptance, scan(minimum, 30)), true, id);
      assert.equal(
        acceptanceMet(plan.acceptance, scan(minimum, 30.03)),
        false,
        id,
      );
      assert.equal(
        acceptanceMet(plan.acceptance, scan(minimum - 1, 10)),
        false,
        id,
      );
    }
  });

  it("holds both judgement cases to every survivor judged", () => {
    for (const id of ["run_100_with_judgement", "nyc_sdr_judgement"] as const) {
      const plan = planOf(id);
      assert.equal(plan.acceptance?.everySurvivorJudged, true, id);
      const judged = (
        survivorCount: number | null,
        judgedCount: number | null,
      ) => ({
        ...base,
        matchCount: judgedCount,
        observations: {
          ...emptySourcingCanaryObservations(),
          judgedCount,
          survivorCount,
        },
      });
      assert.equal(acceptanceMet(plan.acceptance, judged(11, 11)), true, id);
      assert.equal(acceptanceMet(plan.acceptance, judged(11, 10)), false, id);
      assert.equal(acceptanceMet(plan.acceptance, judged(0, 0)), false, id);
      assert.equal(
        acceptanceMet(plan.acceptance, judged(null, null)),
        false,
        id,
      );
    }
  });

  it("does not pass a run one case of which produced a turn that decided nothing", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "vague_explore_values"
        ? Object.freeze({
            ...successFor(item.id),
            observations: Object.freeze({
              ...emptySourcingCanaryObservations(),
              specKind: "none" as const,
            }),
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
    assert.deepEqual(
      report.cases
        .filter((item) => !item.semanticAccepted)
        .map((item) => item.caseId),
      ["vague_explore_values"],
    );
  });

  it("does not pass a run whose case errored, even one the invoker called accepted", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "vague_resolve"
        ? Object.freeze({
            ...invalidOutputInvocationFor(item.id),
            schemaAccepted: true,
            semanticAccepted: true,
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
  });

  it("records the bounds each case stayed inside", async () => {
    const deps = dependencies(ready());
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
    );
    assert.equal(report.status, "passed");
    for (const item of report.cases) {
      assert.equal(item.withinBounds, true, item.caseId);
      assert.equal(typeof item.toolExpectationMet, "boolean", item.caseId);
    }
  });
});

describe("sourcing canary rehearsal", () => {
  it("resolves the named cases plus their transitive dependencies in cohort order", () => {
    const resolved = resolveSourcingCanaryRehearsalCases(["nyc_sdr_judgement"]);
    assert("cases" in resolved);
    assert.deepEqual(
      resolved.cases.map((item) => item.id),
      [
        "nyc_sdr_turn",
        "nyc_sdr_scan",
        "nyc_sdr_find_more",
        "nyc_sdr_judgement",
      ],
    );
    const both = resolveSourcingCanaryRehearsalCases([
      "sf_engineers_rescore",
      "simple_turn",
    ]);
    assert("cases" in both);
    assert.deepEqual(
      both.cases.map((item) => item.id),
      [
        "simple_turn",
        "sf_engineers_questions_turn",
        "sf_engineers_answered_turn",
        "sf_engineers_scan",
        "sf_engineers_rescore",
      ],
    );
  });

  it("names cases the cohort has no case for and resolves nothing", () => {
    assert.deepEqual(
      resolveSourcingCanaryRehearsalCases(["simple_turn", "nope"]),
      { unknown: ["nope"] },
    );
    assert.deepEqual(
      sourcingCanaryCaseIds,
      sourcingCanaryCases.map((item) => item.id),
    );
  });

  it("reserves only what the rehearsed subset can spend, under the same caps", () => {
    const resolved = resolveSourcingCanaryRehearsalCases(["simple_turn"]);
    assert("cases" in resolved);
    const reservation = sourcingCanaryReservationFor(resolved.cases);
    assert.equal(
      reservation.crustCreditsCap,
      sourcingCanaryReservation.crustCreditsCap,
    );
    assert.equal(
      reservation.openAiUsdCap,
      sourcingCanaryReservation.openAiUsdCap,
    );
    assert(
      reservation.openAiUsdWorstCase <
        sourcingCanaryReservation.openAiUsdWorstCase,
    );
    assert(
      reservation.crustCreditsWorstCase <
        sourcingCanaryReservation.crustCreditsWorstCase,
    );
    assert.deepEqual(
      sourcingCanaryReservationFor(sourcingCanaryCases),
      sourcingCanaryReservation,
    );
  });

  async function rehearse(
    state: SourcingCanaryPreflight,
    ids: readonly string[],
  ) {
    const resolved = resolveSourcingCanaryRehearsalCases(ids);
    assert("cases" in resolved);
    // An empty outcome list makes every case answer with its own passing
    // invocation, whatever its position in the subset.
    const deps = dependencies(state, []);
    const report = await runSourcingCanary(
      "execute",
      "HEAD",
      authorization,
      deps.value,
      resolved.cases,
      "rehearsal",
    );
    return { deps, report, resolved };
  }

  it("runs only the named cases and their dependencies, under the subset's reservation", async () => {
    const { deps, report, resolved } = await rehearse(ready(), [
      "nyc_sdr_scan",
    ]);
    assert.equal(report.status, "passed");
    assert.deepEqual(deps.caseIds, ["nyc_sdr_turn", "nyc_sdr_scan"]);
    assert.deepEqual(
      report.reservation,
      sourcingCanaryReservationFor(resolved.cases),
    );
  });

  it("runs on any clean commit: neither the reviewed commit, a predecessor nor a one-shot guard applies", async () => {
    const { report } = await rehearse(
      ready({
        commit: "c".repeat(40),
        commitMatches: true,
        predecessorVerified: false,
        priorExecution: true,
      }),
      ["simple_turn"],
    );
    assert.equal(report.status, "passed");
    assert.deepEqual(report.blockers, []);
  });

  it("keeps every other preflight blocker", async () => {
    for (const [override, blocker] of [
      [{ targetVerified: false }, "target_unverified"],
      [{ backlogCount: 1 }, "sourcing_backlog_present"],
      [{ promptsVerified: false }, "prompt_mismatch"],
      [{ pinnedModels: ["gpt-6-astra"] }, "prompt_model_mismatch"],
      [{ openAiCredentialVerified: false }, "openai_credential_unavailable"],
      [{ crustCredentialVerified: false }, "crust_credential_unavailable"],
    ] as const) {
      const { deps, report } = await rehearse(ready(override), ["simple_turn"]);
      assert.equal(report.status, "blocked", blocker);
      assert.deepEqual(report.blockers, [blocker]);
      assert.equal(deps.calls(), 0);
    }
  });

  it("still needs the operator authorization words", async () => {
    const resolved = resolveSourcingCanaryRehearsalCases(["simple_turn"]);
    assert("cases" in resolved);
    const deps = dependencies(ready());
    const report = await runSourcingCanary(
      "execute",
      "HEAD",
      { operator: "someone", project: "workflows-openai-project" },
      deps.value,
      resolved.cases,
      "rehearsal",
    );
    assert.equal(report.status, "blocked");
    assert.deepEqual(report.blockers, ["authorization_missing"]);
  });
});
