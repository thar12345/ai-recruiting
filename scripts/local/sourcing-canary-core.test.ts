import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  acceptanceMet,
  emptySourcingCanaryObservations,
  resolveSourcingCanaryRehearsalCases,
  runSourcingCanary,
  sanitizeSourcingCanaryFailureDetail,
  sourcingCanaryCaseIds,
  sourcingCanaryCases,
  sourcingCanaryExaCallMicroUsd,
  sourcingCanaryReservation,
  sourcingCanaryReservationFor,
  sourcingCanaryScanCostCapMicroUsd,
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

const success = passingInvocationFor("plain_answer_turn");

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
    exaCredentialVerified: true,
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
  it("reserves the whole cohort under both caps, far under the Exa session cap", () => {
    assert.equal(sourcingCanaryReservation.exaUsdCap, 5);
    assert.equal(sourcingCanaryReservation.openAiUsdCap, 15);
    // Six turns' ten lookups (the SF turn may take two turns) and three scans
    // held to the run's ten-cent cap.
    const turns =
      5 * 10 * sourcingCanaryExaCallMicroUsd +
      10 * sourcingCanaryExaCallMicroUsd;
    const scans = 3 * sourcingCanaryScanCostCapMicroUsd;
    assert.equal(
      sourcingCanaryReservation.exaUsdWorstCase,
      (turns + scans) / 1_000_000,
    );
    assert(
      sourcingCanaryReservation.exaUsdWorstCase <
        sourcingCanaryReservation.exaUsdCap,
    );
    assert(
      sourcingCanaryReservation.openAiUsdWorstCase <
        sourcingCanaryReservation.openAiUsdCap,
    );
  });

  it("carries an explicit Exa cap into the reservation and nothing else", () => {
    const raised = sourcingCanaryReservationFor(sourcingCanaryCases, 7_500_000);
    assert.equal(raised.exaUsdCap, 7.5);
    assert.equal(
      raised.exaUsdWorstCase,
      sourcingCanaryReservation.exaUsdWorstCase,
    );
    assert.equal(raised.openAiUsdCap, 15);
  });

  it("prices the reservation at the dated gpt-6-sol rates", () => {
    assert(sourcingCanaryReservation.openAiUsdWorstCase > 4);
    assert(sourcingCanaryReservation.openAiUsdWorstCase < 15);
    for (const item of sourcingCanaryCases) {
      assert.equal(item.model, "gpt-6-sol");
    }
  });

  it("covers exactly the reviewed ten case ids in order", () => {
    assert.deepEqual(
      sourcingCanaryCases.map((item) => item.id),
      [
        "plain_answer_turn",
        "vague_web_search_turn",
        "nyc_sdr_clarify_turn",
        "nyc_sdr_proposal_turn",
        "nyc_sdr_scan",
        "nyc_sdr_find_more",
        "nyc_sdr_judgement",
        "nyc_sdr_rescore",
        "sf_engineers_turn",
        "sf_engineers_scan",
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
    assert.deepEqual(dependsOn["nyc_sdr_proposal_turn"], [
      "nyc_sdr_clarify_turn",
    ]);
    assert.deepEqual(dependsOn["nyc_sdr_scan"], ["nyc_sdr_proposal_turn"]);
    assert.deepEqual(dependsOn["nyc_sdr_find_more"], ["nyc_sdr_scan"]);
    assert.deepEqual(dependsOn["nyc_sdr_judgement"], ["nyc_sdr_find_more"]);
    assert.deepEqual(dependsOn["nyc_sdr_rescore"], ["nyc_sdr_find_more"]);
    assert.deepEqual(dependsOn["sf_engineers_scan"], ["sf_engineers_turn"]);
    assert.deepEqual(dependsOn["plain_answer_turn"], []);
  });

  it("rejects a cohort that lists a dependent before its dependency", () => {
    const [first, ...rest] = sourcingCanaryCases;
    assert(first !== undefined);
    const reordered: readonly SourcingCanaryCasePlan[] = [
      ...rest.filter((item) => item.id === "nyc_sdr_proposal_turn"),
      first,
    ];
    assert.deepEqual(validateSourcingCanaryCohort(reordered), [
      "dependency_not_earlier:nyc_sdr_proposal_turn<-nyc_sdr_clarify_turn",
    ]);
    assert.deepEqual(validateSourcingCanaryCohort([first, first]), [
      "duplicate_case:plain_answer_turn",
    ]);
  });

  it("holds the NYC scan to a named stop within the run's cap and the continuation to five Matches across the lineage", () => {
    const scan = sourcingCanaryCases.find((item) => item.id === "nyc_sdr_scan");
    assert.equal(scan?.acceptance?.minMatchCount, 1);
    assert.equal(scan?.acceptance?.scanStopped, true);
    assert.equal(
      scan?.acceptance?.maxExaCostMicroUsd,
      sourcingCanaryScanCostCapMicroUsd,
    );
    assert.equal(scan?.exaCostLimitMicroUsd, sourcingCanaryScanCostCapMicroUsd);
    assert.equal(scan?.capability, "sourcing_scan");
    const findMore = sourcingCanaryCases.find(
      (item) => item.id === "nyc_sdr_find_more",
    );
    assert.equal(findMore?.acceptance?.minMatchCount, 5);
    assert.equal(findMore?.acceptance?.scanStopped, true);
    assert.equal(findMore?.capability, "sourcing_find_more");
    assert.equal(findMore?.inputTokenLimit, 0);
    assert.equal(findMore?.outputTokenLimit, 0);
  });

  it("expects the proposal turn to carry a plan of at least two variants", () => {
    const proposal = sourcingCanaryCases.find(
      (item) => item.id === "nyc_sdr_proposal_turn",
    );
    assert.deepEqual(proposal?.acceptance?.turnIntent, ["proposal"]);
    assert.equal(proposal?.acceptance?.queryPlanVariants?.min, 2);
    const clarify = sourcingCanaryCases.find(
      (item) => item.id === "nyc_sdr_clarify_turn",
    );
    assert.deepEqual(clarify?.acceptance?.questionCount, { max: 3, min: 1 });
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
      "a missing Exa credential",
      { exaCredentialVerified: false },
      "exa_credential_unavailable",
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
      "plain_answer_turn",
      "vague_web_search_turn",
      "nyc_sdr_clarify_turn",
    ]);
  });

  it("records a case whose expected tool never ran as a finding and still passes the run", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "vague_web_search_turn"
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
    assert.deepEqual(
      report.cases
        .filter((item) => item.toolExpectationMet === false)
        .map((item) => item.caseId),
      ["vague_web_search_turn"],
    );
    const missed = report.cases.find(
      (item) => item.caseId === "vague_web_search_turn",
    );
    assert.equal(missed?.semanticAccepted, true);
    assert.equal(missed?.withinBounds, true);
  });

  it("never holds a case that expects any tool to a particular one", async () => {
    for (const toolCounts of [
      {},
      { company_lookup: 3 },
      { web_search: 1 },
      { company_lookup: 1, web_search: 1 },
    ]) {
      const deps = dependencies(
        ready(),
        sourcingCanaryCases.map((item) =>
          item.id === "nyc_sdr_clarify_turn"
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
      assert.equal(
        report.cases.find((item) => item.caseId === "nyc_sdr_clarify_turn")
          ?.toolExpectationMet,
        true,
      );
    }
  });

  it("records a tool on a case that expects none as a finding, whatever the capability", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "nyc_sdr_judgement"
        ? Object.freeze({
            ...successFor(item.id),
            toolCounts: Object.freeze({ company_lookup: 1 }),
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
      ["nyc_sdr_judgement"],
    );
  });

  it("leaves the bounds of a turn case at the adapter's request maxima, repair round included", () => {
    const plain = sourcingCanaryCases.find(
      (item) => item.id === "plain_answer_turn",
    );
    // Four tool rounds, a forced final round and one repair round.
    assert.equal(plain?.inputTokenLimit, 6 * 20_000);
    assert.equal(plain?.outputTokenLimit, 6 * 6_000);
    assert.equal(plain?.toolCallLimit, 12);
    assert.equal(plain?.webSearchLimit, 2);
    // Ten lookups of one base price each.
    assert.equal(plain?.exaCostLimitMicroUsd, 70_000);
    const sf = sourcingCanaryCases.find(
      (item) => item.id === "sf_engineers_turn",
    );
    assert.equal(sf?.exaCostLimitMicroUsd, 140_000);
    assert.equal(sf?.inputTokenLimit, 2 * 6 * 20_000);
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

  it("fails a case whose Exa spend exceeds its pinned limit", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "plain_answer_turn"
        ? Object.freeze({ ...successFor(item.id), exaCostMicroUsd: 70_001 })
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
    assert.equal(report.cases.at(-1)?.caseId, "plain_answer_turn");
    assert.equal(report.cases.at(-1)?.withinBounds, false);
  });

  it("does not dispatch a dependent whose dependency produced no state", async () => {
    const dependency = sourcingCanaryCases.find(
      (item) => item.id === "nyc_sdr_clarify_turn",
    )!;
    const dependent = sourcingCanaryCases.find(
      (item) => item.id === "nyc_sdr_proposal_turn",
    )!;
    const recorded = (
      overrides: Partial<SourcingCanaryReportCase>,
    ): readonly SourcingCanaryReportCase[] => [
      Object.freeze({
        ...successFor(dependency.id),
        caseId: dependency.id,
        elapsedMs: 1,
        estimatedCostUsd: null,
        skipReason: null,
        skipped: false,
        toolExpectationMet: true,
        withinBounds: true,
        ...overrides,
      }),
    ];
    assert.deepEqual(
      unmetDependencies(dependent, recorded({ schemaAccepted: false })),
      [dependency.id],
    );
    assert.deepEqual(unmetDependencies(dependent, []), [dependency.id]);
    assert.deepEqual(unmetDependencies(dependent, recorded({})), []);
    // A skipped dependency produced no state either, so its dependents skip.
    assert.deepEqual(
      unmetDependencies(
        dependent,
        recorded({
          elapsedMs: 0,
          estimatedCostUsd: 0,
          skipReason: "dependency_failed",
          skipped: true,
          toolExpectationMet: null,
          withinBounds: null,
        }),
      ),
      [dependency.id],
    );
  });

  it("stops at the first failing dependency and never dispatches its dependents", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "nyc_sdr_clarify_turn"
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
    assert.equal(report.cases.at(-1)?.caseId, "nyc_sdr_clarify_turn");
    for (const dependent of [
      "nyc_sdr_proposal_turn",
      "nyc_sdr_scan",
      "nyc_sdr_find_more",
    ] as const) {
      assert(!deps.caseIds.includes(dependent));
    }
    assert(!deps.caseIds.includes("sf_engineers_turn"));
  });

  it("records a missed acceptance number and still runs the rest of the cohort", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "nyc_sdr_find_more"
        ? Object.freeze({ ...successFor(item.id), matchCount: 4 })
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
      item.id === "plain_answer_turn"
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
      item.id === "plain_answer_turn"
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
      item.id === "plain_answer_turn"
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

describe("sourcing canary Exa budget", () => {
  const budgetExhausted = (caseId: SourcingCanaryCaseId) =>
    Object.freeze({
      ...successFor(caseId),
      errorCategory: "credits",
      errorCode: "exa_budget_exhausted",
      exaCostMicroUsd: 4_998_000,
      schemaAccepted: false,
      semanticAccepted: false,
    });

  it("stops the run on a refused call, records the spend and the code, and calls nothing further", async () => {
    const deps = dependencies(ready(), [], {
      nyc_sdr_clarify_turn: budgetExhausted("nyc_sdr_clarify_turn"),
    });
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
    );
    assert.equal(report.status, "failed");
    assert.deepEqual(deps.caseIds, [
      "plain_answer_turn",
      "vague_web_search_turn",
      "nyc_sdr_clarify_turn",
    ]);
    const stopped = report.cases.at(-1);
    assert.equal(stopped?.errorCode, "exa_budget_exhausted");
    assert.equal(stopped?.errorCategory, "credits");
    assert.equal(stopped?.exaCostMicroUsd, 4_998_000);
    assert.notEqual(report.completedAt, null);
    // The last record is the failed report, with the spend in it.
    assert(deps.records.at(-1)?.includes('"exaCostMicroUsd":4998000') ?? false);
  });

  it("stops on a scan case too, whatever the case", async () => {
    const deps = dependencies(ready(), [], {
      nyc_sdr_scan: budgetExhausted("nyc_sdr_scan"),
    });
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
    );
    assert.equal(report.status, "failed");
    assert.equal(report.cases.at(-1)?.caseId, "nyc_sdr_scan");
    assert(!deps.caseIds.includes("nyc_sdr_find_more"));
    assert(!deps.caseIds.includes("sf_engineers_turn"));
  });
});

describe("sourcing canary acceptance", () => {
  const base = successFor("plain_answer_turn");
  const observed = (
    observations: Partial<SourcingCanaryInvocation["observations"]>,
    overrides: Partial<SourcingCanaryInvocation> = {},
  ): SourcingCanaryInvocation => ({
    ...base,
    ...overrides,
    observations: { ...emptySourcingCanaryObservations(), ...observations },
  });

  function planOf(id: SourcingCanaryCaseId): SourcingCanaryCasePlan {
    const plan = sourcingCanaryCases.find((item) => item.id === id);
    assert(plan !== undefined);
    return plan;
  }

  it("requires a clarify turn to ask one to three questions", () => {
    const acceptance = planOf("nyc_sdr_clarify_turn").acceptance;
    const clarify = (questionCount: number | null) =>
      observed({ questionCount, turnIntent: "clarify" });
    assert.equal(acceptanceMet(acceptance, clarify(1)), true);
    assert.equal(acceptanceMet(acceptance, clarify(3)), true);
    assert.equal(acceptanceMet(acceptance, clarify(0)), false);
    assert.equal(acceptanceMet(acceptance, clarify(4)), false);
    assert.equal(acceptanceMet(acceptance, clarify(null)), false);
    // The right shape under the wrong kind is not a clarify turn.
    assert.equal(
      acceptanceMet(
        acceptance,
        observed({ questionCount: 2, turnIntent: "proposal" }),
      ),
      false,
    );
  });

  it("requires a proposal with a query plan of at least two variants", () => {
    const acceptance = planOf("nyc_sdr_proposal_turn").acceptance;
    const proposal = (
      proposalPresent: boolean | null,
      queryPlanVariantCount: number | null,
    ) =>
      observed({
        proposalPresent,
        queryPlanVariantCount,
        turnIntent: "proposal",
      });
    assert.equal(acceptanceMet(acceptance, proposal(true, 2)), true);
    assert.equal(acceptanceMet(acceptance, proposal(true, 4)), true);
    assert.equal(acceptanceMet(acceptance, proposal(true, 1)), false);
    assert.equal(acceptanceMet(acceptance, proposal(false, 3)), false);
    assert.equal(acceptanceMet(acceptance, proposal(null, null)), false);
    assert.equal(
      acceptanceMet(
        acceptance,
        observed({
          proposalPresent: true,
          queryPlanVariantCount: 3,
          turnIntent: "answer",
        }),
      ),
      false,
    );
  });

  it("holds every turn case to a completed turn", () => {
    for (const plan of sourcingCanaryCases) {
      if (plan.capability !== "sourcing_chat_turn") continue;
      assert.equal(plan.acceptance?.turnCompleted, true, plan.id);
    }
    const acceptance = planOf("plain_answer_turn").acceptance;
    assert.equal(
      acceptanceMet(acceptance, observed({ turnIntent: "answer" })),
      true,
    );
    // A turn that named no kind decided nothing.
    assert.equal(
      acceptanceMet(acceptance, observed({ turnIntent: null })),
      false,
    );
    assert.equal(
      acceptanceMet(
        acceptance,
        observed({ turnIntent: "answer" }, { errorCategory: "invalid_output" }),
      ),
      false,
    );
    // The plain answer must be an answer.
    assert.equal(
      acceptanceMet(acceptance, observed({ turnIntent: "clarify" })),
      false,
    );
  });

  it("holds both scans and the continuation to a match count and the run's dollar cap", () => {
    for (const [id, minimum] of [
      ["nyc_sdr_scan", 1],
      ["nyc_sdr_find_more", 5],
      ["sf_engineers_scan", 1],
    ] as const) {
      const plan = planOf(id);
      assert.equal(plan.acceptance?.minMatchCount, minimum, id);
      assert.equal(
        plan.acceptance?.maxExaCostMicroUsd,
        sourcingCanaryScanCostCapMicroUsd,
        id,
      );
      const scan = (matchCount: number, exaCostMicroUsd: number) =>
        observed({ stopReason: "page_cap" }, { exaCostMicroUsd, matchCount });
      assert.equal(
        acceptanceMet(plan.acceptance, scan(minimum, 100_000)),
        true,
        id,
      );
      assert.equal(
        acceptanceMet(plan.acceptance, scan(minimum, 100_001)),
        false,
        id,
      );
      assert.equal(
        acceptanceMet(plan.acceptance, scan(minimum - 1, 14_000)),
        false,
        id,
      );
      assert.equal(
        acceptanceMet(
          plan.acceptance,
          observed(
            { stopReason: "failed" },
            { exaCostMicroUsd: 0, matchCount: minimum },
          ),
        ),
        false,
        id,
      );
    }
  });

  it("requires the judgement to judge every survivor", () => {
    const plan = planOf("nyc_sdr_judgement");
    assert.equal(plan.acceptance?.everySurvivorJudged, true);
    const judged = (survivorCount: number | null, judgedCount: number | null) =>
      observed({ judgedCount, survivorCount }, { matchCount: judgedCount });
    assert.equal(acceptanceMet(plan.acceptance, judged(11, 11)), true);
    assert.equal(acceptanceMet(plan.acceptance, judged(11, 10)), false);
    assert.equal(acceptanceMet(plan.acceptance, judged(0, 0)), false);
    assert.equal(acceptanceMet(plan.acceptance, judged(null, null)), false);
  });

  it("requires a rescore to make no provider call and spend nothing", () => {
    const acceptance = planOf("nyc_sdr_rescore").acceptance;
    assert.equal(
      acceptanceMet(
        acceptance,
        observed({ providerCalls: 0 }, { exaCostMicroUsd: 0 }),
      ),
      true,
    );
    assert.equal(
      acceptanceMet(
        acceptance,
        observed({ providerCalls: 1 }, { exaCostMicroUsd: 0 }),
      ),
      false,
    );
    assert.equal(
      acceptanceMet(
        acceptance,
        observed({ providerCalls: 0 }, { exaCostMicroUsd: 7_000 }),
      ),
      false,
    );
    assert.equal(acceptanceMet(acceptance, observed({})), false);
  });

  it("accepts a case with no acceptance criteria", () => {
    assert.equal(acceptanceMet(undefined, base), true);
  });

  it("does not pass a run one case of which produced a turn that decided nothing", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "vague_web_search_turn"
        ? Object.freeze({
            ...successFor(item.id),
            observations: emptySourcingCanaryObservations(),
          })
        : successFor(item.id),
    );
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      dependencies(ready(), outcomes).value,
    );
    assert.equal(report.status, "failed");
    assert.deepEqual(
      report.cases
        .filter((item) => !item.semanticAccepted)
        .map((item) => item.caseId),
      ["vague_web_search_turn"],
    );
  });

  it("does not pass a run whose case errored, even one the invoker called accepted", async () => {
    const outcomes = sourcingCanaryCases.map((item) =>
      item.id === "vague_web_search_turn"
        ? Object.freeze({
            ...invalidOutputInvocationFor(item.id),
            schemaAccepted: true,
            semanticAccepted: true,
          })
        : successFor(item.id),
    );
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      dependencies(ready(), outcomes).value,
    );
    assert.equal(report.status, "failed");
  });

  it("records the bounds each case stayed inside", async () => {
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      dependencies(ready()).value,
    );
    assert.equal(report.status, "passed");
    for (const item of report.cases) {
      assert.equal(item.withinBounds, true, item.caseId);
      assert.equal(typeof item.toolExpectationMet, "boolean", item.caseId);
    }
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
      vague_web_search_turn: invalidOutputInvocationFor(
        "vague_web_search_turn",
      ),
    });
    const report = await pending;
    assert.equal(report.status, "failed");
    assert.equal(report.cases.length, sourcingCanaryCases.length);
    assert.deepEqual(
      deps.caseIds,
      sourcingCanaryCases.map(({ id }) => id),
    );
    const finding = report.cases.find(
      (item) => item.caseId === "vague_web_search_turn",
    );
    assert.equal(finding?.errorCategory, "invalid_output");
    assert.equal(finding?.errorCode, "sourcing_chat_output_invalid");
    assert.equal(finding?.failureReason, "envelope_schema_invalid");
    assert.deepEqual(finding?.failureIssues, [
      { code: "invalid_type", path: "proposal.spec.queryPlan" },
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
      nyc_sdr_clarify_turn: invalidOutputInvocationFor("nyc_sdr_clarify_turn"),
    });
    const report = await pending;
    assert.equal(report.status, "failed");
    assert.equal(report.cases.length, sourcingCanaryCases.length);
    const skipped = report.cases.filter((item) => item.skipped);
    assert.deepEqual(
      skipped.map((item) => item.caseId),
      [
        "nyc_sdr_proposal_turn",
        "nyc_sdr_scan",
        "nyc_sdr_find_more",
        "nyc_sdr_judgement",
        "nyc_sdr_rescore",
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
      assert.equal(item.exaCostMicroUsd, 0);
      assert.equal(item.estimatedCostUsd, 0);
      assert.equal(item.model, null);
      assert.equal(item.elapsedMs, 0);
    }
    for (const id of skipped.map((item) => item.caseId)) {
      assert(!deps.caseIds.includes(id), `${id} must not be dispatched`);
    }
    // The independent SF chain still ran to the end.
    assert.deepEqual(deps.caseIds.slice(-2), [
      "sf_engineers_turn",
      "sf_engineers_scan",
    ]);
    assert.equal(deps.calls(), sourcingCanaryCases.length - 5);
  });

  it("skips a dependent of a skipped case too", async () => {
    const { deps, report: pending } = run({
      sf_engineers_turn: invalidOutputInvocationFor("sf_engineers_turn"),
    });
    const report = await pending;
    assert.deepEqual(
      report.cases.filter((item) => item.skipped).map((item) => item.caseId),
      ["sf_engineers_scan"],
    );
    assert(!deps.caseIds.includes("sf_engineers_scan"));
  });

  it("records a skipped case after each one, so the evidence is never behind", async () => {
    const { deps, report: pending } = run({
      nyc_sdr_clarify_turn: invalidOutputInvocationFor("nyc_sdr_clarify_turn"),
    });
    await pending;
    // The initial running write, one per case (executed or skipped), the final.
    assert.equal(deps.records.length, sourcingCanaryCases.length + 2);
  });

  it("records a skip when the invoker finds a dependency's state absent", async () => {
    const missing = Object.freeze({
      ...successFor("nyc_sdr_proposal_turn"),
      errorCategory: "dependency_missing",
      schemaAccepted: false,
      semanticAccepted: false,
    });
    const { deps, report: pending } = run({
      nyc_sdr_proposal_turn: missing,
    });
    const report = await pending;
    assert.equal(report.status, "failed");
    assert.deepEqual(
      report.cases.filter((item) => item.skipped).map((item) => item.caseId),
      [
        "nyc_sdr_proposal_turn",
        "nyc_sdr_scan",
        "nyc_sdr_find_more",
        "nyc_sdr_judgement",
        "nyc_sdr_rescore",
      ],
    );
    assert(deps.caseIds.includes("sf_engineers_scan"));
  });

  it("is never passed while a case is skipped, whatever the other cases did", async () => {
    const { report: pending } = run({
      nyc_sdr_clarify_turn: invalidOutputInvocationFor("nyc_sdr_clarify_turn"),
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
      ...invalidOutputInvocationFor("vague_web_search_turn"),
      exaCostMicroUsd: 999_999,
    });
    const { deps, report: pending } = run({
      vague_web_search_turn: overBudget,
    });
    const report = await pending;
    assert.equal(report.status, "failed");
    assert.equal(report.cases.at(-1)?.caseId, "vague_web_search_turn");
    assert.deepEqual(deps.caseIds, [
      "plain_answer_turn",
      "vague_web_search_turn",
    ]);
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
        vague_web_search_turn: Object.freeze({
          ...invalidOutputInvocationFor("vague_web_search_turn"),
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
        ["plain_answer_turn", "vague_web_search_turn"],
        errorCode,
      );
    }
  });

  it("does not treat a non-turn case's failure as a finding, even under the same code", async () => {
    for (const id of [
      "nyc_sdr_scan",
      "nyc_sdr_find_more",
      "nyc_sdr_judgement",
      "nyc_sdr_rescore",
      "sf_engineers_scan",
    ] as const) {
      const { report: pending } = run({
        [id]: Object.freeze({
          ...invalidOutputInvocationFor(id),
          errorCode: "sourcing_chat_output_invalid",
        }),
      });
      const report = await pending;
      assert.equal(report.status, "failed", id);
      assert.equal(report.cases.at(-1)?.caseId, id, id);
    }
  });

  it("still stops on a thrown invoker", async () => {
    const thrown = dependencies(ready());
    const invoker = thrown.value.createInvoker;
    const throwing: SourcingCanaryDependencies = {
      ...thrown.value,
      createInvoker: async (context) => {
        const inner = await invoker(context);
        return async (caseId) => {
          if (caseId === "vague_web_search_turn") throw new Error("boom");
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
    assert.equal(report.cases.at(-1)?.caseId, "vague_web_search_turn");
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

  it("carries an explicit Exa cap into the report's reservation", async () => {
    const deps = dependencies(ready());
    const report = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      deps.value,
      sourcingCanaryCases,
      "initial",
      2_000_000,
    );
    assert.equal(report.status, "passed");
    assert.equal(report.reservation.exaUsdCap, 2);
    const blocked = await runSourcingCanary(
      "execute",
      commit,
      authorization,
      dependencies(ready({ exaCredentialVerified: false })).value,
      sourcingCanaryCases,
      "initial",
      2_000_000,
    );
    assert.equal(blocked.reservation.exaUsdCap, 2);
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
      failureReason: "component_company_ungrounded",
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
      failureReason: "component_company_ungrounded",
      ungroundedCompanyIdCount: 2,
    });
  });

  it("keeps the budget code the ledger records", () => {
    assert.equal(
      sanitizeSourcingCanaryFailureDetail({ errorCode: "exa_budget_exhausted" })
        .errorCode,
      "exa_budget_exhausted",
    );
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
      ...invalidOutputInvocationFor("vague_web_search_turn"),
      failureIssues: Object.freeze([
        Object.freeze({
          code: "invalid_type",
          path: "Founding Account Executive",
        }),
      ]),
      failureReason: "spec company Ramp ungrounded",
    });
    const deps = dependencies(ready(), [], { vague_web_search_turn: leaky });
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
      (item) => item.caseId === "vague_web_search_turn",
    );
    assert.equal(finding?.failureReason, "(redacted)");
    assert.deepEqual(finding?.failureIssues, [
      { code: "invalid_type", path: "(redacted)" },
    ]);
  });
});

describe("sourcing canary rehearsal", () => {
  it("resolves the named cases plus their transitive dependencies in cohort order", () => {
    const resolved = resolveSourcingCanaryRehearsalCases(["nyc_sdr_judgement"]);
    assert("cases" in resolved);
    assert.deepEqual(
      resolved.cases.map((item) => item.id),
      [
        "nyc_sdr_clarify_turn",
        "nyc_sdr_proposal_turn",
        "nyc_sdr_scan",
        "nyc_sdr_find_more",
        "nyc_sdr_judgement",
      ],
    );
    const both = resolveSourcingCanaryRehearsalCases([
      "sf_engineers_scan",
      "plain_answer_turn",
    ]);
    assert("cases" in both);
    assert.deepEqual(
      both.cases.map((item) => item.id),
      ["plain_answer_turn", "sf_engineers_turn", "sf_engineers_scan"],
    );
  });

  it("names cases the cohort has no case for and resolves nothing", () => {
    assert.deepEqual(
      resolveSourcingCanaryRehearsalCases(["plain_answer_turn", "nope"]),
      { unknown: ["nope"] },
    );
    // The Crust-era case ids are gone.
    assert.deepEqual(
      resolveSourcingCanaryRehearsalCases(["run_100_with_judgement"]),
      { unknown: ["run_100_with_judgement"] },
    );
    assert.deepEqual(
      sourcingCanaryCaseIds,
      sourcingCanaryCases.map((item) => item.id),
    );
  });

  it("reserves only what the rehearsed subset can spend, under the same caps", () => {
    const resolved = resolveSourcingCanaryRehearsalCases(["plain_answer_turn"]);
    assert("cases" in resolved);
    const reservation = sourcingCanaryReservationFor(resolved.cases);
    assert.equal(reservation.exaUsdCap, sourcingCanaryReservation.exaUsdCap);
    assert.equal(
      reservation.openAiUsdCap,
      sourcingCanaryReservation.openAiUsdCap,
    );
    assert(
      reservation.openAiUsdWorstCase <
        sourcingCanaryReservation.openAiUsdWorstCase,
    );
    assert(
      reservation.exaUsdWorstCase < sourcingCanaryReservation.exaUsdWorstCase,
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
    assert.deepEqual(deps.caseIds, [
      "nyc_sdr_clarify_turn",
      "nyc_sdr_proposal_turn",
      "nyc_sdr_scan",
    ]);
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
      ["plain_answer_turn"],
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
      [{ exaCredentialVerified: false }, "exa_credential_unavailable"],
    ] as const) {
      const { deps, report } = await rehearse(ready(override), [
        "plain_answer_turn",
      ]);
      assert.equal(report.status, "blocked", blocker);
      assert.deepEqual(report.blockers, [blocker]);
      assert.equal(deps.calls(), 0);
    }
  });

  it("still needs the operator authorization words", async () => {
    const resolved = resolveSourcingCanaryRehearsalCases(["plain_answer_turn"]);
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
