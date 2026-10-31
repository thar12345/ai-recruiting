import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingResolve,
  type SourcingChatAgentOutcome,
  type SourcingChatAgentPort,
  type SourcingChatAgentRequest,
  type SourcingPeoplePreviewPort,
  type SourcingRunSearchPort,
  type SourcingRunSearchRequest,
} from "@provena/application";
import { FakeSourcingProfileJudge } from "@provena/testkit";

import {
  runSourcingCanary,
  sourcingCanaryCases,
  type SourcingCanaryCaseId,
  type SourcingCanaryInvocation,
} from "./sourcing-canary-core.js";
import {
  createInvoker,
  type SourcingCanaryProviders,
} from "./sourcing-canary.js";
import type { SourcingCanaryContext } from "./sourcing-canary-system.js";

/**
 * The canary's own case logic, end to end, against fakes: dependent state
 * between cases, the answered question bundle, the estimate tool, a paged scan
 * with company facts, a rescore from the cache and a judgement pass over the
 * scan's survivors. No provider is reached: every port below is a fake, and
 * the company-facts clock is virtual so the shared gate's pacing costs nothing.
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
  version: 12,
});

const context: SourcingCanaryContext = Object.freeze({
  crustApiKey: "synthetic-crust-key",
  openAiApiKey: "synthetic-openai-key",
  profileJudgementPrompt: promptRow("sourcing_profile_judgement"),
  turnPrompt: promptRow("sourcing_chat_turn"),
});

const questionBundle = [
  {
    defaultOptionId: "bay-area",
    id: "sf-radius",
    options: [
      { id: "bay-area", label: "Bay Area (wider)" },
      { id: "sf-city", label: "San Francisco city only" },
    ],
    prompt: 'Should "SF" cover the wider Bay Area, or just San Francisco city?',
  },
  {
    defaultOptionId: "today",
    id: "growth-window",
    options: [
      { id: "while-there", label: "While they worked there" },
      { id: "today", label: "Today" },
    ],
    prompt:
      "Should high-growth be measured by growth while that person worked there, or today?",
  },
  {
    defaultOptionId: "5-years",
    id: "tenure-cap",
    options: [
      { id: "3-years", label: "3 years" },
      { id: "4-years", label: "4 years" },
      { id: "5-years", label: "5 years" },
    ],
    prompt: 'How long counts as "stuck too long" in one role?',
  },
] as const;

const definition = {
  id: "high-growth",
  kind: "company_class" as const,
  name: "High-growth",
  predicate: {
    foundedAfter: null,
    measured: "today" as const,
    minHeadcountGrowthPctPerYear: 20,
    minTotalRaisedUsd: 20_000_000,
    notAcquired: true,
    notPublic: true,
  },
};

function checklistSpec(titleValue: string) {
  return {
    definitions: [definition],
    filters: [
      {
        companyIds: null,
        field: "current_title" as const,
        max: null,
        min: null,
        mode: "include" as const,
        origin: "agent" as const,
        radiusKm: null,
        values: [titleValue],
      },
      // The reference requests name a place; the NYC acceptance requires it
      // to stay in the pool rather than become a profile judgement.
      {
        companyIds: null,
        field: "person_city" as const,
        max: null,
        min: null,
        mode: "include" as const,
        origin: "agent" as const,
        radiusKm: null,
        values: ["Synthetic City"],
      },
    ],
    kind: "checklist" as const,
    notes: { answers: [], assumptions: [] },
    ranking: [],
    requirements: [
      {
        allowance: { max: null, min: null },
        id: "high-growth-employer",
        label: "Worked at a high-growth startup",
        origin: "chosen" as const,
        rule: {
          definitionId: "high-growth",
          kind: "employer_definition" as const,
          quantifier: "any" as const,
        },
      },
      {
        allowance: { max: null, min: null },
        id: "not-too-long",
        label: "Has not stayed too long at their company",
        origin: "chosen" as const,
        rule: {
          kind: "company_tenure_months" as const,
          max: 48,
          min: null,
        },
      },
    ],
    schemaVersion: 1 as const,
    sort: "stable" as const,
  };
}

const employerId = 8_100_001;

function monthsAgo(months: number): string {
  const date = new Date();
  date.setUTCMonth(date.getUTCMonth() - months);
  return `${date.toISOString().slice(0, 10)}T00:00:00`;
}

function person(index: number, title: string, tenureMonths: number) {
  return {
    basic_profile: {
      current_title: title,
      headline: "Synthetic headline",
      location: "San Francisco, CA",
      name: `Synthetic Person ${index}`,
    },
    crustdata_person_id: `crust-synthetic-invoker-${index}`,
    education: { schools: [] },
    experience: {
      employment_details: {
        current: [
          {
            crustdata_company_id: employerId,
            end_date: null,
            name: "Synthetic Employer",
            start_date: monthsAgo(tenureMonths),
            title,
          },
        ],
        past: [],
      },
    },
    professional_network: {},
    social_handles: {
      professional_network_identifier: {
        profile_url: `https://www.linkedin.com/in/synthetic-invoker-${index}`,
      },
    },
  };
}

function people(
  count: number,
  title: string,
  tenureMonths = 20,
  offset = 0,
): readonly unknown[] {
  return Array.from({ length: count }, (_, index) =>
    person(offset + index + 1, title, tenureMonths),
  );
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

function drafted(
  overrides: Partial<Extract<SourcingChatAgentOutcome, { outcome: "drafted" }>>,
): SourcingChatAgentOutcome {
  return Object.freeze({
    assumptions: Object.freeze([]),
    costMinor: 0,
    inputTokenCount: 1_000,
    outcome: "drafted" as const,
    outputTokenCount: 200,
    questions: null,
    reply: "A synthetic reply.",
    spec: null,
    ...overrides,
  }) as SourcingChatAgentOutcome;
}

/** A provider that serves page `n` for cursor `cursor-n` (page one for none),
 * as the real provider does, so a scan walks the pages in order. */
class PagedSearch implements SourcingRunSearchPort {
  readonly provider = "crust" as const;
  readonly requests: SourcingRunSearchRequest[] = [];
  readonly #pages: readonly (readonly unknown[])[];

  constructor(pages: readonly (readonly unknown[])[]) {
    this.#pages = pages;
  }

  search: SourcingRunSearchPort["search"] = async (request) => {
    this.requests.push(request);
    const cursor = request.cursor ?? null;
    const index = cursor === null ? 0 : Number(cursor.split("-")[1]);
    const last = index >= this.#pages.length - 1;
    return Object.freeze({
      cursorState: last
        ? ("provider_exhausted" as const)
        : ("more_available" as const),
      dispatched: true as const,
      metadata: Object.freeze({ creditsUsedMilli: 3_000 }),
      nextCursor: last ? null : `cursor-${index + 1}`,
      outcome: "accepted" as const,
      profiles: this.#pages[index] ?? [],
      totalCount: 500,
    });
  };
}

interface AgentScript {
  readonly requests: SourcingChatAgentRequest[];
  readonly agent: SourcingChatAgentPort;
}

/** An agent that asks the bundle for a first message and, once it is
 * answered, estimates and saves the checklist -- or, when `askFirst` is
 * false, saves the checklist straight away. */
function scriptedAgent(options: {
  readonly askFirst: boolean;
  readonly title: string;
}): AgentScript {
  const requests: SourcingChatAgentRequest[] = [];
  const agent: SourcingChatAgentPort = {
    respond: async (request) => {
      requests.push(request);
      if (request.answers === null && options.askFirst) {
        return drafted({ questions: questionBundle });
      }
      const spec = checklistSpec(options.title);
      if (request.tools !== null) {
        await request.tools.executeRound([
          Object.freeze({
            callId: "estimate-1",
            name: "estimate_checklist",
            rawArguments: JSON.stringify({ spec }),
          }),
        ]);
      }
      return drafted({ spec });
    },
  };
  return { agent, requests };
}

interface Rig {
  readonly agent: AgentScript;
  readonly judge: FakeSourcingProfileJudge;
  readonly previewLimits: number[];
  readonly providers: SourcingCanaryProviders;
  readonly search: PagedSearch;
  readonly snapshotBatches: string[][];
}

function rig(options: {
  readonly askFirst: boolean;
  /** Provider pages of `perPage` people each; the last carries no cursor. */
  readonly pages?: number;
  readonly pageCount?: number;
  /** Months at the employer, for every page or per zero-based page index. */
  readonly tenureMonths?: number | ((page: number) => number);
  readonly title: string;
}): Rig {
  const agent = scriptedAgent(options);
  const previewLimits: number[] = [];
  const snapshotBatches: string[][] = [];
  const preview: SourcingPeoplePreviewPort = Object.freeze({
    previewPeople: async (
      request: Parameters<SourcingPeoplePreviewPort["previewPeople"]>[0],
    ) => {
      previewLimits.push(request.limit);
      return Object.freeze({
        creditsUsedMilli: 3_000,
        dispatched: true as const,
        outcome: "accepted" as const,
        profiles: people(4, options.title),
        remarks: Object.freeze([]),
        totalCount: 4,
        totalCountRelation: null,
      });
    },
    provider: "crust" as const,
  });
  const pageTotal = options.pages ?? 1;
  const perPage = options.pageCount ?? 40;
  const tenureOf = (page: number): number =>
    typeof options.tenureMonths === "function"
      ? options.tenureMonths(page)
      : (options.tenureMonths ?? 20);
  const search = new PagedSearch(
    Array.from({ length: pageTotal }, (_, page) =>
      people(perPage, options.title, tenureOf(page), page * perPage),
    ),
  );
  const judge = new FakeSourcingProfileJudge("succeeded", () => "met");
  const clock = fakeClock();
  const providers: SourcingCanaryProviders = {
    chatAgent: async () => agent.agent,
    chatTools: async () =>
      Object.freeze({
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview,
        resolve: unavailableSourcingResolve,
      }),
    companyFactsClock: clock,
    companyFactsProvider: async () =>
      Object.freeze({
        enrich: async () => Object.freeze({ creditsUsedMilli: 0, results: [] }),
        searchByIds: async (ids: readonly string[]) => {
          snapshotBatches.push([...ids]);
          return Object.freeze({
            creditsUsedMilli: ids.length * 30,
            results: ids.map((id) =>
              Object.freeze({
                acquisitionStatus: null,
                growthPctTwelveMonthToday: 25,
                headcountTotal: null,
                ipoOn: null,
                lastFundraiseOn: null,
                lastRoundType: null,
                name: null,
                provider: "crust" as const,
                providerCompanyId: id,
                totalInvestmentUsd: 30_000_000,
                yearFounded: 2015,
              }),
            ),
          });
        },
      }),
    profileJudge: async () => judge,
    runSearch: async () => search,
  };
  return { agent, judge, previewLimits, providers, search, snapshotBatches };
}

async function run(
  invoke: (caseId: SourcingCanaryCaseId) => Promise<SourcingCanaryInvocation>,
  ids: readonly SourcingCanaryCaseId[],
): Promise<readonly SourcingCanaryInvocation[]> {
  const results: SourcingCanaryInvocation[] = [];
  for (const id of ids) results.push(await invoke(id));
  return results;
}

const sfChain = [
  "sf_engineers_questions_turn",
  "sf_engineers_answered_turn",
  "sf_engineers_scan",
  "sf_engineers_rescore",
] as const;

describe("canary invoker, SF chain", () => {
  it("asks a bundle, answers it by policy, estimates, scans and rescores from the cache", async () => {
    const fixture = rig({ askFirst: true, title: "Software Engineer" });
    const invoke = createInvoker(context, fixture.providers);
    const [questions, answered, scan, rescore] = await run(invoke, sfChain);

    // Turn one: a bundle and no saved spec.
    assert.equal(questions?.errorCategory, null);
    assert.equal(questions?.observations.questionCount, 3);
    assert.equal(questions?.observations.specKind, "none");
    assert.equal(questions?.model, "gpt-6-sol");

    // Turn two: the deterministic policy answered every question by rule,
    // the bundle sat in recentTurns, and the estimate tool ran.
    const second = fixture.agent.requests[1]!;
    assert.deepEqual(
      second.answers?.map((answer) => [answer.questionId, answer.label]),
      [
        ["sf-radius", "Bay Area (wider)"],
        ["growth-window", "While they worked there"],
        ["tenure-cap", "4 years"],
      ],
    );
    assert.equal(second.recentTurns[0]?.questions?.length, 3);
    assert.match(second.memberMessage, /Should "SF" cover the wider Bay Area/u);
    assert.equal(answered?.observations.questionCount, 3);
    assert.equal(answered?.observations.defaultedQuestionCount, 0);
    assert.equal(answered?.observations.specKind, "checklist");
    assert.equal(answered?.observations.definitionRequirement, true);
    assert.equal(answered?.toolCounts["estimate_checklist"], 1);
    // The estimate sampled through the preview port with its own 100-person
    // page, which is how it is told apart from `preview_people`.
    assert.deepEqual(fixture.previewLimits, [100]);
    // The sample's 3 credits plus the snapshot it needed: the company-facts
    // spend is part of the turn's total.
    assert.equal(answered?.crustCreditsUsed, 3.03);

    // The scan: every synthetic person matches, so it stops on its target,
    // inside the run's 30-credit cap, reusing the snapshot the estimate cached.
    assert.equal(scan?.errorCategory, null);
    assert.equal(scan?.observations.stopReason, "target_reached");
    assert.equal(scan?.matchCount, 40);
    assert.equal(scan?.observations.scannedCount, 40);
    assert.equal(scan?.observations.pageCount, 1);
    assert(scan!.crustCreditsUsed <= 30);
    assert.equal(
      fixture.snapshotBatches.length,
      1,
      "the scan reused the snapshot the estimate cached",
    );

    // The rescore re-checked all forty people with no provider call at all.
    assert.equal(rescore?.errorCategory, null);
    assert.equal(rescore?.observations.providerCalls, 0);
    assert.equal(rescore?.crustCreditsUsed, 0);
    assert.equal(rescore?.observations.scannedCount, 40);
    assert.deepEqual(rescore?.observations.bandHistogram, { match: 40 });
    assert.equal(fixture.search.requests.length, 1);
  });

  it("passes the acceptance rules of every SF case through the real runner", async () => {
    const fixture = rig({ askFirst: true, title: "Software Engineer" });
    const cases = sourcingCanaryCases.filter((item) =>
      (sfChain as readonly SourcingCanaryCaseId[]).includes(item.id),
    );
    const recorded: string[] = [];
    const report = await runSourcingCanary(
      "execute",
      "c".repeat(40),
      { operator: "workspace-owner", project: "workflows-openai-project" },
      {
        createInvoker: async () => createInvoker(context, fixture.providers),
        now: () => new Date(),
        preflight: async () => ({
          backlogCount: 0,
          commit: "c".repeat(40),
          commitMatches: true,
          context: Object.freeze({}),
          crustCredentialVerified: true,
          openAiCredentialVerified: true,
          pinnedModels: ["gpt-6-sol"],
          priorExecution: false,
          promptsVerified: true,
          targetVerified: true,
        }),
        record: async (value) => {
          recorded.push(JSON.stringify(value));
        },
      },
      cases,
    );
    assert.equal(report.status, "passed");
    assert.deepEqual(
      report.cases.map((item) => [item.caseId, item.semanticAccepted]),
      sfChain.map((id) => [id, true]),
    );
    // Cost is priced from the model each turn dispatched, at sol's rates.
    assert(report.cases[0]!.estimatedCostUsd! > 0);
    // Metadata only: nothing the agent or a profile said reaches the evidence.
    for (const serialized of recorded) {
      assert(!serialized.includes("Synthetic Person"));
      assert(!serialized.includes("Synthetic Employer"));
      assert(!serialized.includes('SF\\" cover'));
    }
  });

  it("dispatches nothing for a dependent case whose state was never produced", async () => {
    const fixture = rig({ askFirst: true, title: "Software Engineer" });
    const invoke = createInvoker(context, fixture.providers);
    for (const id of [
      "sf_engineers_answered_turn",
      "sf_engineers_scan",
      "sf_engineers_rescore",
      "nyc_sdr_scan",
      "nyc_sdr_find_more",
      "nyc_sdr_judgement",
    ] as const) {
      const result = await invoke(id);
      assert.equal(result.errorCategory, "dependency_missing", id);
      assert.equal(result.schemaAccepted, false);
    }
    assert.equal(fixture.agent.requests.length, 0);
    assert.equal(fixture.search.requests.length, 0);
  });

  it("follows up on a checklist saved without questions by asking for the estimate", async () => {
    // The agent saves a checklist straight away, so no bundle exists to answer:
    // the second turn edits that saved version and asks for the estimate.
    const fixture = rig({ askFirst: false, title: "Software Engineer" });
    const invoke = createInvoker(context, fixture.providers);
    const questions = await invoke("sf_engineers_questions_turn");
    assert.equal(questions.observations.specKind, "checklist");
    assert.equal(questions.observations.questionCount, null);
    const answered = await invoke("sf_engineers_answered_turn");
    assert.equal(answered.errorCategory, null);
    assert.equal(answered.observations.questionCount, 0);
    const followUp = fixture.agent.requests.at(-1)!;
    assert.notEqual(followUp.baseSpec, null);
    assert.equal(followUp.recentTurns.length, 1);
    assert.equal(followUp.recentTurns[0]!.questions, null);
    const scan = await invoke("sf_engineers_scan");
    assert.equal(scan.errorCategory, null);
  });
});

const nycChain = [
  "nyc_sdr_turn",
  "nyc_sdr_scan",
  "nyc_sdr_find_more",
  "nyc_sdr_judgement",
] as const;

describe("canary invoker, NYC chain", () => {
  it("saves a checklist in one turn when the agent does not ask, scans and judges every survivor", async () => {
    const fixture = rig({
      askFirst: false,
      pageCount: 30,
      title: "Sales Development Representative",
    });
    const invoke = createInvoker(context, fixture.providers);
    const [turn, scan, findMore, judgement] = await run(invoke, nycChain);

    assert.equal(turn?.observations.specKind, "checklist");
    assert.equal(turn?.observations.definitionRequirement, true);
    assert.equal(turn?.observations.questionCount, null);
    assert.equal(fixture.agent.requests.length, 1);

    assert.equal(scan?.observations.stopReason, "target_reached");
    assert.equal(scan?.matchCount, 30);

    // The provider had only that one short page, so there is nothing to
    // continue: recorded as not applicable, with no provider call.
    assert.equal(findMore?.errorCategory, null);
    assert.equal(findMore?.observations.notApplicableReason, "no_cursor");
    assert.equal(findMore?.crustCreditsUsed, 0);
    assert.equal(findMore?.matchCount, 30);
    assert.equal(fixture.search.requests.length, 1);

    // Every survivor of the scan went to the judge, in batches of 25, as a
    // checklist run with the prompt row's own reasoning effort and the
    // judgement requirement the case adds.
    assert.equal(judgement?.errorCategory, null);
    assert.equal(judgement?.schemaAccepted, true);
    assert.equal(judgement?.semanticAccepted, true);
    assert.equal(judgement?.matchCount, 30);
    assert.equal(judgement?.model, "gpt-6-sol");
    assert.equal(fixture.judge.requests.length, 2);
    assert.deepEqual(
      fixture.judge.requests.map((request) => request.rows.length),
      [25, 5],
    );
    for (const request of fixture.judge.requests) {
      assert.equal(request.reasoningEffort, "medium");
      assert.equal(request.model, "gpt-6-sol");
      assert.deepEqual(
        request.criteria.map((criterion) => criterion.role),
        ["requirement"],
      );
    }
    assert.deepEqual(judgement?.observations.bandHistogram, { match: 30 });
    assert.deepEqual(judgement?.tierHistogram, { "1": 30 });
    assert.equal(judgement?.usage.inputTokens, 20);
    assert.equal(judgement?.usage.outputTokens, 20);
    assert.equal(judgement?.crustCreditsUsed, 0);
  });

  it("answers a bundle in the same case and reports both turns as one", async () => {
    const fixture = rig({
      askFirst: true,
      pageCount: 30,
      title: "Sales Development Representative",
    });
    const invoke = createInvoker(context, fixture.providers);
    const turn = await invoke("nyc_sdr_turn");
    assert.equal(fixture.agent.requests.length, 2);
    // The NYC request is answered "today", which reproduces the reference
    // method (plan section 5.3); the SF request above is answered "while
    // there".
    assert.deepEqual(
      fixture.agent.requests[1]!.answers?.map((answer) => [
        answer.questionId,
        answer.label,
      ]),
      [
        ["sf-radius", "Bay Area (wider)"],
        ["growth-window", "Today"],
        ["tenure-cap", "4 years"],
      ],
    );
    assert.equal(turn.observations.questionCount, 3);
    assert.equal(turn.observations.defaultedQuestionCount, 0);
    assert.equal(turn.observations.specKind, "checklist");
    // Two turns' usage add: 1,000 in and 200 out each.
    assert.equal(turn.usage.inputTokens, 2_000);
    assert.equal(turn.usage.outputTokens, 400);
    assert.equal(turn.toolCounts["estimate_checklist"], 1);
  });

  it("holds judgement to the four batches it was reserved for", async () => {
    // Fifty months at the company is two past the 48-month cap: every person
    // is a near-miss, so no page reaches the Match target and three full pages
    // of survivors are scanned.
    const fixture = rig({
      askFirst: false,
      pageCount: 100,
      pages: 3,
      tenureMonths: 50,
      title: "Sales Development Representative",
    });
    const invoke = createInvoker(context, fixture.providers);
    await invoke("nyc_sdr_turn");
    const scan = await invoke("nyc_sdr_scan");
    assert.equal(scan.matchCount, 0);
    assert.equal(scan.observations.nearMissCount, 300);
    const judgement = await invoke("nyc_sdr_judgement");
    // 300 survivors exceed the 100 the bounds allow: only 100 are judged, and
    // the case is not accepted rather than quietly judging a subset.
    assert.equal(fixture.judge.requests.length, 4);
    assert.equal(judgement.matchCount, 100);
    assert.equal(judgement.semanticAccepted, false);
    assert.equal(judgement.errorCategory, null);
  });
});

describe("canary invoker, NYC find more", () => {
  // Ten pages of people the checklist hides (eighty months against a
  // forty-eight-month cap), then people it matches: the shape of a pool whose
  // Matches sit deeper than one 30-credit run reaches, which is exactly what
  // "Find more" is for.
  const deepMatches = {
    askFirst: false,
    pageCount: 100,
    pages: 30,
    tenureMonths: (page: number) => (page < 10 ? 80 : 20),
    title: "Sales Development Representative",
  } as const;

  it("continues the scan from its cursor with a fresh cap, carries its rows and judges the lineage tip", async () => {
    const fixture = rig(deepMatches);
    const invoke = createInvoker(context, fixture.providers);
    const [turn, scan, findMore, judgement] = await run(invoke, nycChain);
    assert.equal(turn?.errorCategory, null);

    // The scan alone: ten full pages spend the canary's 30-credit run cap
    // and the next claim is refused on credits, before the forty-page cap
    // could apply. No Match found.
    assert.equal(scan?.errorCategory, null);
    assert.equal(scan?.observations.stopReason, "credit_cap");
    assert.equal(scan?.observations.pageCount, 10);
    assert.equal(scan?.matchCount, 0);
    assert.equal(scan?.observations.hiddenCount, 1_000);
    assert(scan!.crustCreditsUsed <= 30);

    // The continuation resumed from the scan's own stored cursor and asked
    // for one more page before its lineage reached the target: eleven
    // searches in all, the tenth being the scan's last.
    assert.equal(fixture.search.requests.length, 11);
    assert.equal(fixture.search.requests[9]?.cursor, "cursor-9");
    assert.equal(fixture.search.requests[10]?.cursor, "cursor-10");
    assert.equal(findMore?.errorCategory, null);
    assert.equal(findMore?.observations.notApplicableReason, null);
    assert.equal(findMore?.observations.stopReason, "target_reached");
    // Its own pages, scans and spend: the parent's ten pages are carried, not
    // counted again, and a fresh 30-credit cap held.
    assert.equal(findMore?.observations.carriedCount, 1_000);
    assert.equal(findMore?.observations.pageCount, 1);
    assert.equal(findMore?.observations.scannedCount, 100);
    assert.equal(findMore?.crustCreditsUsed, 3);
    assert.equal(findMore?.observations.companyCreditsUsed, 0);
    assert(findMore!.crustCreditsUsed <= 30);
    // The lineage's bands: the carried hidden rows and the new Matches.
    assert.equal(findMore?.matchCount, 100);
    assert.deepEqual(findMore?.observations.bandHistogram, {
      hidden: 1_000,
      match: 100,
      near_miss: 0,
    });
    assert.equal(findMore?.observations.hiddenCount, 1_000);
    assert.equal(findMore?.observations.nearMissCount, 0);

    // The judgement case read the lineage tip: its hundred survivors, not the
    // scan's thousand hidden rows, went to the judge.
    assert.equal(judgement?.errorCategory, null);
    assert.equal(judgement?.observations.survivorCount, 100);
    assert.equal(judgement?.observations.judgedCount, 100);
    assert.equal(judgement?.observations.scannedCount, 1_100);
    assert.deepEqual(
      fixture.judge.requests.map((request) => request.rows.length),
      [25, 25, 25, 25],
    );
  });

  it("passes the acceptance rules of the whole NYC chain through the real runner", async () => {
    const fixture = rig(deepMatches);
    const cases = sourcingCanaryCases.filter((item) =>
      (nycChain as readonly SourcingCanaryCaseId[]).includes(item.id),
    );
    const recorded: string[] = [];
    const report = await runSourcingCanary(
      "execute",
      "c".repeat(40),
      { operator: "workspace-owner", project: "workflows-openai-project" },
      {
        createInvoker: async () => createInvoker(context, fixture.providers),
        now: () => new Date(),
        preflight: async () => ({
          backlogCount: 0,
          commit: "c".repeat(40),
          commitMatches: true,
          context: Object.freeze({}),
          crustCredentialVerified: true,
          openAiCredentialVerified: true,
          pinnedModels: ["gpt-6-sol"],
          priorExecution: false,
          promptsVerified: true,
          targetVerified: true,
        }),
        record: async (value) => {
          recorded.push(JSON.stringify(value));
        },
      },
      cases,
    );
    assert.equal(report.status, "passed");
    assert.deepEqual(
      report.cases.map((item) => [item.caseId, item.semanticAccepted]),
      nycChain.map((id) => [id, true]),
    );
    for (const serialized of recorded) {
      assert(!serialized.includes("Synthetic Person"));
      assert(!serialized.includes("Synthetic Employer"));
    }
  });

  it("records the case as not applicable when the pool is exhausted, spends nothing and lets the run continue", async () => {
    // A single short page of people the checklist hides: nothing matches and
    // the provider has nothing more to give.
    const fixture = rig({
      askFirst: false,
      pageCount: 10,
      tenureMonths: 80,
      title: "Sales Development Representative",
    });
    const cases = sourcingCanaryCases.filter((item) =>
      (nycChain as readonly SourcingCanaryCaseId[]).includes(item.id),
    );
    const report = await runSourcingCanary(
      "execute",
      "c".repeat(40),
      { operator: "workspace-owner", project: "workflows-openai-project" },
      {
        createInvoker: async () => createInvoker(context, fixture.providers),
        now: () => new Date(),
        preflight: async () => ({
          backlogCount: 0,
          commit: "c".repeat(40),
          commitMatches: true,
          context: Object.freeze({}),
          crustCredentialVerified: true,
          openAiCredentialVerified: true,
          pinnedModels: ["gpt-6-sol"],
          priorExecution: false,
          promptsVerified: true,
          targetVerified: true,
        }),
        record: async () => undefined,
      },
      cases,
    );
    const findMore = report.cases.find(
      (item) => item.caseId === "nyc_sdr_find_more",
    );
    assert.equal(findMore?.skipped, false);
    assert.equal(findMore?.errorCategory, null);
    assert.equal(findMore?.observations.notApplicableReason, "pool_exhausted");
    assert.equal(findMore?.observations.stopReason, "pool_exhausted");
    assert.equal(findMore?.observations.pageCount, 0);
    assert.equal(findMore?.crustCreditsUsed, 0);
    assert.equal(findMore?.matchCount, 0);
    // Only the scan's own single search: the continuation made no call.
    assert.equal(fixture.search.requests.length, 1);
    // The twenty-Match criterion cannot be met, and says so...
    assert.equal(findMore?.semanticAccepted, false);
    assert.equal(report.status, "failed");
    // ...but the run did not stop: the judgement case ran after it.
    assert.deepEqual(
      report.cases.map((item) => item.caseId),
      nycChain,
    );
    assert(!report.cases.some((item) => item.skipped));
  });

  it("makes no call when the scan's Matches already meet the target", async () => {
    // Two full pages of Matches: the scan stops on its target after one page
    // with a live cursor, so the continuation is allowed but has nothing to add.
    const fixture = rig({
      askFirst: false,
      pageCount: 100,
      pages: 2,
      title: "Sales Development Representative",
    });
    const invoke = createInvoker(context, fixture.providers);
    const [, scan, findMore] = await run(invoke, nycChain);
    assert.equal(scan?.observations.stopReason, "target_reached");
    assert.equal(scan?.matchCount, 100);
    assert.equal(
      findMore?.observations.notApplicableReason,
      "target_already_met",
    );
    assert.equal(findMore?.crustCreditsUsed, 0);
    assert.equal(findMore?.matchCount, 100);
    assert.equal(fixture.search.requests.length, 1);
  });
});

describe("canary invoker, F4-F13 cases", () => {
  it("sends production's request: schema version 5, the prompt row's effort, and no estimate tool", async () => {
    const fixture = rig({ askFirst: false, title: "Software Engineer" });
    const invoke = createInvoker(context, fixture.providers);
    const legacy = await invoke("vague_resolve");
    assert.equal(legacy.errorCategory, null);
    const legacyRequest = fixture.agent.requests[0]!;
    assert.equal(legacyRequest.schemaVersion, 5);
    assert.equal(legacyRequest.reasoningEffort, "medium");
    assert.equal(legacyRequest.model, "gpt-6-sol");
    assert(
      !legacyRequest.tools?.definitions.some(
        (definition) => definition.name === "estimate_checklist",
      ),
      "an F4-F13 case keeps the tool set it was reviewed with",
    );
    assert.equal(legacy.model, "gpt-6-sol");

    await invoke("sf_engineers_questions_turn");
    const checklistRequest = fixture.agent.requests[1]!;
    assert.equal(checklistRequest.schemaVersion, 5);
    assert(
      checklistRequest.tools?.definitions.some(
        (definition) => definition.name === "estimate_checklist",
      ),
      "a checklist case offers the full production tool set",
    );
  });

  it("judges run_100_with_judgement on the prompt row's own model and effort, as a legacy run", async () => {
    const fixture = rig({ askFirst: false, title: "Account Executive" });
    const invoke = createInvoker(context, {
      ...fixture.providers,
      runSearch: async () => {
        const { FakeSourcingRunSearch } = await import("@provena/testkit");
        return new FakeSourcingRunSearch("accepted", 3_000);
      },
    });
    const result = await invoke("run_100_with_judgement");
    assert.equal(result.errorCategory, null);
    assert.equal(result.model, "gpt-6-sol");
    assert.equal(fixture.judge.requests.length, 1);
    const request = fixture.judge.requests[0]!;
    assert.equal(request.reasoningEffort, "medium");
    assert.deepEqual(
      request.criteria.map((criterion) => criterion.role),
      ["preference"],
    );
    assert.equal(result.crustCreditsUsed, 3);
  });
});

describe("canary invoker, turn observations (S7 attempt 4)", () => {
  const legacyTurnCases = [
    "simple_turn",
    "vague_resolve",
    "vague_explore_values",
    "vague_find_companies",
    "vague_web_search",
    "vague_preview_people",
    "zero_result_repair",
  ] as const;

  it("records the spec kind, question count, definition requirement and repair flag for every legacy turn case", async () => {
    const fixture = rig({ askFirst: false, title: "Software Engineer" });
    const invoke = createInvoker(context, fixture.providers);
    for (const id of legacyTurnCases) {
      const result = await invoke(id);
      assert.equal(result.errorCategory, null, id);
      assert.equal(result.observations.specKind, "checklist", id);
      assert.equal(result.observations.questionCount, null, id);
      assert.equal(result.observations.definitionRequirement, true, id);
      assert.equal(result.observations.repairRoundUsed, false, id);
    }
  });

  it("records a question bundle as none-with-questions and a repair round as used", async () => {
    const fixture = rig({ askFirst: true, title: "Software Engineer" });
    const providers: SourcingCanaryProviders = {
      ...fixture.providers,
      chatAgent: async () => ({
        respond: async () =>
          ({
            ...(drafted({ questions: questionBundle }) as object),
            repairRoundUsed: true,
          }) as SourcingChatAgentOutcome,
      }),
    };
    const result = await createInvoker(context, providers)("simple_turn");
    assert.equal(result.observations.specKind, "none");
    assert.equal(result.observations.questionCount, 3);
    assert.equal(result.observations.definitionRequirement, null);
    assert.equal(result.observations.repairRoundUsed, true);
  });

  it("carries the repair flag out of a two-turn case", async () => {
    const fixture = rig({
      askFirst: true,
      title: "Sales Development Representative",
    });
    const providers: SourcingCanaryProviders = {
      ...fixture.providers,
      chatAgent: async () => ({
        respond: async (request) =>
          request.answers === null
            ? ({
                ...(drafted({ questions: questionBundle }) as object),
                repairRoundUsed: true,
              } as SourcingChatAgentOutcome)
            : drafted({
                spec: checklistSpec("Sales Development Representative"),
              }),
      }),
    };
    const result = await createInvoker(context, providers)("nyc_sdr_turn");
    assert.equal(result.observations.repairRoundUsed, true);
    assert.equal(result.observations.specKind, "checklist");
  });

  it("records a turn the application rejected as a spec-less turn, with the usage the wire reported", async () => {
    const fixture = rig({ askFirst: false, title: "Software Engineer" });
    const providers: SourcingCanaryProviders = {
      ...fixture.providers,
      chatAgent: async (_apiKey, _onRound, onWire) => ({
        respond: async () => {
          // Two billed responses, then an answer the use case refuses.
          for (const usage of [
            { input_tokens: 1_200, output_tokens: 300 },
            { input_tokens: 2_400, output_tokens: 700 },
          ]) {
            onWire?.({ request: {}, response: { usage } });
          }
          return drafted({ spec: { not: "a valid spec" } });
        },
      }),
    };
    const result = await createInvoker(context, providers)("vague_resolve");
    assert.equal(result.errorCategory, "invalid_output");
    assert.equal(result.observations.specKind, "none");
    assert.equal(result.usage.status, "reported");
    assert.equal(result.usage.inputTokens, 3_600);
    assert.equal(result.usage.outputTokens, 1_000);
  });

  it("leaves a failed turn's usage unknown when no response ever crossed the wire", async () => {
    const fixture = rig({ askFirst: false, title: "Software Engineer" });
    const providers: SourcingCanaryProviders = {
      ...fixture.providers,
      chatAgent: async () => ({
        respond: async () => drafted({ spec: { not: "a valid spec" } }),
      }),
    };
    const result = await createInvoker(context, providers)("vague_resolve");
    assert.equal(result.usage.status, "unknown");
    assert.equal(result.usage.inputTokens, 0);
  });
});

describe("canary invoker, failed turns", () => {
  /** An agent whose answer the real turn use case then refuses. */
  function refusingAgent(
    outcome: (request: SourcingChatAgentRequest) => SourcingChatAgentOutcome,
  ): SourcingCanaryProviders {
    const fixture = rig({ askFirst: false, title: "Software Engineer" });
    return {
      ...fixture.providers,
      chatAgent: async () => ({ respond: async (request) => outcome(request) }),
    };
  }

  const syntheticSecrets = [
    "Synthetic Leak Corp",
    "synthetic-model-reply",
    "SyntheticMemberSecret",
  ];

  it("records the application's closed detail for an adapter's own output-invalid refusal", async () => {
    const providers = refusingAgent(() =>
      Object.freeze({
        errorCode: "sourcing_chat_output_invalid" as const,
        failureDetail: Object.freeze({
          issues: Object.freeze([
            Object.freeze({ code: "invalid_type", path: "spec.filters.0" }),
          ]),
          reason: "envelope_schema_invalid" as const,
        }),
        outcome: "failed" as const,
        retryable: false,
      }),
    );
    const invoke = createInvoker(context, providers);
    const result = await invoke("vague_resolve");
    assert.equal(result.errorCategory, "invalid_output");
    assert.equal(result.errorCode, "sourcing_chat_output_invalid");
    assert.equal(result.failureReason, "envelope_schema_invalid");
    assert.deepEqual(result.failureIssues, [
      { code: "invalid_type", path: "spec.filters.0" },
    ]);
    assert.equal(result.ungroundedCompanyIdCount, null);
    assert.equal(result.schemaAccepted, false);
    assert.equal(result.semanticAccepted, false);
  });

  it("counts the company ids the model named without any source, and never records them", async () => {
    // A legacy spec naming provider company 987654321 that no source grounded:
    // the real use case refuses it as `spec_company_ungrounded`.
    const providers = refusingAgent(() =>
      drafted({
        spec: {
          filters: [
            {
              companyIds: [987_654_321, 987_654_322],
              field: "current_company",
              max: null,
              min: null,
              mode: "include",
              radiusKm: null,
              values: ["Synthetic Leak Corp", "Synthetic Leak Corp Two"],
            },
          ],
          ranking: [],
          sort: "stable",
        },
      }),
    );
    const invoke = createInvoker(context, providers);
    const result = await invoke("vague_resolve");
    assert.equal(result.errorCode, "sourcing_chat_output_invalid");
    assert.equal(result.failureReason, "spec_company_ungrounded");
    assert.equal(result.ungroundedCompanyIdCount, 2);
    assert.deepEqual(result.failureIssues, []);
    const serialized = JSON.stringify(result);
    assert(!serialized.includes("987654321"));
    assert(!serialized.includes("987654322"));
    assert(!serialized.includes("Synthetic Leak Corp"));
  });

  it("records the schema paths and codes of a spec the use case rejects, never its values", async () => {
    const providers = refusingAgent(() =>
      drafted({
        reply: "synthetic-model-reply",
        spec: {
          filters: [
            {
              companyIds: null,
              field: "current_title",
              max: null,
              min: null,
              mode: "include",
              radiusKm: null,
              values: [5, "SyntheticMemberSecret"],
            },
          ],
          ranking: [],
          sort: "stable",
        },
      }),
    );
    const invoke = createInvoker(context, providers);
    const result = await invoke("vague_resolve");
    assert.equal(result.errorCode, "sourcing_chat_output_invalid");
    assert.equal(result.failureReason, "spec_schema_invalid");
    assert(result.failureIssues.length >= 1);
    assert(result.failureIssues.length <= 10);
    for (const issue of result.failureIssues) {
      assert.match(issue.code, /^[a-z][a-z0-9_]*$/u);
      assert.match(issue.path, /^[A-Za-z0-9_.()[\]-]+$/u);
    }
    for (const secret of syntheticSecrets) {
      assert(!JSON.stringify(result).includes(secret), secret);
    }
  });

  it("names a thrown adapter's closed error code and no reason", async () => {
    const providers: SourcingCanaryProviders = {
      ...refusingAgent(() => {
        throw new Error("SyntheticMemberSecret in a provider message");
      }),
    };
    const invoke = createInvoker(context, providers);
    const result = await invoke("vague_resolve");
    assert.equal(result.errorCategory, "provider_failure");
    assert.equal(result.errorCode, "provider_unknown_failure");
    assert.equal(result.failureReason, null);
    assert.deepEqual(result.failureIssues, []);
    assert(!JSON.stringify(result).includes("SyntheticMemberSecret"));
  });

  it("carries no failure detail for a turn that succeeded", async () => {
    const fixture = rig({ askFirst: false, title: "Software Engineer" });
    const invoke = createInvoker(context, fixture.providers);
    const result = await invoke("vague_resolve");
    assert.equal(result.errorCategory, null);
    assert.equal(result.errorCode, null);
    assert.equal(result.failureReason, null);
    assert.deepEqual(result.failureIssues, []);
    assert.equal(result.ungroundedCompanyIdCount, null);
  });

  it("carries a failed second turn's detail out of a two-turn case", async () => {
    const fixture = rig({
      askFirst: true,
      title: "Sales Development Representative",
    });
    const providers: SourcingCanaryProviders = {
      ...fixture.providers,
      chatAgent: async () => ({
        respond: async (request) =>
          request.answers === null
            ? drafted({ questions: questionBundle })
            : Object.freeze({
                errorCode: "sourcing_chat_output_invalid" as const,
                failureDetail: Object.freeze({
                  reason: "questions_with_spec" as const,
                }),
                outcome: "failed" as const,
                retryable: false,
              }),
      }),
    };
    const invoke = createInvoker(context, providers);
    const result = await invoke("nyc_sdr_turn");
    assert.equal(result.errorCode, "sourcing_chat_output_invalid");
    assert.equal(result.failureReason, "questions_with_spec");
    assert.equal(result.errorCategory, "invalid_output");
  });
});
