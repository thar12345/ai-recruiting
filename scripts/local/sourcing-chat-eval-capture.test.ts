import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createSourcingChatToolExecutor,
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  unavailableSourcingResolve,
  type SourcingChatToolExecutorPort,
  type SourcingCompanyLookupCompany,
  type SourcingCompanyLookupOutcome,
  type SourcingCompanyLookupPort,
} from "@provena/application";

import {
  fixtureRoundsOf,
  recordedToolRoundsFromWire,
  sanitizeCompanyLookupResult,
  toolsUsedByRounds,
  webSearchCallStatuses,
  type CapturedToolRound,
} from "./sourcing-chat-eval-capture.js";
import type { SourcingChatWireExchange } from "./sourcing-turn-harness.js";
import { evaluationFixtureCases } from "./sourcing-turn-test-support.js";

/**
 * The capture is proven against the real executor: every tool answer below is
 * the string `createSourcingChatToolExecutor` actually produces for the
 * search-provider turn, wrapped in the wire items the OpenAI adapter actually
 * sends and reads, so a change to the lookup's answer shape fails here rather
 * than in a paid recording run.
 */

const clock = { now: () => new Date("2026-10-31T00:00:00.000Z") };

const port: SourcingChatToolExecutorPort = Object.freeze({
  admitSourcingChatLookup: async () =>
    Object.freeze({ outcome: "admitted" as const }),
  recordSourcingChatTurnProgress: async () =>
    Object.freeze({ outcome: "recorded" as const }),
});

function company(
  id: string,
  name: string,
  overrides: Partial<SourcingCompanyLookupCompany> = {},
): SourcingCompanyLookupCompany {
  return {
    description: null,
    foundedYear: 2018,
    fundingTotalUsd: 12_000_000,
    headcount: 120,
    headquarters: {
      address: "1 Synthetic Street",
      city: "Synthetic City",
      country: "Nowhere",
      postalCode: "00000",
    },
    latestRound: { amountUsd: 9_000_000, date: "2024-05-01", name: "Series A" },
    name,
    providerCompanyId: id,
    ...overrides,
  };
}

function accepted(
  companies: readonly SourcingCompanyLookupCompany[],
  costMicroUsd: number | null = 7_000,
): SourcingCompanyLookupOutcome {
  return {
    dispatched: true,
    metadata: { costMicroUsd, requestId: null, retryAfterMs: null },
    outcome: "accepted",
    value: companies,
  };
}

function executor(lookup: SourcingCompanyLookupPort) {
  return createSourcingChatToolExecutor({
    baseSpec: null,
    baseVersionEstimated: false,
    claim: { claimToken: "claim", jobId: "job" },
    clock,
    companyFacts: null,
    companyLookup: lookup,
    exaAdmission: {
      admitExaCompanyLookup: async () => ({
        admissionId: "admission",
        outcome: "admitted" as const,
      }),
      recordExaCompanyLookupCooldown: async () => undefined,
    },
    explore: unavailableSourcingExploreValues,
    findCompanies: unavailableSourcingFindCompanies,
    port,
    preview: unavailableSourcingPeoplePreview,
    resolve: unavailableSourcingResolve,
    v6: true,
  });
}

type Call = { arguments: unknown; name: string };

/** Runs `calls` through the real executor as one wire round and returns the
 * two exchanges the adapter would have made: the model's round, then the
 * follow-up that replays the executor's answers. */
async function wireFor(
  toolExecutor: ReturnType<typeof executor>,
  calls: readonly Call[],
  leading: readonly Record<string, unknown>[] = [],
): Promise<readonly SourcingChatWireExchange[]> {
  const functionCalls = calls.map((call, index) => ({
    arguments: JSON.stringify(call.arguments),
    call_id: `call-${index}`,
    name: call.name,
    type: "function_call",
  }));
  const executed = await toolExecutor.toolSet.executeRound(
    functionCalls.map((item) => ({
      callId: item.call_id,
      name: item.name,
      rawArguments: item.arguments,
    })),
  );
  assert.equal(executed.outcome, "completed");
  if (executed.outcome !== "completed") return [];
  const answers = executed.outputs.map((output) => ({
    call_id: output.callId,
    output: output.output,
    type: "function_call_output",
  }));
  return [
    {
      request: { input: [{ content: "message", role: "user" }] },
      response: { output: [...leading, ...functionCalls] },
    },
    {
      request: {
        input: [
          { content: "message", role: "user" },
          ...functionCalls,
          ...answers,
        ],
      },
      response: { output: [] },
    },
  ];
}

describe("recordedToolRoundsFromWire", () => {
  it("records a company lookup with the companies the model saw and what the provider charged", async () => {
    const toolExecutor = executor({
      lookup: async () =>
        accepted([
          company("synthetic-company-1", "Northwind Synthetic"),
          company("synthetic-company-2", "Contoso Synthetic", {
            headquarters: null,
            latestRound: null,
          }),
        ]),
      provider: "exa",
    });
    const exchanges = await wireFor(toolExecutor, [
      {
        arguments: { numResults: 5, query: "spend management software" },
        name: "company_lookup",
      },
    ]);
    const rounds = recordedToolRoundsFromWire(exchanges, {
      lookupCosts: [7_000],
    });
    assert.deepEqual(rounds, [
      {
        calls: [{ numResults: 5, query: "spend management software" }],
        exchange: 0,
        results: [
          {
            companies: [
              {
                foundedYear: 2018,
                fundingTotalUsd: 12_000_000,
                headcount: 120,
                // The executor shows the model the city and country only.
                headquarters: {
                  address: null,
                  city: "Synthetic City",
                  country: "Nowhere",
                  postalCode: null,
                },
                latestRound: {
                  amountUsd: 9_000_000,
                  date: "2024-05-01",
                  name: "Series A",
                },
                name: "Northwind Synthetic",
                providerCompanyId: "synthetic-company-1",
              },
              {
                foundedYear: 2018,
                fundingTotalUsd: 12_000_000,
                headcount: 120,
                headquarters: null,
                latestRound: null,
                name: "Contoso Synthetic",
                providerCompanyId: "synthetic-company-2",
              },
            ],
            costMicroUsd: 7_000,
          },
        ],
        tool: "company_lookup",
      },
    ]);
  });

  it("records parallel lookups of one response as one round, each with its own cost", async () => {
    let call = 0;
    const toolExecutor = executor({
      lookup: async () => {
        call += 1;
        return accepted([company(`synthetic-company-${call}`, `Name ${call}`)]);
      },
      provider: "exa",
    });
    const exchanges = await wireFor(toolExecutor, [
      { arguments: { numResults: 3, query: "first" }, name: "company_lookup" },
      { arguments: { numResults: 4, query: "second" }, name: "company_lookup" },
    ]);
    const rounds = recordedToolRoundsFromWire(exchanges, {
      lookupCosts: [7_000, null],
    });
    assert.equal(rounds.length, 1);
    assert.deepEqual(rounds[0]?.calls, [
      { numResults: 3, query: "first" },
      { numResults: 4, query: "second" },
    ]);
    assert.deepEqual(
      (rounds[0]?.results as { costMicroUsd: number | null }[]).map(
        (result) => result.costMicroUsd,
      ),
      [7_000, null],
    );
  });

  it("leaves out a lookup nothing answered: a refused provider, an invalid call and the cap", async () => {
    const toolExecutor = executor({
      lookup: async (request) =>
        request.query === "refused"
          ? {
              dispatched: false,
              errorCode: "provider_credits_exhausted",
              metadata: {
                costMicroUsd: null,
                requestId: null,
                retryAfterMs: null,
              },
              outcome: "failed",
              retryable: false,
            }
          : accepted([company("synthetic-company-1", "Northwind Synthetic")]),
      provider: "exa",
    });
    const exchanges = await wireFor(toolExecutor, [
      {
        arguments: { numResults: 3, query: "refused" },
        name: "company_lookup",
      },
      {
        arguments: { numResults: 99, query: "invalid" },
        name: "company_lookup",
      },
      {
        arguments: { numResults: 3, query: "answered" },
        name: "company_lookup",
      },
    ]);
    const rounds = recordedToolRoundsFromWire(exchanges, {
      lookupCosts: [7_000],
    });
    assert.equal(rounds.length, 1);
    assert.deepEqual(rounds[0]?.calls, [{ numResults: 3, query: "answered" }]);
    assert.equal(rounds[0]?.results.length, 1);
  });

  it("records hosted web searches first, for the scratch file only, then the lookups", async () => {
    const toolExecutor = executor({
      lookup: async () =>
        accepted([company("synthetic-company-1", "Northwind")]),
      provider: "exa",
    });
    const exchanges = await wireFor(
      toolExecutor,
      [
        {
          arguments: { numResults: 3, query: "northwind" },
          name: "company_lookup",
        },
      ],
      [
        { type: "reasoning" },
        {
          action: {
            queries: ["ones to watch list"],
            sources: [
              { type: "url", url: "https://example.com/list" },
              { type: "url", url: "https://example.com/list/2" },
            ],
            type: "search",
          },
          status: "completed",
          type: "web_search_call",
        },
        // Neither a search nor a source: not a consulted page.
        {
          action: { type: "open_page", url: "https://example.com/private" },
          status: "completed",
          type: "web_search_call",
        },
      ],
    );
    const rounds = recordedToolRoundsFromWire(exchanges, {
      lookupCosts: [7_000],
    });
    assert.deepEqual(
      rounds.map((round) => round.tool),
      ["web_search", "company_lookup"],
    );
    assert.deepEqual(rounds[0], {
      calls: [{ query: "ones to watch list" }],
      exchange: 0,
      results: [
        { urls: ["https://example.com/list", "https://example.com/list/2"] },
      ],
      tool: "web_search",
    });
    assert.deepEqual(toolsUsedByRounds(rounds), [
      "web_search",
      "company_lookup",
    ]);

    // The fixture holds the lookups only, without the wire index.
    const forFixture = fixtureRoundsOf(rounds);
    assert.deepEqual(
      forFixture.map((round) => round.tool),
      ["company_lookup"],
    );
    assert.equal("exchange" in (forFixture[0] ?? {}), false);
    assert.deepEqual(Object.keys(forFixture[0] ?? {}).sort(), [
      "calls",
      "results",
      "tool",
    ]);
  });

  it("numbers each round by the exchange that carried it, so one response's rounds can be replayed as one", () => {
    const call = (args: unknown, id: string) => ({
      arguments: JSON.stringify(args),
      call_id: id,
      name: "company_lookup",
      type: "function_call",
    });
    const answer = (id: string) => ({
      call_id: id,
      output: JSON.stringify({
        untrustedToolResult: {
          companies: [
            {
              foundedYear: null,
              fundingTotalUsd: null,
              headcount: null,
              headquarters: null,
              latestRound: null,
              name: `Name ${id}`,
              providerCompanyId: `synthetic-${id}`,
            },
          ],
          droppedCount: 0,
        },
      }),
      type: "function_call_output",
    });
    const rounds = recordedToolRoundsFromWire(
      [
        {
          request: { input: [] },
          response: {
            output: [
              call({ numResults: 1, query: "a" }, "a"),
              call({ numResults: 1, query: "b" }, "b"),
            ],
          },
        },
        {
          request: { input: [answer("a"), answer("b")] },
          response: {
            output: [call({ numResults: 1, query: "c" }, "c")],
          },
        },
        {
          request: { input: [answer("a"), answer("b"), answer("c")] },
          response: { output: [] },
        },
      ],
      { lookupCosts: [1, 2, 3] },
    );
    assert.deepEqual(
      rounds.map((round) => [round.tool, round.exchange, round.calls.length]),
      [
        ["company_lookup", 0, 2],
        ["company_lookup", 1, 1],
      ],
    );
  });

  it("records nothing for a turn that called no tool", () => {
    assert.deepEqual(
      recordedToolRoundsFromWire(
        [
          {
            request: { input: [] },
            response: { output: [{ content: [], type: "message" }] },
          },
        ],
        { lookupCosts: [] },
      ),
      [],
    );
  });

  it("leaves out a call whose arguments do not parse rather than recording it wrong", () => {
    const rounds = recordedToolRoundsFromWire(
      [
        {
          request: { input: [] },
          response: {
            output: [
              {
                arguments: "{not json",
                call_id: "call-0",
                name: "company_lookup",
                type: "function_call",
              },
            ],
          },
        },
      ],
      { lookupCosts: [] },
    );
    assert.deepEqual(rounds, []);
  });
});

describe("sanitizeCompanyLookupResult", () => {
  const base = {
    foundedYear: 2018,
    fundingTotalUsd: 12_000_000,
    headcount: 120,
    headquarters: { city: "Synthetic City", country: "Nowhere" },
    latestRound: { amountUsd: 1, date: "2024-05-01", name: "Series A" },
    name: "Northwind Synthetic",
    providerCompanyId: "synthetic-company-1",
  };

  it("keeps the company id and name as the provider gave them", () => {
    const sanitized = sanitizeCompanyLookupResult(base);
    assert.equal(sanitized.providerCompanyId, "synthetic-company-1");
    assert.equal(sanitized.name, "Northwind Synthetic");
    assert.equal(sanitized.headquarters?.address, null);
    assert.equal(sanitized.headquarters?.postalCode, null);
  });

  it("refuses a field that looks like a person, naming the field and never its value", () => {
    for (const key of [
      "founders",
      "people",
      "employees",
      "linkedinUrl",
      "contactEmail",
      "personName",
      "ceo",
    ]) {
      assert.throws(
        () =>
          sanitizeCompanyLookupResult({ ...base, [key]: "Real Personname" }),
        (error: unknown) =>
          error instanceof Error &&
          error.message.includes(key) &&
          !error.message.includes("Real Personname"),
        key,
      );
    }
  });

  it("refuses any other field the fixture does not hold", () => {
    assert.throws(
      () => sanitizeCompanyLookupResult({ ...base, websiteTraffic: 12 }),
      /websiteTraffic/u,
    );
  });

  it("refuses a value that is not a company", () => {
    for (const value of [null, "company", 3, [], { name: "No id" }]) {
      assert.throws(() => sanitizeCompanyLookupResult(value));
    }
  });
});

describe("webSearchCallStatuses", () => {
  const exchangeOf = (
    output: readonly unknown[],
  ): SourcingChatWireExchange => ({
    request: { input: [] },
    response: { output },
  });

  it("lists every hosted search item with its exchange, action type and status, as closed tokens only", () => {
    const statuses = webSearchCallStatuses([
      exchangeOf([
        {
          action: { queries: ["a list"], type: "search" },
          status: "completed",
          type: "web_search_call",
        },
        {
          action: { type: "open_page", url: "https://example.com/private" },
          status: "completed",
          type: "web_search_call",
        },
        { type: "reasoning" },
      ]),
      exchangeOf([
        {
          action: { type: "search" },
          status: "failed",
          type: "web_search_call",
        },
        { status: "completed", type: "web_search_call" },
        {
          action: { type: "search" },
          status: "Secret Name",
          type: "web_search_call",
        },
      ]),
    ]);
    assert.deepEqual(statuses, [
      "0:search:completed",
      "0:open_page:completed",
      "1:search:failed",
      "1:unknown:completed",
      "1:search:unknown",
    ]);
  });

  it("keeps at most twenty items", () => {
    const item = {
      action: { type: "search" },
      status: "completed",
      type: "web_search_call",
    };
    const statuses = webSearchCallStatuses([
      exchangeOf(Array.from({ length: 21 }, () => item)),
    ]);
    assert.equal(statuses.length, 20);
  });

  it("is empty for a turn with no hosted search", () => {
    assert.deepEqual(webSearchCallStatuses([exchangeOf([])]), []);
  });
});

// Every `company_lookup` round the evaluation fixture holds, played through the
// real executor and read back from the wire, must come out as the same round: the
// capture and the replay agree on what a round is.
const roundTrippable = evaluationFixtureCases().filter(
  (testCase) => testCase.recordedToolRounds.length > 0,
);

describe("round trip over the fixture's recorded rounds", () => {
  it("has recorded company_lookup rounds to round-trip", () => {
    assert(roundTrippable.length >= 2);
  });

  for (const testCase of roundTrippable) {
    it(`${testCase.id}: the executor's answers read back as the same rounds`, async () => {
      const answers = testCase.recordedToolRounds.flatMap((round) =>
        round.results.map((result) => result.companies),
      );
      let next = 0;
      const toolExecutor = executor({
        lookup: async () => {
          const companies = answers[next];
          next += 1;
          if (companies === undefined) {
            throw new Error("The case made a lookup it did not record.");
          }
          return accepted(companies);
        },
        provider: "exa",
      });
      const exchanges: SourcingChatWireExchange[] = [];
      const history: Record<string, unknown>[] = [];
      for (const [roundIndex, round] of testCase.recordedToolRounds.entries()) {
        const calls = round.calls.map((call, index) => ({
          arguments: JSON.stringify(call),
          call_id: `round-${roundIndex}-call-${index}`,
          name: round.tool,
          type: "function_call",
        }));
        const executed = await toolExecutor.toolSet.executeRound(
          calls.map((item) => ({
            callId: item.call_id,
            name: item.name,
            rawArguments: item.arguments,
          })),
        );
        assert.equal(executed.outcome, "completed");
        if (executed.outcome !== "completed") return;
        exchanges.push({
          request: {
            input: [{ content: "message", role: "user" }, ...history],
          },
          response: { output: calls },
        });
        history.push(
          ...calls,
          ...executed.outputs.map((output) => ({
            call_id: output.callId,
            output: output.output,
            type: "function_call_output",
          })),
        );
      }
      exchanges.push({
        request: { input: [{ content: "message", role: "user" }, ...history] },
        response: { output: [] },
      });

      const captured: readonly CapturedToolRound[] = recordedToolRoundsFromWire(
        exchanges,
        {
          lookupCosts: testCase.recordedToolRounds.flatMap((round) =>
            round.results.map((result) => result.costMicroUsd),
          ),
        },
      );
      assert.deepEqual(fixtureRoundsOf(captured), testCase.recordedToolRounds);
    });
  }
});
