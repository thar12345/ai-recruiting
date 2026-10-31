import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  createSourcingChatToolExecutor,
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  unavailableSourcingResolve,
  type SourcingExploreValuesPort,
  type SourcingFindCompaniesPort,
  type SourcingPeoplePreviewPort,
  type SourcingResolvePort,
} from "@provena/application";
import { sourcingSearchSpecSchema } from "@provena/contracts";

import { createSourcingCanaryCreditLedger } from "./sourcing-canary-core.js";
import {
  anonymizeProviderProfile,
  recordedToolRoundsFromWire,
  toolsUsedByRounds,
  webSearchCallStatuses,
  type CapturedToolRound,
} from "./sourcing-chat-eval-capture.js";
import { composeLocalCompanyFacts } from "./sourcing-local-company-facts.js";
import { alwaysAdmittingSourcingChatToolExecutorPort } from "./sourcing-local-tools.js";
import type { SourcingChatWireExchange } from "./sourcing-turn-harness.js";

/**
 * The capture is proven against the real executor: every tool answer below is
 * the string `createSourcingChatToolExecutor` actually produces, wrapped in the
 * wire items the OpenAI adapter actually sends and reads, so a change to a
 * tool's answer shape fails here rather than in a paid recording run.
 */

const clock = { now: () => new Date("2026-09-28T00:00:00.000Z") };

interface ExecutorPorts {
  readonly explore?: SourcingExploreValuesPort;
  readonly findCompanies?: SourcingFindCompaniesPort;
  readonly preview?: SourcingPeoplePreviewPort;
  readonly resolve?: SourcingResolvePort;
  readonly companyFacts?: ReturnType<typeof composeLocalCompanyFacts>;
  readonly baseSpec?: ReturnType<typeof sourcingSearchSpecSchema.parse> | null;
}

function executor(ports: ExecutorPorts) {
  return createSourcingChatToolExecutor({
    baseSpec: ports.baseSpec ?? null,
    baseVersionEstimated: false,
    claim: { claimToken: "claim", jobId: "job" },
    clock,
    companyFacts: ports.companyFacts?.ports ?? null,
    explore: ports.explore ?? unavailableSourcingExploreValues,
    findCompanies: ports.findCompanies ?? unavailableSourcingFindCompanies,
    port: alwaysAdmittingSourcingChatToolExecutorPort,
    preview: ports.preview ?? unavailableSourcingPeoplePreview,
    resolve: ports.resolve ?? unavailableSourcingResolve,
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

const rawPerson = {
  basic_profile: {
    current_title: "Senior Account Executive",
    headline: "Real Headline @ Real Employer",
    location: "Chicago, IL",
    name: "Real Personname",
    profile_picture_permalink: "https://real.example/p.jpg",
  },
  crustdata_person_id: "real-provider-person-id",
  education: {
    schools: [
      {
        degree: "BA Economics",
        end_year: 2014,
        name: "Real University",
        start_year: 2010,
      },
    ],
  },
  experience: {
    employment_details: {
      current: [
        {
          crustdata_company_id: 123_456,
          name: "Real Employer",
          start_date: "2023-05-01T00:00:00Z",
          title: "Senior Account Executive",
        },
      ],
      past: [
        {
          crustdata_company_id: 654_321,
          end_date: "2023-04-01T00:00:00Z",
          name: "Real Former Employer",
          start_date: "2019-01-01T00:00:00Z",
          title: "Account Executive",
        },
      ],
    },
  },
  social_handles: {
    professional_network_identifier: {
      profile_url: "https://www.linkedin.com/in/real-personname",
    },
  },
};

describe("recordedToolRoundsFromWire", () => {
  it("records a company resolve with its grounded matches and drops the fields the fixture has no place for", async () => {
    const toolExecutor = executor({
      resolve: {
        ...unavailableSourcingResolve,
        resolveCompanies: async (names: readonly string[]) => ({
          outcome: "answered" as const,
          results: names.map((query) => ({
            droppedCount: 0,
            matches:
              query === "Nowhere Inc"
                ? []
                : [
                    {
                      companyId: 700_101,
                      confidence: 0.95,
                      domain: "ramp.com",
                      name: "Ramp",
                    },
                  ],
            query,
          })),
        }),
      },
    });
    const exchanges = await wireFor(toolExecutor, [
      {
        arguments: { kind: "company", queries: ["Ramp", "Nowhere Inc"] },
        name: "resolve",
      },
    ]);
    const rounds = recordedToolRoundsFromWire(exchanges, {
      previewProfiles: [],
    });
    assert.deepEqual(rounds, [
      {
        calls: [{ kind: "company", queries: ["Ramp", "Nowhere Inc"] }],
        exchange: 0,
        results: [
          {
            matches: [
              {
                companyId: 700_101,
                confidence: 0.95,
                domain: "ramp.com",
                name: "Ramp",
              },
            ],
            query: "Ramp",
          },
          { matches: [], query: "Nowhere Inc" },
        ],
        tool: "resolve",
      },
    ]);
  });

  it("records a non-company resolve as its queries with no matches, since a suggestion is not a company", async () => {
    const toolExecutor = executor({
      resolve: {
        ...unavailableSourcingResolve,
        suggestValues: async () => ({
          outcome: "answered" as const,
          results: [{ field: "title", suggestions: ["Sales Development Rep"] }],
        }),
      },
    });
    const rounds = recordedToolRoundsFromWire(
      await wireFor(toolExecutor, [
        { arguments: { kind: "title", queries: ["sdr"] }, name: "resolve" },
      ]),
      { previewProfiles: [] },
    );
    assert.deepEqual(rounds[0]?.results, [{ matches: [], query: "sdr" }]);
  });

  it("records a preview with its anonymised sample, and no result for a call the provider never answered", async () => {
    const toolExecutor = executor({
      preview: {
        provider: "crust" as const,
        previewPeople: async () => ({
          creditsUsedMilli: 300,
          dispatched: true as const,
          outcome: "accepted" as const,
          profiles: [rawPerson],
          remarks: [
            {
              code: "condition_eliminates_all",
              hint: "Drop the location filter.",
              matchesWithout: 842,
              message: "A condition removes every result.",
              path: "filters.conditions[1]",
            },
          ],
          totalCount: 0,
          totalCountRelation: null,
        }),
      },
    });
    const spec = {
      filters: [
        {
          companyIds: null,
          field: "current_seniority",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Senior"],
        },
      ],
      ranking: [],
      sort: "stable",
    };
    const previews: unknown[][] = [];
    const exchanges = await wireFor(toolExecutor, [
      { arguments: { sample: 3, spec }, name: "preview_people" },
      // Refused before the provider: an ungrounded company id.
      {
        arguments: {
          sample: 3,
          spec: {
            ...spec,
            filters: [
              {
                ...spec.filters[0],
                companyIds: [999_999],
                field: "past_company",
                values: ["X"],
              },
            ],
          },
        },
        name: "preview_people",
      },
    ]);
    previews.push([anonymizeProviderProfile(rawPerson, "case", 0)]);
    const rounds = recordedToolRoundsFromWire(exchanges, {
      previewProfiles: previews,
    });
    assert.equal(rounds.length, 1);
    const round = rounds[0]!;
    assert.equal(round.tool, "preview_people");
    // Both calls are recorded so the replay refuses the second exactly as the
    // live run did, but only the answered one has a result.
    assert.equal(round.calls.length, 2);
    assert.equal(round.results.length, 1);
    assert.deepEqual(
      { ...(round.results[0] as Record<string, unknown>), profiles: "elided" },
      {
        matchCount: 0,
        matchCountRelation: null,
        profiles: "elided",
        remarks: [
          {
            code: "condition_eliminates_all",
            hint: "Drop the location filter.",
            matchesWithout: 842,
            message: "A condition removes every result.",
            path: "filters.conditions[1]",
          },
        ],
      },
    );
  });

  it("records every explore call positionally, including an unsupported field", async () => {
    const toolExecutor = executor({
      explore: {
        exploreValues: async () => ({
          outcome: "answered" as const,
          values: ["Founding Account Executive", "Account Executive"],
        }),
      },
    });
    const rounds = recordedToolRoundsFromWire(
      await wireFor(toolExecutor, [
        {
          arguments: { field: "current_title", query: "founding" },
          name: "explore_values",
        },
        {
          arguments: { field: "years_of_experience", query: null },
          name: "explore_values",
        },
      ]),
      { previewProfiles: [] },
    );
    const round = rounds[0]!;
    assert.deepEqual(round.calls, [
      { field: "current_title", query: "founding" },
      { field: "years_of_experience", query: null },
    ]);
    assert.equal(round.results.length, 2);
    assert.deepEqual(round.results[0], {
      values: ["Founding Account Executive", "Account Executive"],
    });
    assert.equal(
      (round.results[1] as { status: string }).status,
      "unsupported_field",
    );
    assert(
      Array.isArray(
        (round.results[1] as { supportedFields: unknown }).supportedFields,
      ),
    );
  });

  it("records find_companies rows as the model saw them, with the pipe-named company already dropped", async () => {
    const toolExecutor = executor({
      findCompanies: {
        provider: "crust" as const,
        findCompanies: async () => ({
          companies: [
            {
              acquisitionStatus: null,
              companyId: 900_411,
              growth12mPercent: 300,
              growth3mPercent: 60,
              growth6mPercent: 120,
              headcount: 45,
              lastFundingRoundType: "series_a",
              lastFundraiseOn: "2026-06-01",
              name: "Synthetic Newly Funded Co",
            },
            {
              acquisitionStatus: null,
              companyId: 900_412,
              growth12mPercent: 10,
              growth3mPercent: 1,
              growth6mPercent: 2,
              headcount: 10,
              lastFundingRoundType: null,
              lastFundraiseOn: null,
              name: "Synthetic Pipe | Tagline",
            },
          ],
          creditsUsedMilli: 750,
          dispatched: true as const,
          droppedCount: 0,
          outcome: "accepted" as const,
          totalCount: 4_753,
        }),
      },
    });
    const filters = [
      { field: "last_fundraise", max: null, min: "2026-03-01", values: null },
    ];
    const rounds = recordedToolRoundsFromWire(
      await wireFor(toolExecutor, [
        { arguments: { filters, limit: 10 }, name: "find_companies" },
      ]),
      { previewProfiles: [] },
    );
    const result = rounds[0]?.results[0] as {
      companies: { companyId: number }[];
      totalCount: number;
    };
    assert.deepEqual(rounds[0]?.calls, [{ filters, limit: 10 }]);
    assert.deepEqual(
      result.companies.map((company) => company.companyId),
      [900_411],
    );
    assert.equal(result.totalCount, 4_753);
  });

  it("records an estimate with the measured spend its answer does not carry", async () => {
    const facts = composeLocalCompanyFacts(
      {
        enrich: async () => ({ creditsUsedMilli: 0, results: [] }),
        searchByIds: async (ids: readonly string[]) => ({
          creditsUsedMilli: ids.length * 30,
          results: ids.map((id) => ({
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
          })),
        }),
      },
      createSourcingCanaryCreditLedger(50),
      { now: clock.now, sleep: async () => undefined },
    );
    const toolExecutor = executor({
      companyFacts: facts,
      preview: {
        provider: "crust" as const,
        previewPeople: async () => ({
          creditsUsedMilli: 3_000,
          dispatched: true as const,
          outcome: "accepted" as const,
          profiles: [rawPerson],
          remarks: [],
          totalCount: 1,
          totalCountRelation: null,
        }),
      },
    });
    const spec = {
      definitions: [
        {
          id: "hg",
          kind: "company_class",
          name: "High growth",
          predicate: {
            foundedAfter: null,
            measured: "today",
            minHeadcountGrowthPctPerYear: 10,
            minTotalRaisedUsd: 0,
            notAcquired: false,
            notPublic: false,
          },
        },
      ],
      filters: [
        {
          companyIds: null,
          field: "current_title",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Account Executive"],
        },
      ],
      kind: "checklist",
      notes: { answers: [], assumptions: [] },
      ranking: [],
      requirements: [
        {
          allowance: { max: null, min: null },
          id: "r1",
          label: "High growth",
          origin: "member",
          rule: {
            definitionId: "hg",
            kind: "employer_definition",
            quantifier: "any",
          },
        },
      ],
      schemaVersion: 1,
      sort: "stable",
    };
    const rounds = recordedToolRoundsFromWire(
      await wireFor(toolExecutor, [
        { arguments: { spec }, name: "estimate_checklist" },
      ]),
      {
        estimates: [
          {
            companyCreditsMilli: 60,
            peopleCreditsMilli: 3_000,
            scannedCount: 1,
          },
        ],
        previewProfiles: [],
      },
    );
    assert.equal(rounds[0]?.tool, "estimate_checklist");
    assert.deepEqual(rounds[0]?.calls, [{ spec }]);
    const estimate = rounds[0]?.results[0] as Record<string, unknown>;
    assert.equal(estimate["sampleSize"], 1);
    assert.equal(typeof estimate["matchCount"], "number");
    assert.equal(estimate["peopleCreditsMilli"], 3_000);
    assert.equal(estimate["companyCreditsMilli"], 60);
    assert.equal(estimate["scannedCount"], 1);
  });

  it("records hosted web searches first, then each function tool's calls together, in first-use order", async () => {
    const toolExecutor = executor({
      resolve: {
        ...unavailableSourcingResolve,
        resolveCompanies: async (names: readonly string[]) => ({
          outcome: "answered" as const,
          results: names.map((query) => ({
            droppedCount: 0,
            matches: [],
            query,
          })),
        }),
      },
      explore: {
        exploreValues: async () => ({
          outcome: "answered" as const,
          values: ["Marketing"],
        }),
      },
    });
    const exchanges = await wireFor(
      toolExecutor,
      [
        {
          arguments: { field: "current_function", query: null },
          name: "explore_values",
        },
        { arguments: { kind: "company", queries: ["Acme"] }, name: "resolve" },
        {
          arguments: { field: "current_seniority", query: null },
          name: "explore_values",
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
      previewProfiles: [],
    });
    assert.deepEqual(
      rounds.map((round) => round.tool),
      ["web_search", "explore_values", "resolve"],
    );
    assert.deepEqual(rounds[0], {
      calls: [{ query: "ones to watch list" }],
      exchange: 0,
      results: [
        { urls: ["https://example.com/list", "https://example.com/list/2"] },
      ],
      tool: "web_search",
    });
    // Both explore calls of the round travel together.
    assert.equal(rounds[1]?.calls.length, 2);
    assert.deepEqual(toolsUsedByRounds(rounds), [
      "web_search",
      "explore_values",
      "resolve",
    ]);
  });

  it("numbers each round by the exchange that carried it, so one response's rounds can be replayed as one", () => {
    const call = (name: string, args: unknown, id: string) => ({
      arguments: JSON.stringify(args),
      call_id: id,
      name,
      type: "function_call",
    });
    const rounds = recordedToolRoundsFromWire(
      [
        {
          request: { input: [] },
          response: {
            output: [
              call("resolve", { kind: "company", queries: ["Acme"] }, "a"),
              call(
                "explore_values",
                { field: "current_function", query: null },
                "b",
              ),
            ],
          },
        },
        {
          request: { input: [] },
          response: {
            output: [
              call(
                "explore_values",
                { field: "current_seniority", query: null },
                "c",
              ),
            ],
          },
        },
        { request: { input: [] }, response: { output: [] } },
      ],
      { previewProfiles: [] },
    );
    assert.deepEqual(
      rounds.map((round) => [round.tool, round.exchange]),
      [
        ["resolve", 0],
        ["explore_values", 0],
        ["explore_values", 1],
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
        { previewProfiles: [] },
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
                name: "resolve",
                type: "function_call",
              },
            ],
          },
        },
      ],
      { previewProfiles: [] },
    );
    assert.deepEqual(rounds, []);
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

describe("anonymizeProviderProfile", () => {
  it("replaces every identifier and keeps the title, the dated career shape and the coarse location", () => {
    const anonymised = anonymizeProviderProfile(rawPerson, "case", 0);
    const serialized = JSON.stringify(anonymised);
    for (const leaked of [
      "Real Personname",
      "real-personname",
      "real-provider-person-id",
      "Real Headline",
      "Real Employer",
      "Real Former Employer",
      "Real University",
      "real.example",
      "123456",
      "654321",
    ]) {
      assert(!serialized.includes(leaked), `leaked ${leaked}`);
    }
    const record = anonymised as {
      basic_profile: { current_title: string; location: string; name: string };
      crustdata_person_id: string;
      experience: {
        employment_details: {
          current: {
            crustdata_company_id: number;
            start_date: string;
            title: string;
          }[];
          past: { end_date: string; title: string }[];
        };
      };
    };
    assert.equal(
      record.basic_profile.current_title,
      "Senior Account Executive",
    );
    assert.equal(record.basic_profile.location, "Chicago, IL");
    assert.match(record.basic_profile.name, /^Synthetic Recorded Sample 1$/u);
    assert.match(record.crustdata_person_id, /^crust-synthetic-eval-case-1$/u);
    const current = record.experience.employment_details.current[0]!;
    assert.equal(current.start_date, "2023-05-01T00:00:00Z");
    assert.equal(current.title, "Senior Account Executive");
    assert(current.crustdata_company_id >= 900_000);
    assert.equal(
      record.experience.employment_details.past[0]?.end_date,
      "2023-04-01T00:00:00Z",
    );
  });

  it("gives distinct samples distinct identities, and one employer one stand-in within a sample", () => {
    const first = anonymizeProviderProfile(rawPerson, "case", 0) as {
      crustdata_person_id: string;
    };
    const second = anonymizeProviderProfile(rawPerson, "case", 1) as {
      crustdata_person_id: string;
    };
    assert.notEqual(first.crustdata_person_id, second.crustdata_person_id);
    const repeated = anonymizeProviderProfile(
      {
        ...rawPerson,
        experience: {
          employment_details: {
            current: [{ crustdata_company_id: 5, name: "Same", title: "A" }],
            past: [{ crustdata_company_id: 5, name: "Same", title: "B" }],
          },
        },
      },
      "case",
      0,
    ) as {
      experience: {
        employment_details: {
          current: { crustdata_company_id: number }[];
          past: { crustdata_company_id: number }[];
        };
      };
    };
    assert.equal(
      repeated.experience.employment_details.current[0]?.crustdata_company_id,
      repeated.experience.employment_details.past[0]?.crustdata_company_id,
    );
  });

  it("returns an empty row for a value that is not an object", () => {
    assert.deepEqual(anonymizeProviderProfile(null, "case", 0), {});
    assert.deepEqual(anonymizeProviderProfile("row", "case", 0), {});
  });
});

// ---------------------------------------------------------------------------
// The round trip over the repository's own fixture: what the replay sender
// sends and what a recording would read back must be the same rounds.
// ---------------------------------------------------------------------------

type FixtureRound = Readonly<{
  calls: readonly unknown[];
  results: readonly unknown[];
  tool: string;
}>;
type FixtureCase = Readonly<{
  currentSpec: unknown;
  id: string;
  recordedToolRounds?: readonly FixtureRound[];
  source: "adversarial_hand_authored" | "live";
}>;

// The Crust-era rounds this machinery captures. The evaluation fixture
// (`packages/integrations/test/fixtures/sourcing-chat-evaluation.json`) now
// holds the search-provider cases, so these two recorded cases live beside the
// recorder until it is retargeted or removed.
const fixture = JSON.parse(
  readFileSync(
    new URL("./fixtures/sourcing-chat-capture-rounds.json", import.meta.url),
    "utf8",
  ),
) as { cases: readonly FixtureCase[] };

/** The fake ports the evaluation test builds from a case's own rounds. */
function portsFromRounds(rounds: readonly FixtureRound[]): ExecutorPorts {
  const resolveRounds = rounds.filter((round) => round.tool === "resolve");
  const matchesByQuery = new Map<string, readonly unknown[]>();
  for (const round of resolveRounds) {
    for (const result of round.results as {
      matches: readonly unknown[];
      query: string;
    }[]) {
      matchesByQuery.set(result.query, result.matches);
    }
  }
  const previewQueue = rounds
    .filter((round) => round.tool === "preview_people")
    .flatMap((round) => round.results as Record<string, unknown>[]);
  const findQueue = rounds
    .filter((round) => round.tool === "find_companies")
    .flatMap((round) => round.results as Record<string, unknown>[]);
  const exploreByKey = new Map<string, Record<string, unknown>>();
  for (const round of rounds.filter(
    (entry) => entry.tool === "explore_values",
  )) {
    (round.calls as { field: string; query: string | null }[]).forEach(
      (call, index) => {
        const result = round.results[index] as Record<string, unknown>;
        if ("values" in result) {
          exploreByKey.set(`${call.field}|${call.query ?? ""}`, result);
        }
      },
    );
  }
  let previewIndex = 0;
  let findIndex = 0;
  return {
    ...(resolveRounds.length === 0
      ? {}
      : {
          resolve: {
            ...unavailableSourcingResolve,
            resolveCompanies: async (names: readonly string[]) => ({
              outcome: "answered" as const,
              results: names.map((query) => ({
                droppedCount: 0,
                matches: (matchesByQuery.get(query) ?? []) as never,
                query,
              })),
            }),
          },
        }),
    ...(previewQueue.length === 0
      ? {}
      : {
          preview: {
            provider: "crust" as const,
            previewPeople: async () => {
              const result = previewQueue[previewIndex]!;
              previewIndex += 1;
              return {
                creditsUsedMilli: null,
                dispatched: true as const,
                outcome: "accepted" as const,
                profiles: result["profiles"] as readonly unknown[],
                remarks: result["remarks"] as never,
                totalCount: result["matchCount"] as number | null,
                totalCountRelation: result["matchCountRelation"] as
                  string | null,
              };
            },
          },
        }),
    ...(findQueue.length === 0
      ? {}
      : {
          findCompanies: {
            provider: "crust" as const,
            findCompanies: async () => {
              const result = findQueue[findIndex]!;
              findIndex += 1;
              return {
                companies: result["companies"] as never,
                creditsUsedMilli: null,
                dispatched: true as const,
                droppedCount: 0,
                outcome: "accepted" as const,
                totalCount: result["totalCount"] as number | null,
              };
            },
          },
        }),
    ...(exploreByKey.size === 0
      ? {}
      : {
          explore: {
            exploreValues: async (request: {
              field: string;
              query: string | null;
            }) => {
              const entry = exploreByKey.get(
                `${request.field}|${request.query ?? ""}`,
              );
              return entry === undefined
                ? { outcome: "unavailable" as const }
                : {
                    outcome: "answered" as const,
                    values: entry["values"] as readonly string[],
                  };
            },
          },
        }),
  };
}

// An adversarial case is never recorded live, so nothing reads it back: its
// hand-authored input (a pipe-named row the executor drops) has no captured
// counterpart by design.
const roundTrippable = fixture.cases.filter(
  (testCase) =>
    testCase.source === "live" &&
    (testCase.recordedToolRounds ?? []).length > 0 &&
    (testCase.recordedToolRounds ?? []).every((round) =>
      [
        "explore_values",
        "find_companies",
        "preview_people",
        "resolve",
      ].includes(round.tool),
    ),
);

describe("round trip over the fixture's recorded rounds", () => {
  it("has recorded rounds of the lookup tools to round-trip", () => {
    const tools = new Set(
      roundTrippable.flatMap((testCase) =>
        (testCase.recordedToolRounds ?? []).map((round) => round.tool),
      ),
    );
    // `preview_people` and `find_companies` are unit-tested above. The v19
    // recording's model chose `estimate_checklist` for every sample and never
    // called `find_companies`; an estimate is not round-trippable here
    // because its answer is measured, not canned.
    assert.deepEqual([...tools].sort(), ["explore_values", "resolve"]);
  });

  for (const testCase of roundTrippable) {
    it(`${testCase.id}: the executor's answers read back as the same rounds`, async () => {
      const rounds = testCase.recordedToolRounds ?? [];
      const baseParsed =
        testCase.currentSpec === null
          ? null
          : sourcingSearchSpecSchema.parse(testCase.currentSpec);
      const toolExecutor = executor({
        ...portsFromRounds(rounds),
        baseSpec: baseParsed,
      });

      // One wire round per recorded round, exactly as the replay sender
      // plays them, each answered by the real executor.
      const exchanges: SourcingChatWireExchange[] = [];
      const answers: Record<string, unknown>[] = [];
      const previewProfiles: unknown[][] = [];
      let previewSeen = 0;
      for (const [roundIndex, round] of rounds.entries()) {
        const calls = (round.calls as Record<string, unknown>[]).map(
          (call, index) => ({
            arguments: JSON.stringify(call),
            call_id: `round-${roundIndex}-call-${index}`,
            name: round.tool,
            type: "function_call",
          }),
        );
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
            input: [{ content: "message", role: "user" }, ...answers],
          },
          response: { output: calls },
        });
        answers.push(
          ...calls,
          ...executed.outputs.map((output) => ({
            call_id: output.callId,
            output: output.output,
            type: "function_call_output",
          })),
        );
        if (round.tool === "preview_people") {
          for (const result of round.results as { profiles: unknown[] }[]) {
            previewProfiles.push(
              result.profiles.map((profile, index) =>
                anonymizeProviderProfile(
                  profile,
                  testCase.id,
                  previewSeen + index,
                ),
              ),
            );
            previewSeen += result.profiles.length;
          }
        }
      }
      exchanges.push({
        request: { input: [{ content: "message", role: "user" }, ...answers] },
        response: { output: [] },
      });

      const captured: readonly CapturedToolRound[] = recordedToolRoundsFromWire(
        exchanges,
        { previewProfiles },
      );
      // A preview's rows are anonymised by design; everything else must match.
      const withoutProfiles = (round: {
        results: readonly unknown[];
        tool: string;
      }) => {
        if (round.tool === "preview_people") {
          return round.results.map((result) => ({
            ...(result as Record<string, unknown>),
            profiles: (result as { profiles: unknown[] }).profiles.length,
          }));
        }
        // An unsupported field's supported list is the executor's own, which
        // the hand-authored round only sketches.
        if (round.tool === "explore_values") {
          return round.results.map((result) => {
            const rest = { ...(result as Record<string, unknown>) };
            delete rest["supportedFields"];
            return rest;
          });
        }
        return round.results;
      };
      assert.deepEqual(
        captured.map((round) => ({
          calls: round.calls,
          results: withoutProfiles(round),
          tool: round.tool,
        })),
        rounds.map((round) => ({
          calls: round.calls,
          results: withoutProfiles(round),
          tool: round.tool,
        })),
      );
    });
  }
});
