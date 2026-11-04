import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  unavailableSourcingCompanyLookup,
  type ExaSourcingRunSearchOutcome,
  type ExaSourcingRunSearchPort,
  type ExaSourcingRunSearchRow,
  type SourcingCompanyLookupCompany,
} from "@provena/application";
import {
  FakeExaCompanySearch,
  FakeSourcingProfileJudge,
} from "@provena/testkit";

import {
  runSourcingCanary,
  sourcingCanaryCases,
  type SourcingCanaryCaseId,
  type SourcingCanaryInvocation,
  type SourcingCanaryPreflight,
} from "./sourcing-canary-core.js";
import {
  createInvoker,
  evidenceContents,
  type SourcingCanaryProviders,
} from "./sourcing-canary.js";
import type { SourcingCanaryContext } from "./sourcing-canary-system.js";
import {
  companiesRecordedBy,
  evaluationCase,
  RecordedCompanyLookup,
  scriptedChatAgent,
  stepOf,
  type ScriptedStep,
} from "./sourcing-turn-test-support.js";

/**
 * The canary's own case logic, end to end, against fakes: dependent state
 * between cases, the answered question bundle with its free-text answer, the
 * proposal's query plan, a scan of its first variants, "Find more" from the
 * next, a rescore from the cache and a judgement pass over the survivors. No
 * provider is reached: the chat agent replays the evaluation fixture's
 * envelopes, Exa is `FakeExaCompanySearch` and a scripted people search, the
 * judge is `FakeSourcingProfileJudge`, and the company-facts clock is virtual.
 */

const promptRow = (
  capability: "sourcing_chat_turn" | "sourcing_profile_judgement",
) => ({
  capability,
  id: "00000000-0000-4000-8000-000000000201",
  model: "gpt-6-sol",
  outputSchema: {},
  promptTemplate: "Stored synthetic prompt",
  reasoningEffort: "medium" as const,
  schemaHash: "schema-hash",
  templateHash: "template-hash",
  version: 24,
});

const context: SourcingCanaryContext = Object.freeze({
  exaApiKey: "synthetic-exa-key",
  openAiApiKey: "synthetic-openai-key",
  profileJudgementPrompt: promptRow("sourcing_profile_judgement"),
  turnPrompt: promptRow("sourcing_chat_turn"),
});

const clarifyCase = evaluationCase("vague_request_missing_location");
const proposalCase = evaluationCase("answered_bundle_proposal_chosen");
const answerCase = evaluationCase("plain_question_competitors");

/** The fixture's proposal, with a plan of `variantCount` variants asking for a
 * hundred results each, as a model would write them. */
function proposalStep(variantCount = 4): ScriptedStep {
  const output = structuredClone(proposalCase.recordedOutput) as unknown as {
    proposal: { spec: { queryPlan: { variants: unknown[] } } };
  };
  output.proposal.spec.queryPlan.variants = Array.from(
    { length: variantCount },
    (_, index) => ({
      numResults: 100,
      query: `variant ${index} account executive`,
    }),
  );
  return { envelope: output as unknown as ScriptedStep["envelope"] };
}

function personRow(
  index: number,
  title = "Account Executive",
): ExaSourcingRunSearchRow {
  const id = `synthetic-person-${index}`;
  return Object.freeze({
    image: null,
    text: null,
    entity: Object.freeze({
      educationHistory: Object.freeze([]),
      firstName: "Synthetic",
      id,
      lastName: String(index),
      location: "Synthetic City, Nowhere",
      name: `Synthetic ${index}`,
      workHistory: Object.freeze([
        Object.freeze({
          company: Object.freeze({
            id: "synthetic-company-1",
            name: "Northwind",
          }),
          dates: Object.freeze({ from: "2024-01-01", to: null }),
          location: null,
          title,
        }),
      ]),
    }),
    publishedDate: null,
    title: `Synthetic ${index}`,
    url: `https://www.linkedin.com/in/${id}`,
  });
}

/** Serves `perVariant` new people for every search, so each variant finds
 * people the run had not seen. */
class ScriptedPeopleSearch implements ExaSourcingRunSearchPort {
  readonly provider = "exa" as const;
  readonly requests: { numResults: number; query: string }[] = [];
  readonly #perVariant: number;

  constructor(perVariant: number) {
    this.#perVariant = perVariant;
  }

  search: ExaSourcingRunSearchPort["search"] = async (request) => {
    this.requests.push({
      numResults: request.numResults,
      query: request.query,
    });
    const base = this.requests.length * 1_000;
    return Object.freeze({
      dispatched: true as const,
      metadata: Object.freeze({
        costMicroUsd: 7_000,
        requestId: "synthetic-request",
        retryAfterMs: null,
      }),
      outcome: "accepted" as const,
      value: Array.from({ length: this.#perVariant }, (_, index) =>
        personRow(base + index),
      ),
    }) satisfies ExaSourcingRunSearchOutcome;
  };
}

function fakeClock() {
  let now = Date.now();
  return {
    now: () => new Date(now),
    sleep: async (milliseconds: number) => {
      now += milliseconds;
    },
  };
}

interface Rig {
  readonly agent: ReturnType<typeof scriptedChatAgent>;
  readonly judge: FakeSourcingProfileJudge;
  readonly lookup: FakeExaCompanySearch;
  readonly providers: SourcingCanaryProviders;
  readonly search: ScriptedPeopleSearch;
}

function rig(options: {
  readonly lookup?: FakeExaCompanySearch;
  readonly lookupRows?: readonly SourcingCompanyLookupCompany[];
  readonly perVariant?: number;
  readonly steps: readonly ScriptedStep[];
}): Rig {
  const agent = scriptedChatAgent(options.steps);
  const lookup =
    options.lookup ??
    new FakeExaCompanySearch(
      options.lookupRows === undefined
        ? "ok"
        : { kind: "ok", rows: options.lookupRows },
    );
  const search = new ScriptedPeopleSearch(options.perVariant ?? 4);
  const judge = new FakeSourcingProfileJudge("succeeded", () => "met");
  const providers: SourcingCanaryProviders = {
    chatAgent: async () => agent,
    companyFactsClock: fakeClock(),
    exaPorts: async () => ({
      companyLookup: lookup,
      configured: true,
      peopleSearch: search,
    }),
    profileJudge: async () => judge,
  };
  return { agent, judge, lookup, providers, search };
}

const nycChain = [
  "nyc_sdr_clarify_turn",
  "nyc_sdr_proposal_turn",
  "nyc_sdr_scan",
  "nyc_sdr_find_more",
  "nyc_sdr_judgement",
  "nyc_sdr_rescore",
] as const;

async function run(
  invoke: (caseId: SourcingCanaryCaseId) => Promise<SourcingCanaryInvocation>,
  ids: readonly SourcingCanaryCaseId[],
): Promise<readonly SourcingCanaryInvocation[]> {
  const results: SourcingCanaryInvocation[] = [];
  for (const id of ids) results.push(await invoke(id));
  return results;
}

function readyPreflight(): SourcingCanaryPreflight {
  return {
    backlogCount: 0,
    commit: "c".repeat(40),
    commitMatches: true,
    context: Object.freeze({}),
    exaCredentialVerified: true,
    openAiCredentialVerified: true,
    pinnedModels: ["gpt-6-sol"],
    priorExecution: false,
    promptsVerified: true,
    targetVerified: true,
  };
}

describe("canary invoker, plain turns", () => {
  it("runs a plain answer through the lookup and counts the tool and its dollars", async () => {
    const fixture = rig({
      lookup: new RecordedCompanyLookup(answerCase),
      steps: [stepOf(answerCase)],
    });
    const invoke = createInvoker(context, fixture.providers);
    const result = await invoke("plain_answer_turn");
    assert.equal(result.errorCategory, null);
    assert.equal(result.observations.turnIntent, "answer");
    assert.deepEqual(result.toolCounts, { company_lookup: 6 });
    assert.equal(result.exaCostMicroUsd, 42_000);
    assert.equal(result.usage.status, "reported");
    assert.equal(result.model, "gpt-6-sol");
    assert.equal(result.observations.questionCount, null);
    assert.equal(result.observations.proposalPresent, false);
    // The turn is sent on the search-provider envelope.
    assert.equal(fixture.agent.requests[0]?.schemaVersion, 6);
    assert.equal(fixture.agent.requests[0]?.turnKind, "message");
    assert.equal(fixture.search.requests.length, 0);
  });

  it("counts a hosted web search from the turn's own persisted sources", async () => {
    const fixture = rig({
      steps: [
        {
          envelope: clarifyCase.recordedOutput,
          webSources: [
            { title: "Synthetic page", url: "https://example.com/a" },
          ],
        },
      ],
    });
    const invoke = createInvoker(context, fixture.providers);
    const result = await invoke("vague_web_search_turn");
    assert.equal(result.errorCategory, null);
    assert.equal(result.toolCounts["web_search"], 1);
    assert.equal(result.exaCostMicroUsd, 0);
  });
});

describe("canary invoker, NYC chain", () => {
  it("asks, answers by policy with one free-text answer, proposes, scans two variants, finds more from the next, judges and rescores", async () => {
    const fixture = rig({ steps: [stepOf(clarifyCase), proposalStep(4)] });
    const invoke = createInvoker(context, fixture.providers);
    const [clarify, proposal, scan, findMore, judgement, rescore] = await run(
      invoke,
      nycChain,
    );

    assert.equal(clarify?.observations.turnIntent, "clarify");
    assert.equal(clarify?.observations.questionCount, 2);
    assert.equal(clarify?.observations.proposalPresent, false);
    assert.equal(clarify?.errorCategory, null);

    // The second turn answers the bundle: the policy gave one free-text
    // answer and defaulted the other question, the request door's message is
    // composed from them, and the first turn sits in the recent turns.
    const request = fixture.agent.requests[1]!;
    assert.equal(request.answers?.length, 2);
    assert.equal(
      request.answers?.filter((answer) => answer.text !== null).length,
      1,
    );
    assert.match(
      request.memberMessage,
      /Keep it to people who have carried a quota/u,
    );
    assert.equal(request.recentTurns.length, 1);
    assert.equal(request.recentTurns[0]?.questions?.length, 2);
    assert.equal(proposal?.observations.turnIntent, "proposal");
    assert.equal(proposal?.observations.proposalPresent, true);
    assert.equal(proposal?.observations.queryPlanVariantCount, 4);
    assert.equal(proposal?.observations.questionCount, 2);
    assert.equal(proposal?.observations.freeTextAnswerCount, 1);
    assert.equal(proposal?.observations.defaultedQuestionCount, 1);

    // The scan issues the plan's first two variants, each clamped to ten
    // results, and stops on the variant cap with the next index as its cursor.
    assert.equal(scan?.errorCategory, null);
    assert.equal(scan?.observations.stopReason, "page_cap");
    assert.equal(scan?.observations.variantCount, 2);
    assert.equal(scan?.observations.pageCount, 2);
    assert.equal(scan?.observations.newPersonCount, 8);
    assert.equal(scan?.matchCount, 8);
    // Two searches at the base price, and one company lookup: the proposal's
    // location is a judgement requirement, so the survivors' shared employer is
    // looked up once for the judge's description.
    assert.equal(scan?.exaCostMicroUsd, 21_000);
    assert.deepEqual(
      fixture.search.requests.slice(0, 2).map((search) => search.numResults),
      [10, 10],
    );

    // Find more continues from variant 2, carries the scan's people and
    // counts Matches across the lineage.
    assert.equal(findMore?.errorCategory, null);
    assert.deepEqual(
      fixture.search.requests.slice(2).map((search) => search.query),
      ["variant 2 account executive", "variant 3 account executive"],
    );
    assert.equal(findMore?.observations.carriedCount, 8);
    assert.equal(findMore?.observations.newPersonCount, 8);
    assert.equal(findMore?.matchCount, 16);
    assert.equal(findMore?.exaCostMicroUsd, 14_000);

    // Every survivor of the lineage goes to the judge, in batches of 25.
    assert.equal(judgement?.errorCategory, null);
    assert.equal(judgement?.observations.survivorCount, 16);
    assert.equal(judgement?.observations.judgedCount, 16);
    assert.equal(judgement?.semanticAccepted, true);
    assert.equal(judgement?.exaCostMicroUsd, 0);
    assert.deepEqual(
      fixture.judge.requests.map((judged) => judged.rows.length),
      [16],
    );
    for (const judged of fixture.judge.requests) {
      assert.equal(judged.reasoningEffort, "medium");
      assert.equal(judged.model, "gpt-6-sol");
    }

    // The rescore re-checks the stored rows from the cache with no provider.
    assert.equal(rescore?.errorCategory, null);
    assert.equal(rescore?.observations.providerCalls, 0);
    assert.equal(rescore?.exaCostMicroUsd, 0);
    assert.equal(rescore?.observations.scannedCount, 16);
    // Four searches in all: the rescore and the judgement issued none.
    assert.equal(fixture.search.requests.length, 4);
  });

  it("passes the acceptance rules of the whole NYC chain through the real runner", async () => {
    const fixture = rig({ steps: [stepOf(clarifyCase), proposalStep(4)] });
    const nyc = sourcingCanaryCases.filter((item) =>
      nycChain.includes(item.id as (typeof nycChain)[number]),
    );
    const report = await runSourcingCanary(
      "execute",
      "c".repeat(40),
      { operator: "workspace-owner", project: "workflows-openai-project" },
      {
        createInvoker: async () => createInvoker(context, fixture.providers),
        now: () => new Date(0),
        preflight: async () => readyPreflight(),
        record: async () => undefined,
      },
      nyc,
    );
    assert.deepEqual(
      report.cases
        .filter((item) => !item.semanticAccepted)
        .map((item) => item.caseId),
      [],
    );
    assert.equal(report.status, "passed");
    assert(report.cases.every((item) => item.withinBounds === true));
  });

  it("proposes on the first turn when the agent does not ask, and the proposal case runs no turn", async () => {
    const fixture = rig({ steps: [proposalStep(4)] });
    const invoke = createInvoker(context, fixture.providers);
    const [clarify, proposal, scan] = await run(invoke, [
      "nyc_sdr_clarify_turn",
      "nyc_sdr_proposal_turn",
      "nyc_sdr_scan",
    ]);
    assert.equal(clarify?.observations.turnIntent, "proposal");
    assert.equal(clarify?.observations.questionCount, null);
    assert.equal(
      proposal?.observations.notApplicableReason,
      "proposal_already_made",
    );
    assert.equal(proposal?.observations.turnIntent, "proposal");
    assert.equal(proposal?.usage.inputTokens, 0);
    assert.equal(proposal?.errorCategory, null);
    assert.equal(fixture.agent.requests.length, 1);
    assert.equal(scan?.errorCategory, null);
    assert.equal(scan?.matchCount, 8);
  });

  it("holds judgement to the four batches it was reserved for", async () => {
    // A hundred and twenty people on the first variant reach the target, so the
    // scan stops there: 120 survivors exceed the 100 the bounds allow, so only
    // 100 are judged and the case is not accepted rather than quietly judging
    // a subset.
    const fixture = rig({
      perVariant: 120,
      steps: [stepOf(clarifyCase), proposalStep(4)],
    });
    const invoke = createInvoker(context, fixture.providers);
    const results = await run(invoke, nycChain);
    const judgement = results[4];
    assert.equal(judgement?.observations.survivorCount, 120);
    assert.equal(fixture.judge.requests.length, 4);
    assert.equal(judgement?.matchCount, 100);
    assert.equal(judgement?.semanticAccepted, false);
    assert.equal(judgement?.errorCategory, null);
  });

  it("records Find more as not applicable, with no call and no spend, when the plan has no variant left", async () => {
    const fixture = rig({ steps: [stepOf(clarifyCase), proposalStep(2)] });
    const invoke = createInvoker(context, fixture.providers);
    const [, , scan, findMore] = await run(invoke, nycChain.slice(0, 4));
    assert.equal(scan?.observations.stopReason, "pool_exhausted");
    assert.equal(findMore?.errorCategory, null);
    assert.equal(findMore?.observations.notApplicableReason, "pool_exhausted");
    assert.equal(findMore?.exaCostMicroUsd, 0);
    assert.equal(findMore?.matchCount, 8);
    assert.equal(fixture.search.requests.length, 2);
  });

  it("makes no call when the scan's Matches already meet the target", async () => {
    // Thirty people a variant: the first variant alone reaches the target of
    // twenty-five Matches, so the scan stops on it with a live cursor.
    const fixture = rig({
      perVariant: 30,
      steps: [stepOf(clarifyCase), proposalStep(4)],
    });
    const invoke = createInvoker(context, fixture.providers);
    const [, , scan, findMore] = await run(invoke, nycChain.slice(0, 4));
    assert.equal(scan?.observations.stopReason, "target_reached");
    assert.equal(
      findMore?.observations.notApplicableReason,
      "target_already_met",
    );
    assert.equal(findMore?.exaCostMicroUsd, 0);
    assert.equal(fixture.search.requests.length, 1);
  });

  it("dispatches nothing for a dependent case whose state was never produced", async () => {
    const fixture = rig({ steps: [] });
    const invoke = createInvoker(context, fixture.providers);
    for (const id of [
      "nyc_sdr_proposal_turn",
      "nyc_sdr_scan",
      "nyc_sdr_find_more",
      "nyc_sdr_judgement",
      "nyc_sdr_rescore",
      "sf_engineers_scan",
    ] as const) {
      const result = await invoke(id);
      assert.equal(result.errorCategory, "dependency_missing", id);
      assert.equal(result.exaCostMicroUsd, 0, id);
    }
    assert.equal(fixture.agent.requests.length, 0);
    assert.equal(fixture.search.requests.length, 0);
    assert.equal(fixture.judge.requests.length, 0);
  });
});

describe("canary invoker, SF chain", () => {
  it("answers a bundle in the same case and reports both turns as one", async () => {
    const fixture = rig({ steps: [stepOf(clarifyCase), proposalStep(3)] });
    const invoke = createInvoker(context, fixture.providers);
    const turn = await invoke("sf_engineers_turn");
    assert.equal(fixture.agent.requests.length, 2);
    assert.equal(turn.observations.turnIntent, "proposal");
    assert.equal(turn.observations.questionCount, 2);
    assert.equal(turn.observations.freeTextAnswerCount, 1);
    assert.equal(turn.observations.queryPlanVariantCount, 3);
    // The SF request's free-text sentence is its own.
    assert.match(
      fixture.agent.requests[1]!.memberMessage,
      /staffing agencies/u,
    );
    // Two turns' usage add: 100 in and 50 out each.
    assert.equal(turn.usage.inputTokens, 200);
    assert.equal(turn.usage.outputTokens, 100);
    const scan = await invoke("sf_engineers_scan");
    assert.equal(scan.errorCategory, null);
    assert.equal(scan.observations.variantCount, 2);
  });

  it("proposes in one turn when the agent does not ask", async () => {
    const fixture = rig({ steps: [proposalStep(3)] });
    const invoke = createInvoker(context, fixture.providers);
    const turn = await invoke("sf_engineers_turn");
    assert.equal(fixture.agent.requests.length, 1);
    assert.equal(turn.observations.turnIntent, "proposal");
    assert.equal(turn.observations.questionCount, null);
    assert.equal(turn.usage.inputTokens, 100);
  });

  it("keeps the two reference requests' state apart", async () => {
    const fixture = rig({ steps: [proposalStep(4)] });
    const invoke = createInvoker(context, fixture.providers);
    await invoke("sf_engineers_turn");
    const nyc = await invoke("nyc_sdr_scan");
    assert.equal(nyc.errorCategory, "dependency_missing");
  });
});

describe("canary invoker, the Exa session ledger", () => {
  it("stops a turn's case on a refused lookup and records exa_budget_exhausted", async () => {
    const lookupTwice: ScriptedStep = {
      ...stepOf(answerCase),
      lookups: [
        { numResults: 3, query: "first" },
        { numResults: 3, query: "second" },
      ],
    };
    const fixture = rig({
      lookupRows: companiesRecordedBy(answerCase),
      steps: [lookupTwice],
    });
    // The cap covers exactly one lookup.
    const invoke = createInvoker(context, fixture.providers, 7_000);
    const result = await invoke("plain_answer_turn");
    assert.equal(result.errorCategory, "credits");
    assert.equal(result.errorCode, "exa_budget_exhausted");
    assert.equal(result.exaCostMicroUsd, 7_000);
    assert.equal(result.schemaAccepted, false);
    assert.equal(result.semanticAccepted, false);
    assert.equal(fixture.lookup.requests.length, 1);
  });

  it("is one ledger for the whole session: a later case sees what an earlier one spent", async () => {
    const fixture = rig({
      lookupRows: companiesRecordedBy(answerCase),
      steps: [
        { ...stepOf(answerCase), lookups: [{ numResults: 3, query: "first" }] },
        {
          ...stepOf(answerCase),
          lookups: [{ numResults: 3, query: "second" }],
        },
      ],
    });
    const invoke = createInvoker(context, fixture.providers, 10_000);
    const first = await invoke("plain_answer_turn");
    assert.equal(first.errorCategory, null);
    const second = await invoke("vague_web_search_turn");
    assert.equal(second.errorCode, "exa_budget_exhausted");
    assert.equal(fixture.lookup.requests.length, 1);
  });

  it("fails a scan's page, makes no search and stops the run when the ledger cannot cover it", async () => {
    const fixture = rig({ steps: [stepOf(clarifyCase), proposalStep(4)] });
    // Turns spend nothing here (the fixture steps make no lookup), so a cap
    // under one search price refuses the scan's first search.
    const invoke = createInvoker(context, fixture.providers, 6_000);
    await run(invoke, ["nyc_sdr_clarify_turn", "nyc_sdr_proposal_turn"]);
    const scan = await invoke("nyc_sdr_scan");
    assert.equal(scan.errorCategory, "credits");
    assert.equal(scan.errorCode, "exa_budget_exhausted");
    assert.equal(scan.exaCostMicroUsd, 0);
    assert.equal(fixture.search.requests.length, 0);
  });

  it("stops the real runner at the refusal and calls no provider afterwards", async () => {
    const fixture = rig({ steps: [stepOf(clarifyCase), proposalStep(4)] });
    // Room for one variant of the scan, not two.
    const report = await runSourcingCanary(
      "execute",
      "c".repeat(40),
      { operator: "workspace-owner", project: "workflows-openai-project" },
      {
        createInvoker: async () =>
          createInvoker(context, fixture.providers, 7_000),
        now: () => new Date(0),
        preflight: async () => readyPreflight(),
        record: async () => undefined,
      },
      sourcingCanaryCases.filter((item) =>
        (nycChain as readonly string[]).includes(item.id),
      ),
    );
    assert.equal(report.status, "failed");
    const last = report.cases.at(-1);
    assert.equal(last?.caseId, "nyc_sdr_scan");
    assert.equal(last?.errorCode, "exa_budget_exhausted");
    assert.equal(last?.exaCostMicroUsd, 7_000);
    // One search was sent; the second was refused; nothing after the scan ran.
    assert.equal(fixture.search.requests.length, 1);
    assert.equal(fixture.judge.requests.length, 0);
    assert.equal(report.cases.length, 3);
  });
});

describe("canary invoker, a case that throws after the ledger charged it", () => {
  it("records the dollars the ledger charged, not zero, and the evidence sum matches the ledger", async () => {
    const fixture = rig({ steps: [stepOf(clarifyCase), proposalStep(4)] });
    // The search is sent and paid for (7,000 micro-dollars), then its answer
    // cannot be read: the page throws outside the search call's own guard.
    const unreadable = new Proxy([personRow(1)], {
      get(target, property, receiver) {
        if (property === "length" || property === Symbol.iterator) {
          throw new Error("synthetic unreadable answer");
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const throwing: SourcingCanaryProviders = {
      ...fixture.providers,
      exaPorts: async () => ({
        companyLookup: fixture.lookup,
        configured: true,
        peopleSearch: {
          provider: "exa",
          search: async () =>
            Object.freeze({
              dispatched: true as const,
              metadata: Object.freeze({
                costMicroUsd: 7_000,
                requestId: "synthetic-request",
                retryAfterMs: null,
              }),
              outcome: "accepted" as const,
              value: unreadable,
            }),
        },
      }),
    };
    const report = await runSourcingCanary(
      "execute",
      "c".repeat(40),
      { operator: "workspace-owner", project: "workflows-openai-project" },
      {
        createInvoker: async () => createInvoker(context, throwing),
        now: () => new Date(0),
        preflight: async () => readyPreflight(),
        record: async () => undefined,
      },
      sourcingCanaryCases.filter((item) =>
        (nycChain as readonly string[]).includes(item.id),
      ),
    );
    assert.equal(report.status, "failed");
    const thrown = report.cases.at(-1);
    assert.equal(thrown?.caseId, "nyc_sdr_scan");
    assert.equal(thrown?.errorCategory, "provider_failure");
    assert.equal(thrown?.exaCostMicroUsd, 7_000);
    assert.equal(thrown?.usage.status, "unknown");
    assert.doesNotMatch(JSON.stringify(thrown), /unreadable/u);
    // The evidence's sum is what the ledger holds.
    const evidence = JSON.parse(evidenceContents(report, undefined)) as {
      exaSpend: { spentMicroUsd: number };
    };
    assert.equal(evidence.exaSpend.spentMicroUsd, 7_000);
  });
});

describe("canary invoker, failed turns", () => {
  it("records the application's closed detail for a refused answer, never the ids", async () => {
    const refused = evaluationCase("ungrounded_company_id_refused");
    const fixture = rig({ steps: [stepOf(refused), stepOf(refused)] });
    const invoke = createInvoker(context, fixture.providers);
    const result = await invoke("nyc_sdr_clarify_turn");
    assert.equal(result.errorCategory, "invalid_output");
    assert.equal(result.errorCode, "sourcing_chat_output_invalid");
    assert.equal(result.schemaAccepted, false);
    assert.equal(result.observations.turnIntent, null);
    assert(
      typeof result.ungroundedCompanyIdCount === "number" ||
        result.ungroundedCompanyIdCount === null,
    );
    assert.doesNotMatch(JSON.stringify(result), /synthetic-company-\d{4}/u);
  });

  it("names a thrown adapter's closed error code and no reason", async () => {
    const throwing = rig({ steps: [] });
    const invoke = createInvoker(context, {
      ...throwing.providers,
      chatAgent: async () => ({
        respond: async () => {
          throw new Error("synthetic adapter failure with a sentence");
        },
      }),
    });
    const result = await invoke("plain_answer_turn");
    assert.equal(result.errorCategory, "provider_failure");
    assert.equal(result.errorCode, "provider_unknown_failure");
    assert.equal(result.failureReason, null);
    assert.doesNotMatch(JSON.stringify(result), /sentence/u);
  });

  it("carries no failure detail for a turn that succeeded", async () => {
    const fixture = rig({ steps: [stepOf(clarifyCase)] });
    const invoke = createInvoker(context, fixture.providers);
    const result = await invoke("nyc_sdr_clarify_turn");
    assert.equal(result.errorCode, null);
    assert.deepEqual(result.failureIssues, []);
    assert.equal(result.failureReason, null);
    assert.equal(result.ungroundedCompanyIdCount, null);
  });

  it("leaves a failed turn's usage unknown when no response ever crossed the wire", async () => {
    const fixture = rig({ steps: [] });
    const invoke = createInvoker(context, fixture.providers);
    const result = await invoke("plain_answer_turn");
    assert.equal(result.errorCategory !== null, true);
    assert.equal(result.usage.status, "unknown");
  });
});

describe("canary invoker, without an Exa key", () => {
  it("offers the model no tool and reaches no provider", async () => {
    const fixture = rig({ steps: [stepOf(clarifyCase)] });
    const invoke = createInvoker(context, {
      ...fixture.providers,
      exaPorts: async () => ({
        companyLookup: unavailableSourcingCompanyLookup,
        configured: false,
        peopleSearch: fixture.search,
      }),
    });
    const result = await invoke("nyc_sdr_clarify_turn");
    assert.equal(result.errorCategory, null);
    assert.equal(fixture.agent.requests[0]?.tools, null);
    assert.equal(result.exaCostMicroUsd, 0);
  });
});
