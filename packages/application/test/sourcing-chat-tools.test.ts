import { describe, expect, it, vi } from "vitest";

import {
  createSourcingChatToolExecutor,
  fillGroundedSourcingSpecCompanyNames,
  normalizeSourcingChecklistPredicateShape,
  type SourcingChatToolCall,
  type SourcingChatToolExecutorPort,
} from "../src/sourcing-chat-tools.ts";
import {
  unavailableSourcingExploreValues,
  type SourcingExploreValuesPort,
} from "../src/sourcing-explore-values-port.ts";
import {
  unavailableSourcingFindCompanies,
  type SourcingFindCompaniesPort,
} from "../src/sourcing-find-companies-port.ts";
import {
  unavailableSourcingPeoplePreview,
  type SourcingPeoplePreviewPort,
} from "../src/sourcing-people-preview-port.ts";
import { unavailableSourcingResolve } from "../src/sourcing-resolve-port.ts";
import type { SourcingResolvePort } from "../src/sourcing-resolve-port.ts";
import { deriveSafeNarrowing } from "../src/sourcing-safe-narrowing.ts";
import {
  sourcingChecklistSpecSchema,
  sourcingSearchSpecSchema,
  type SourcingSearchSpec,
} from "@provena/contracts";

const claim = Object.freeze({
  claimToken: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  jobId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
});

const clock = Object.freeze({
  now: () => new Date("2026-09-19T00:00:00.000Z"),
});

const titleFilterSpec: SourcingSearchSpec = sourcingSearchSpecSchema.parse({
  filters: [
    {
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: ["Founding Account Executive"],
    },
  ],
  ranking: [],
  sort: "stable",
});

function call(kind: string, queries: readonly string[]): SourcingChatToolCall {
  return Object.freeze({
    callId: `call-${kind}-${queries.join("-")}`,
    name: "resolve",
    rawArguments: JSON.stringify({ kind, queries }),
  });
}

function previewCall(
  spec: unknown = titleFilterSpec,
  sample = 5,
): SourcingChatToolCall {
  return Object.freeze({
    callId: `preview-${Math.random().toString(36).slice(2)}`,
    name: "preview_people",
    rawArguments: JSON.stringify({ sample, spec }),
  });
}

function admittingPort(
  overrides: Partial<SourcingChatToolExecutorPort> = {},
): SourcingChatToolExecutorPort {
  return Object.freeze({
    admitSourcingChatLookup: vi.fn().mockResolvedValue({ outcome: "admitted" }),
    recordSourcingChatTurnProgress: vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" }),
    ...overrides,
  });
}

function resolvingPort(
  overrides: Partial<SourcingResolvePort> = {},
): SourcingResolvePort {
  return Object.freeze({
    resolveCompanies: vi.fn().mockResolvedValue({
      outcome: "answered",
      results: [
        {
          droppedCount: 0,
          matches: [
            {
              companyId: 101,
              confidence: 0.98,
              domain: "ramp.com",
              name: "Ramp",
            },
          ],
          query: "Ramp",
        },
      ],
    }),
    suggestValues: vi.fn().mockResolvedValue({
      outcome: "answered",
      results: [
        { field: "current_title", suggestions: ["Head of Engineering"] },
      ],
    }),
    ...overrides,
  });
}

const syntheticPreviewRow = Object.freeze({
  basic_profile: Object.freeze({
    current_title: "Founding Account Executive",
    headline: "Founding AE @ Synthetic Fintech Co",
    location: "New York, NY",
    name: "Synthetic Sample Person",
  }),
  crustdata_person_id: "crust-synthetic-preview-1",
  education: Object.freeze({
    schools: Object.freeze([
      Object.freeze({
        degree: "Model-excluded degree",
        description: "Model-excluded school description",
        location: Object.freeze({ raw: "Model-excluded school location" }),
        school: "Synthetic University",
      }),
    ]),
  }),
  experience: Object.freeze({
    employment_details: Object.freeze({
      current: Object.freeze([]),
      past: Object.freeze([]),
    }),
  }),
  professional_network: Object.freeze({}),
  social_handles: Object.freeze({
    professional_network_identifier: Object.freeze({
      profile_url: "https://www.linkedin.com/in/synthetic-sample-person",
    }),
  }),
});

function previewingPort(
  overrides: Partial<SourcingPeoplePreviewPort> = {},
): SourcingPeoplePreviewPort {
  return Object.freeze({
    provider: "crust" as const,
    previewPeople: vi.fn().mockResolvedValue({
      creditsUsedMilli: 30,
      dispatched: true,
      outcome: "accepted" as const,
      profiles: [syntheticPreviewRow],
      remarks: [],
      totalCount: 1_240,
      totalCountRelation: null,
    }),
    ...overrides,
  });
}

function exploringPort(
  overrides: Partial<SourcingExploreValuesPort> = {},
): SourcingExploreValuesPort {
  return Object.freeze({
    exploreValues: vi.fn().mockResolvedValue({
      outcome: "answered",
      values: ["Founding Account Executive", "Account Executive"],
    }),
    ...overrides,
  });
}

function exploreCall(
  field: string = "current_title",
  query: string | null = "founding",
): SourcingChatToolCall {
  return Object.freeze({
    callId: `explore-${field}-${String(query)}-${Math.random().toString(36).slice(2)}`,
    name: "explore_values",
    rawArguments: JSON.stringify({ field, query }),
  });
}

const syntheticFoundCompany = Object.freeze({
  acquisitionStatus: null,
  companyId: 202,
  growth12mPercent: 220,
  growth3mPercent: 40,
  growth6mPercent: 90,
  headcount: 120,
  lastFundingRoundType: "series_a",
  lastFundraiseOn: "2026-03-12",
  name: "Synthetic Fast Co",
});

/** PRO-299 (P0b): a company name that fails `isCanonicalWireLiteral`, shaped
 * after the real 2026-09-25 production case (Crustdata company 1257933,
 * `"Zerocoder | All top AI models in one place l AI Academy l AI Experts"`)
 * with an invented id and name -- never real company data in a fixture. */
const pipeNamedCompanyMatch = Object.freeze({
  companyId: 1_257_933,
  confidence: 0.9,
  domain: null,
  name: "Synthetic Zerocoder | All top AI models in one place l AI Academy l AI Experts",
});

/** A trailing space fails `isCanonicalWireLiteral`'s trim-stable rule --
 * proving the drop is the full literal check, not a pipe-character special
 * case. */
const trailingSpaceCompanyMatch = Object.freeze({
  companyId: 1_257_934,
  confidence: 0.9,
  domain: null,
  name: "Synthetic Beacon Co ",
});

const pipeNamedFoundCompany = Object.freeze({
  acquisitionStatus: null,
  companyId: 1_257_933,
  growth12mPercent: null,
  growth3mPercent: null,
  growth6mPercent: null,
  headcount: null,
  lastFundingRoundType: null,
  lastFundraiseOn: null,
  name: "Synthetic Zerocoder | All top AI models in one place l AI Academy l AI Experts",
});

function findCompaniesPort(
  overrides: Partial<SourcingFindCompaniesPort> = {},
): SourcingFindCompaniesPort {
  return Object.freeze({
    provider: "crust" as const,
    findCompanies: vi.fn().mockResolvedValue({
      companies: [syntheticFoundCompany],
      creditsUsedMilli: 60,
      dispatched: true,
      droppedCount: 0,
      outcome: "accepted" as const,
      totalCount: 4_753,
    }),
    ...overrides,
  });
}

function findCompaniesCall(
  filters: unknown = [
    { field: "headcount", max: null, min: "50", values: null },
  ],
  limit = 10,
): SourcingChatToolCall {
  return Object.freeze({
    callId: `find-companies-${Math.random().toString(36).slice(2)}`,
    name: "find_companies",
    rawArguments: JSON.stringify({ filters, limit }),
  });
}

function executor(options?: {
  baseSpec?: SourcingSearchSpec | null;
  explore?: Partial<SourcingExploreValuesPort>;
  findCompanies?: Partial<SourcingFindCompaniesPort>;
  port?: Partial<SourcingChatToolExecutorPort>;
  preview?: Partial<SourcingPeoplePreviewPort>;
  resolve?: Partial<SourcingResolvePort>;
}) {
  return createSourcingChatToolExecutor({
    baseSpec: options?.baseSpec ?? null,
    baseVersionEstimated: false,
    claim,
    clock,
    companyFacts: null,
    explore: exploringPort(options?.explore),
    findCompanies: findCompaniesPort(options?.findCompanies),
    port: admittingPort(options?.port),
    preview: previewingPort(options?.preview),
    resolve: resolvingPort(options?.resolve),
  });
}

describe("tool definitions", () => {
  it("offers all four strict function tools when every port is configured", () => {
    const tools = executor();
    expect(tools.toolSet.definitions).toHaveLength(4);
    expect(tools.toolSet.definitions.map((d) => d.name)).toEqual([
      "resolve",
      "preview_people",
      "explore_values",
      "find_companies",
    ]);
    for (const definition of tools.toolSet.definitions) {
      expect(definition.strict).toBe(true);
    }
  });

  it("offers no tools when every port is the unavailable sentinel", () => {
    const tools = createSourcingChatToolExecutor({
      baseSpec: null,
      baseVersionEstimated: false,
      claim,
      clock,
      companyFacts: null,
      explore: unavailableSourcingExploreValues,
      findCompanies: unavailableSourcingFindCompanies,
      port: admittingPort(),
      preview: unavailableSourcingPeoplePreview,
      resolve: unavailableSourcingResolve,
    });
    expect(tools.toolSet.definitions).toHaveLength(0);
  });

  it("offers only preview_people when only that port is configured", () => {
    const tools = createSourcingChatToolExecutor({
      baseSpec: null,
      baseVersionEstimated: false,
      claim,
      clock,
      companyFacts: null,
      explore: unavailableSourcingExploreValues,
      findCompanies: unavailableSourcingFindCompanies,
      port: admittingPort(),
      preview: previewingPort(),
      resolve: unavailableSourcingResolve,
    });
    expect(tools.toolSet.definitions.map((d) => d.name)).toEqual([
      "preview_people",
    ]);
  });

  it("offers only explore_values when only that port is configured", () => {
    const tools = createSourcingChatToolExecutor({
      baseSpec: null,
      baseVersionEstimated: false,
      claim,
      clock,
      companyFacts: null,
      explore: exploringPort(),
      findCompanies: unavailableSourcingFindCompanies,
      port: admittingPort(),
      preview: unavailableSourcingPeoplePreview,
      resolve: unavailableSourcingResolve,
    });
    expect(tools.toolSet.definitions.map((d) => d.name)).toEqual([
      "explore_values",
    ]);
  });
});

describe("resolving a company call", () => {
  it("grounds the returned company ids by their canonical name", async () => {
    const tools = executor();
    const result = await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
    ]);

    expect(result.outcome).toBe("completed");
    expect(tools.groundedCompanies()).toEqual(new Map([[101, "Ramp"]]));
    expect(tools.toolCallCount()).toBe(1);
  });

  it("writes looking_up progress with the deduped query names, then resets to drafting_filters", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" });
    const tools = executor({ port: { recordSourcingChatTurnProgress } });
    await tools.toolSet.executeRound([call("company", ["Ramp", "Ramp"])]);

    expect(recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(1, {
      claimToken: claim.claimToken,
      creditsUsedMilli: 0,
      jobId: claim.jobId,
      progressDetail: "Ramp",
      progressLabel: "looking_up",
      toolCallCount: 0,
    });
    expect(recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(2, {
      claimToken: claim.claimToken,
      creditsUsedMilli: 0,
      jobId: claim.jobId,
      progressDetail: null,
      progressLabel: "drafting_filters",
      toolCallCount: 1,
    });
  });

  it("drops a match whose canonical name fails the filter-value literal rule, counting it and excluding it from grounding and the model-facing output (PRO-299)", async () => {
    const resolveCompanies = vi.fn().mockResolvedValue({
      outcome: "answered",
      results: [
        {
          droppedCount: 0,
          matches: [
            {
              companyId: 101,
              confidence: 0.98,
              domain: "ramp.com",
              name: "Ramp",
            },
            pipeNamedCompanyMatch,
          ],
          query: "Ramp",
        },
      ],
    });
    const tools = executor({ resolve: { resolveCompanies } });
    const result = await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
    ]);

    expect(result.outcome).toBe("completed");
    expect(tools.groundedCompanies()).toEqual(new Map([[101, "Ramp"]]));
    if (result.outcome === "completed") {
      const output = JSON.parse(result.outputs[0]!.output).untrustedToolResult;
      expect(output.results).toHaveLength(1);
      expect(output.results[0].droppedCount).toBe(1);
      expect(
        output.results[0].matches.some(
          (match: { companyId: number }) => match.companyId === 1_257_933,
        ),
      ).toBe(false);
      expect(result.outputs[0]!.output).not.toContain("Zerocoder");
    }
  });

  it("sums the adapter's own reported drops with the ones this call drops itself", async () => {
    const resolveCompanies = vi.fn().mockResolvedValue({
      outcome: "answered",
      results: [
        {
          droppedCount: 1,
          matches: [trailingSpaceCompanyMatch],
          query: "Ramp",
        },
      ],
    });
    const tools = executor({ resolve: { resolveCompanies } });
    const result = await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      const output = JSON.parse(result.outputs[0]!.output).untrustedToolResult;
      expect(output.results[0].droppedCount).toBe(2);
    }
  });
});

describe("resolving a non-company call", () => {
  it("calls suggestValues once per deduped query and labels results by field", async () => {
    const suggestValues = vi.fn().mockResolvedValue({
      outcome: "answered",
      results: [{ field: "current_title", suggestions: ["Head of Sales"] }],
    });
    const tools = executor({ resolve: { suggestValues } });
    const result = await tools.toolSet.executeRound([
      call("title", ["Head of Sales", "Head of Sales"]),
    ]);

    expect(result.outcome).toBe("completed");
    expect(suggestValues).toHaveBeenCalledTimes(1);
    expect(suggestValues).toHaveBeenCalledWith(
      "title",
      "Head of Sales",
      expect.objectContaining({ correlationId: claim.jobId }),
    );
  });
});

describe("argument validation", () => {
  it("refuses invalid JSON without calling the resolve port, but still counts the call", async () => {
    const resolveCompanies = vi.fn();
    const tools = executor({ resolve: { resolveCompanies } });
    const result = await tools.toolSet.executeRound([
      Object.freeze({
        callId: "bad-json",
        name: "resolve",
        rawArguments: "not json",
      }),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "invalid_arguments" },
      });
    }
    expect(resolveCompanies).not.toHaveBeenCalled();
    expect(tools.toolCallCount()).toBe(1);
  });

  it("refuses a call missing required fields as invalid_arguments", async () => {
    const tools = executor();
    const result = await tools.toolSet.executeRound([
      Object.freeze({
        callId: "missing-kind",
        name: "resolve",
        rawArguments: JSON.stringify({ queries: ["Ramp"] }),
      }),
    ]);
    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "invalid_arguments" },
      });
    }
  });

  it("refuses an unrecognised tool name as invalid_arguments, still burning a call", async () => {
    const tools = executor();
    const result = await tools.toolSet.executeRound([
      Object.freeze({
        callId: "unknown-tool",
        name: "not_a_real_tool",
        rawArguments: "{}",
      }),
    ]);
    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "invalid_arguments" },
      });
    }
    expect(tools.toolCallCount()).toBe(1);
  });
});

describe("per-turn caps", () => {
  it("stops executing new calls once the eight-call cap is reached, without a progress call name for the skipped ones", async () => {
    const tools = executor();
    const calls = Array.from({ length: 9 }, (_, index) =>
      call("company", [`Company ${index}`]),
    );
    const result = await tools.toolSet.executeRound(calls);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(result.outputs).toHaveLength(9);
      expect(JSON.parse(result.outputs[8]!.output)).toEqual({
        untrustedToolResult: { status: "cap_reached" },
      });
    }
    expect(tools.toolCallCount()).toBe(8);
  });

  it("caps at twenty-five total queries across calls in the same round (each call itself carries at most ten)", async () => {
    const tools = executor();
    const tenQueries = (label: string) =>
      Array.from({ length: 10 }, (_, index) => `${label} ${index}`);
    const result = await tools.toolSet.executeRound([
      call("company", tenQueries("First")),
      call("company", tenQueries("Second")),
      call("company", tenQueries("Third")),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(result.outputs).toHaveLength(3);
      expect(
        JSON.parse(result.outputs[0]!.output).untrustedToolResult,
      ).not.toEqual({ status: "cap_reached" });
      expect(
        JSON.parse(result.outputs[1]!.output).untrustedToolResult,
      ).not.toEqual({ status: "cap_reached" });
      expect(JSON.parse(result.outputs[2]!.output)).toEqual({
        untrustedToolResult: { status: "cap_reached" },
      });
    }
  });
});

describe("gate admission", () => {
  it("reports unavailable to the model when the gate answers waiting, without aborting the loop", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "waiting" });
    const tools = executor({ port: { admitSourcingChatLookup } });
    const result = await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "unavailable" },
      });
    }
    expect(tools.groundedCompanies().size).toBe(0);
  });

  it("aborts the whole round and turn when admission reports the claim is stale", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "stale" });
    const tools = executor({ port: { admitSourcingChatLookup } });
    const result = await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
    ]);

    expect(result).toStrictEqual({ outcome: "stale" });
    expect(tools.isStale()).toBe(true);
  });

  it("aborts on not_found the same as stale", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" });
    const tools = executor({ port: { admitSourcingChatLookup } });
    const result = await tools.toolSet.executeRound([call("title", ["Head"])]);
    expect(result).toStrictEqual({ outcome: "stale" });
  });
});

describe("stale progress writes", () => {
  it("aborts the round when the looking_up progress write is stale", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "stale" });
    const tools = executor({ port: { recordSourcingChatTurnProgress } });
    const result = await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
    ]);
    expect(result).toStrictEqual({ outcome: "stale" });
    expect(tools.isStale()).toBe(true);
  });

  it("refuses every further round once stale", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "stale" });
    const tools = executor({ port: { recordSourcingChatTurnProgress } });
    await tools.toolSet.executeRound([call("company", ["Ramp"])]);
    const second = await tools.toolSet.executeRound([
      call("company", ["Robinhood"]),
    ]);
    expect(second).toStrictEqual({ outcome: "stale" });
  });
});

describe("an empty round", () => {
  it("completes with no outputs and writes no progress", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" });
    const tools = executor({ port: { recordSourcingChatTurnProgress } });
    const result = await tools.toolSet.executeRound([]);
    expect(result).toStrictEqual({
      outcome: "completed",
      outputs: [],
      toolCallCount: 0,
    });
    expect(recordSourcingChatTurnProgress).not.toHaveBeenCalled();
  });
});

describe("preview_people (F9, PRO-259)", () => {
  it("writes previewing_people progress with no detail", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" });
    const tools = executor({ port: { recordSourcingChatTurnProgress } });
    await tools.toolSet.executeRound([previewCall()]);

    expect(recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(1, {
      claimToken: claim.claimToken,
      creditsUsedMilli: 0,
      jobId: claim.jobId,
      progressDetail: null,
      progressLabel: "previewing_people",
      toolCallCount: 0,
    });
  });

  it("prefers looking_up over previewing_people when both a resolve and a preview call share a round", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" });
    const tools = executor({ port: { recordSourcingChatTurnProgress } });
    await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
      previewCall(),
    ]);

    expect(recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ progressLabel: "looking_up" }),
    );
  });

  it("calls the preview port with the compiled filters and requested sample size", async () => {
    const previewPeople = vi.fn().mockResolvedValue({
      creditsUsedMilli: 30,
      dispatched: true,
      outcome: "accepted",
      profiles: [syntheticPreviewRow],
      remarks: [],
      totalCount: 1_240,
      totalCountRelation: null,
    });
    const tools = executor({ preview: { previewPeople } });
    const result = await tools.toolSet.executeRound([
      previewCall(titleFilterSpec, 7),
    ]);

    expect(result.outcome).toBe("completed");
    expect(previewPeople).toHaveBeenCalledTimes(1);
    expect(previewPeople).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 7 }),
      expect.objectContaining({ correlationId: claim.jobId }),
    );
    if (result.outcome === "completed") {
      const output = JSON.parse(result.outputs[0]!.output).untrustedToolResult;
      expect(output.matchCount).toBe(1_240);
      expect(output.matchCountRelation).toBeNull();
      expect(output.remarks).toEqual([]);
      expect(output.samples).toHaveLength(1);
      // The model never sees a sample's name, URL, photo or provider id.
      expect(output.samples[0]).not.toHaveProperty("fullName");
      expect(output.samples[0]).not.toHaveProperty("linkedinUrl");
      expect(output.samples[0]).not.toHaveProperty("providerPersonId");
      expect(JSON.stringify(output.samples[0])).not.toContain("Model-excluded");
      expect(output.samples[0]).toMatchObject({
        currentTitle: "Founding Account Executive",
        headline: "Founding AE @ Synthetic Fintech Co",
        schools: [
          {
            endDate: null,
            name: "Synthetic University",
            startDate: null,
          },
        ],
      });
    }
  });

  it("keeps the last accepted preview's compiled filters and stored samples with identity fields", async () => {
    const tools = executor();
    await tools.toolSet.executeRound([previewCall(titleFilterSpec, 5)]);

    const last = tools.lastPreview();
    expect(last).not.toBeNull();
    expect(last?.preview.matchCount).toBe(1_240);
    expect(last?.preview.samples).toEqual([
      {
        currentCompanyName: null,
        currentTitle: "Founding Account Executive",
        fullName: "Synthetic Sample Person",
        linkedinUrl: "https://www.linkedin.com/in/synthetic-sample-person",
      },
    ]);
  });

  it("accumulates known credits across calls without guessing unknown ones", async () => {
    const previewPeople = vi
      .fn()
      .mockResolvedValueOnce({
        creditsUsedMilli: 30,
        dispatched: true,
        outcome: "accepted",
        profiles: [],
        remarks: [],
        totalCount: 0,
        totalCountRelation: null,
      })
      .mockResolvedValueOnce({
        creditsUsedMilli: null,
        dispatched: true,
        outcome: "ambiguous",
      });
    const tools = executor({ preview: { previewPeople } });
    await tools.toolSet.executeRound([previewCall()]);
    await tools.toolSet.executeRound([previewCall()]);

    expect(tools.creditsUsedMilli()).toBe(30);
  });

  it("spends the preview cap on a failed or ambiguous call, never retrying it", async () => {
    const previewPeople = vi.fn().mockResolvedValue({
      creditsUsedMilli: null,
      dispatched: true,
      outcome: "ambiguous",
    });
    const tools = executor({ preview: { previewPeople } });
    await tools.toolSet.executeRound([previewCall()]);
    await tools.toolSet.executeRound([previewCall()]);
    await tools.toolSet.executeRound([previewCall()]);
    expect(previewPeople).toHaveBeenCalledTimes(3);

    const result = await tools.toolSet.executeRound([previewCall()]);
    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "cap_reached" },
      });
    }
    expect(previewPeople).toHaveBeenCalledTimes(3);
  });

  it("refuses a draft spec naming an ungrounded company id, without calling the preview port", async () => {
    const previewPeople = vi.fn();
    const tools = executor({ preview: { previewPeople } });
    const specWithUngroundedCompany: SourcingSearchSpec =
      sourcingSearchSpecSchema.parse({
        ...titleFilterSpec,
        filters: [
          {
            companyIds: [999_999],
            field: "past_company",
            max: null,
            min: null,
            mode: "include",
            radiusKm: null,
            values: ["Unknown Co"],
          },
        ],
      });
    const result = await tools.toolSet.executeRound([
      previewCall(specWithUngroundedCompany),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "ungrounded_company" },
      });
    }
    expect(previewPeople).not.toHaveBeenCalled();
  });

  it("allows a draft naming a company id already known from the base spec", async () => {
    const baseSpec: SourcingSearchSpec = sourcingSearchSpecSchema.parse({
      ...titleFilterSpec,
      filters: [
        {
          companyIds: [101],
          field: "past_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Ramp"],
        },
      ],
    });
    const previewPeople = vi.fn().mockResolvedValue({
      creditsUsedMilli: 30,
      dispatched: true,
      outcome: "accepted",
      profiles: [],
      remarks: [],
      totalCount: 0,
      totalCountRelation: null,
    });
    const tools = executor({ baseSpec, preview: { previewPeople } });
    const result = await tools.toolSet.executeRound([previewCall(baseSpec)]);

    expect(result.outcome).toBe("completed");
    expect(previewPeople).toHaveBeenCalledTimes(1);
  });

  it("fills a draft's grounded companyIds with null values before validating, reaching the preview port instead of invalid_arguments", async () => {
    const previewPeople = vi.fn().mockResolvedValue({
      creditsUsedMilli: 30,
      dispatched: true,
      outcome: "accepted",
      profiles: [],
      remarks: [],
      totalCount: 0,
      totalCountRelation: null,
    });
    const tools = executor({ preview: { previewPeople } });
    // The model-facing schema is nullable everywhere in strict mode, so
    // `values: null` beside a grounded `companyIds` is a legal model answer.
    const draftWithNullValues = {
      filters: [
        {
          companyIds: [101],
          field: "past_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: null,
        },
      ],
      ranking: [],
      sort: "stable",
    };

    // The "Ramp" resolve call grounds company id 101 (see `resolvingPort`)
    // before the preview call in the same round consumes it.
    const result = await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
      previewCall(draftWithNullValues),
    ]);

    expect(result.outcome).toBe("completed");
    expect(previewPeople).toHaveBeenCalledTimes(1);
    if (result.outcome === "completed") {
      const previewOutput = JSON.parse(
        result.outputs[1]!.output,
      ).untrustedToolResult;
      expect(previewOutput.status).toBeUndefined();
      expect(previewOutput.matchCount).toBe(0);
    }
  });

  it("refuses a spec with no filters as spec_invalid, without calling the preview port", async () => {
    const previewPeople = vi.fn();
    const tools = executor({ preview: { previewPeople } });
    const emptySpec: SourcingSearchSpec = sourcingSearchSpecSchema.parse({
      filters: [],
      ranking: [],
      sort: "stable",
    });
    const result = await tools.toolSet.executeRound([previewCall(emptySpec)]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(
        JSON.parse(result.outputs[0]!.output).untrustedToolResult,
      ).toMatchObject({ status: "spec_invalid" });
    }
    expect(previewPeople).not.toHaveBeenCalled();
  });

  it("admits the search endpoint through the shared gate", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "admitted" });
    const tools = executor({ port: { admitSourcingChatLookup } });
    await tools.toolSet.executeRound([previewCall()]);

    expect(admitSourcingChatLookup).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: "search" }),
    );
  });

  it("aborts the whole round and turn when the search gate reports the claim is stale", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "stale" });
    const previewPeople = vi.fn();
    const tools = executor({
      port: { admitSourcingChatLookup },
      preview: { previewPeople },
    });
    const result = await tools.toolSet.executeRound([previewCall()]);

    expect(result).toStrictEqual({ outcome: "stale" });
    expect(previewPeople).not.toHaveBeenCalled();
  });
});

describe("find_companies (F11, PRO-261)", () => {
  it("writes finding_companies progress with no detail", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" });
    const tools = executor({ port: { recordSourcingChatTurnProgress } });
    await tools.toolSet.executeRound([findCompaniesCall()]);

    expect(recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(1, {
      claimToken: claim.claimToken,
      creditsUsedMilli: 0,
      jobId: claim.jobId,
      progressDetail: null,
      progressLabel: "finding_companies",
      toolCallCount: 0,
    });
  });

  it("prefers exploring_values over finding_companies when both share a round", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" });
    const tools = executor({ port: { recordSourcingChatTurnProgress } });
    await tools.toolSet.executeRound([exploreCall(), findCompaniesCall()]);

    expect(recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ progressLabel: "exploring_values" }),
    );
  });

  it("prefers finding_companies over previewing_people when both share a round", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" });
    const tools = executor({ port: { recordSourcingChatTurnProgress } });
    await tools.toolSet.executeRound([findCompaniesCall(), previewCall()]);

    expect(recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ progressLabel: "finding_companies" }),
    );
  });

  it("calls the port with the compiled filters and requested limit, returning the model-facing company shape", async () => {
    const findCompanies = vi.fn().mockResolvedValue({
      companies: [syntheticFoundCompany],
      creditsUsedMilli: 60,
      dispatched: true,
      droppedCount: 0,
      outcome: "accepted",
      totalCount: 4_753,
    });
    const tools = executor({ findCompanies: { findCompanies } });
    const result = await tools.toolSet.executeRound([
      findCompaniesCall(
        [{ field: "headcount", max: null, min: "50", values: null }],
        15,
      ),
    ]);

    expect(result.outcome).toBe("completed");
    expect(findCompanies).toHaveBeenCalledTimes(1);
    expect(findCompanies).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 15 }),
      expect.objectContaining({ correlationId: claim.jobId }),
    );
    if (result.outcome === "completed") {
      const output = JSON.parse(result.outputs[0]!.output).untrustedToolResult;
      expect(output.totalCount).toBe(4_753);
      expect(output.companies).toEqual([syntheticFoundCompany]);
    }
  });

  it("grounds every returned company id to its canonical name", async () => {
    const tools = executor();
    await tools.toolSet.executeRound([findCompaniesCall()]);

    expect(tools.groundedCompanies().get(syntheticFoundCompany.companyId)).toBe(
      syntheticFoundCompany.name,
    );
  });

  it("drops a company row whose canonical name fails the filter-value literal rule, counting it and excluding it from grounding and the model-facing output (PRO-299)", async () => {
    const findCompanies = vi.fn().mockResolvedValue({
      companies: [syntheticFoundCompany, pipeNamedFoundCompany],
      creditsUsedMilli: 60,
      dispatched: true,
      droppedCount: 0,
      outcome: "accepted",
      totalCount: 4_753,
    });
    const tools = executor({ findCompanies: { findCompanies } });
    const result = await tools.toolSet.executeRound([findCompaniesCall()]);

    expect(result.outcome).toBe("completed");
    expect(tools.groundedCompanies().has(pipeNamedFoundCompany.companyId)).toBe(
      false,
    );
    expect(tools.groundedCompanies().get(syntheticFoundCompany.companyId)).toBe(
      syntheticFoundCompany.name,
    );
    if (result.outcome === "completed") {
      const output = JSON.parse(result.outputs[0]!.output).untrustedToolResult;
      expect(output.droppedCount).toBe(1);
      expect(output.companies).toEqual([syntheticFoundCompany]);
      expect(result.outputs[0]!.output).not.toContain("Zerocoder");
    }
  });

  it("sums the adapter's own reported drops with the ones this call drops itself", async () => {
    const findCompanies = vi.fn().mockResolvedValue({
      companies: [pipeNamedFoundCompany],
      creditsUsedMilli: 60,
      dispatched: true,
      droppedCount: 1,
      outcome: "accepted",
      totalCount: 4_753,
    });
    const tools = executor({ findCompanies: { findCompanies } });
    const result = await tools.toolSet.executeRound([findCompaniesCall()]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      const output = JSON.parse(result.outputs[0]!.output).untrustedToolResult;
      expect(output.droppedCount).toBe(2);
    }
  });

  it("is refused as cap_reached before parsing on a second call in the same turn", async () => {
    const findCompanies = vi.fn().mockResolvedValue({
      companies: [syntheticFoundCompany],
      creditsUsedMilli: 60,
      dispatched: true,
      droppedCount: 0,
      outcome: "accepted",
      totalCount: 4_753,
    });
    const tools = executor({ findCompanies: { findCompanies } });
    await tools.toolSet.executeRound([findCompaniesCall()]);
    const result = await tools.toolSet.executeRound([
      findCompaniesCall([
        { field: "acquired", max: null, min: null, values: null },
      ]),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "cap_reached" },
      });
    }
    expect(findCompanies).toHaveBeenCalledTimes(1);
  });

  it("keeps credits spent on a dispatched but ambiguous call, never retrying it", async () => {
    const findCompanies = vi.fn().mockResolvedValue({
      creditsUsedMilli: 60,
      dispatched: true,
      outcome: "ambiguous",
    });
    const tools = executor({ findCompanies: { findCompanies } });
    const result = await tools.toolSet.executeRound([findCompaniesCall()]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "unavailable" },
      });
    }
    expect(tools.creditsUsedMilli()).toBe(60);
    expect(findCompanies).toHaveBeenCalledTimes(1);

    // A second call in the same turn is refused by the cap alone, since one
    // call -- win or lose -- always spends the turn's single slot.
    const second = await tools.toolSet.executeRound([findCompaniesCall()]);
    if (second.outcome === "completed") {
      expect(JSON.parse(second.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "cap_reached" },
      });
    }
    expect(findCompanies).toHaveBeenCalledTimes(1);
  });

  it("refuses an uncompilable filter set without calling the port, spending no credits", async () => {
    const findCompanies = vi.fn();
    const tools = executor({ findCompanies: { findCompanies } });
    const result = await tools.toolSet.executeRound([findCompaniesCall([])]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(
        JSON.parse(result.outputs[0]!.output).untrustedToolResult,
      ).toMatchObject({ status: "invalid_arguments" });
    }
    expect(findCompanies).not.toHaveBeenCalled();
    expect(tools.creditsUsedMilli()).toBe(0);
  });

  it("refuses a duplicate field as filters_invalid without calling the port", async () => {
    const findCompanies = vi.fn();
    const tools = executor({ findCompanies: { findCompanies } });
    const result = await tools.toolSet.executeRound([
      findCompaniesCall([
        { field: "headcount", max: null, min: "50", values: null },
        { field: "headcount", max: "500", min: null, values: null },
      ]),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(
        JSON.parse(result.outputs[0]!.output).untrustedToolResult,
      ).toMatchObject({ status: "filters_invalid", code: "duplicate_field" });
    }
    expect(findCompanies).not.toHaveBeenCalled();
  });

  it("admits the search endpoint through the shared gate", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "admitted" });
    const tools = executor({ port: { admitSourcingChatLookup } });
    await tools.toolSet.executeRound([findCompaniesCall()]);

    expect(admitSourcingChatLookup).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: "search" }),
    );
  });

  it("aborts the whole round and turn when the search gate reports the claim is stale", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "stale" });
    const findCompanies = vi.fn();
    const tools = executor({
      findCompanies: { findCompanies },
      port: { admitSourcingChatLookup },
    });
    const result = await tools.toolSet.executeRound([findCompaniesCall()]);

    expect(result).toStrictEqual({ outcome: "stale" });
    expect(findCompanies).not.toHaveBeenCalled();
  });

  it("spends one of the eight shared tool calls and zero of the twenty-five queries", async () => {
    const tools = executor();
    await tools.toolSet.executeRound([findCompaniesCall()]);

    expect(tools.toolCallCount()).toBe(1);
    // A fourth resolve query still fits well under the twenty-five cap, so
    // this proves find_companies itself never consumed any of that budget.
    const result = await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
    ]);
    expect(result.outcome).toBe("completed");
  });
});

describe("explore_values (F10, PRO-260)", () => {
  it("writes exploring_values progress with no detail", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" });
    const tools = executor({ port: { recordSourcingChatTurnProgress } });
    await tools.toolSet.executeRound([exploreCall()]);

    expect(recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(1, {
      claimToken: claim.claimToken,
      creditsUsedMilli: 0,
      jobId: claim.jobId,
      progressDetail: null,
      progressLabel: "exploring_values",
      toolCallCount: 0,
    });
  });

  it("prefers looking_up over exploring_values when both share a round", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" });
    const tools = executor({ port: { recordSourcingChatTurnProgress } });
    await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
      exploreCall(),
    ]);

    expect(recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ progressLabel: "looking_up" }),
    );
  });

  it("prefers exploring_values over previewing_people when both share a round", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" });
    const tools = executor({ port: { recordSourcingChatTurnProgress } });
    await tools.toolSet.executeRound([exploreCall(), previewCall()]);

    expect(recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ progressLabel: "exploring_values" }),
    );
  });

  it("calls the port with the field and query and returns the returned values", async () => {
    const exploreValues = vi.fn().mockResolvedValue({
      outcome: "answered",
      values: ["Founding Account Executive", "Founding Engineer"],
    });
    const tools = executor({ explore: { exploreValues } });
    const result = await tools.toolSet.executeRound([
      exploreCall("current_title", "founding"),
    ]);

    expect(result.outcome).toBe("completed");
    expect(exploreValues).toHaveBeenCalledWith(
      { field: "current_title", query: "founding" },
      expect.objectContaining({ correlationId: claim.jobId }),
    );
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: {
          field: "current_title",
          query: "founding",
          values: ["Founding Account Executive", "Founding Engineer"],
        },
      });
    }
  });

  it("accepts a null query as the empty-query, most-common-values request", async () => {
    const exploreValues = vi.fn().mockResolvedValue({
      outcome: "answered",
      values: ["Manager", "Director"],
    });
    const tools = executor({ explore: { exploreValues } });
    await tools.toolSet.executeRound([exploreCall("current_title", null)]);

    expect(exploreValues).toHaveBeenCalledWith(
      { field: "current_title", query: null },
      expect.objectContaining({ correlationId: claim.jobId }),
    );
  });

  it("refuses a field outside the explorable allowlist with no provider call", async () => {
    const exploreValues = vi.fn();
    const tools = executor({ explore: { exploreValues } });
    const result = await tools.toolSet.executeRound([
      exploreCall("years_of_experience", null),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      const output = JSON.parse(result.outputs[0]!.output).untrustedToolResult;
      expect(output.status).toBe("unsupported_field");
      expect(output.supportedFields).toContain("current_title");
      expect(output.supportedFields).not.toContain("years_of_experience");
    }
    expect(exploreValues).not.toHaveBeenCalled();
  });

  it("reports a provider rejection as a readable status rather than a turn failure", async () => {
    const exploreValues = vi.fn().mockResolvedValue({ outcome: "rejected" });
    const tools = executor({ explore: { exploreValues } });
    const result = await tools.toolSet.executeRound([exploreCall()]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "provider_rejected" },
      });
    }
  });

  it("reports an unavailable outcome as the generic unavailable status", async () => {
    const exploreValues = vi.fn().mockResolvedValue({ outcome: "unavailable" });
    const tools = executor({ explore: { exploreValues } });
    const result = await tools.toolSet.executeRound([exploreCall()]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "unavailable" },
      });
    }
  });

  it("refuses invalid arguments without calling the port, but still counts the call", async () => {
    const exploreValues = vi.fn();
    const tools = executor({ explore: { exploreValues } });
    const result = await tools.toolSet.executeRound([
      Object.freeze({
        callId: "bad-explore",
        name: "explore_values",
        rawArguments: "not json",
      }),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "invalid_arguments" },
      });
    }
    expect(exploreValues).not.toHaveBeenCalled();
    expect(tools.toolCallCount()).toBe(1);
  });

  it("refuses an empty-string query as invalid_arguments -- null is the only unscoped form", async () => {
    const tools = executor();
    const result = await tools.toolSet.executeRound([
      Object.freeze({
        callId: "empty-query",
        name: "explore_values",
        rawArguments: JSON.stringify({ field: "current_title", query: "" }),
      }),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "invalid_arguments" },
      });
    }
  });

  it("admits the autocomplete endpoint through the shared gate", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "admitted" });
    const tools = executor({ port: { admitSourcingChatLookup } });
    await tools.toolSet.executeRound([exploreCall()]);

    expect(admitSourcingChatLookup).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: "autocomplete" }),
    );
  });

  it("reports unavailable to the model when the gate answers waiting, without aborting the loop", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "waiting" });
    const exploreValues = vi.fn();
    const tools = executor({
      explore: { exploreValues },
      port: { admitSourcingChatLookup },
    });
    const result = await tools.toolSet.executeRound([exploreCall()]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "unavailable" },
      });
    }
    expect(exploreValues).not.toHaveBeenCalled();
  });

  it("aborts the whole round and turn when admission reports the claim is stale", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "stale" });
    const tools = executor({ port: { admitSourcingChatLookup } });
    const result = await tools.toolSet.executeRound([exploreCall()]);

    expect(result).toStrictEqual({ outcome: "stale" });
    expect(tools.isStale()).toBe(true);
  });

  it("is refused as cap_reached once other tool calls have already spent the shared twenty-five query cap", async () => {
    // Two resolve calls of ten queries each plus one of five spend exactly
    // 25 queries across only three calls, leaving the eight-call cap
    // nowhere near reached -- so a fourth call's cap_reached here can only
    // be the shared query cap, proving explore_values draws from the same
    // budget as resolve rather than one of its own.
    const tenQueries = (label: string) =>
      Array.from({ length: 10 }, (_, index) => `${label} ${index}`);
    const fiveQueries = Array.from(
      { length: 5 },
      (_, index) => `Extra ${index}`,
    );
    const exploreValues = vi.fn();
    const tools = executor({ explore: { exploreValues } });
    const result = await tools.toolSet.executeRound([
      call("title", tenQueries("First")),
      call("title", tenQueries("Second")),
      call("title", fiveQueries),
      exploreCall(),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(result.outputs).toHaveLength(4);
      expect(JSON.parse(result.outputs[3]!.output)).toEqual({
        untrustedToolResult: { status: "cap_reached" },
      });
    }
    expect(exploreValues).not.toHaveBeenCalled();
  });
});

describe("hostedWebSearch and recordHostedRound (F12, PRO-262)", () => {
  it("offers hostedWebSearch only when resolve is configured", () => {
    const withResolve = executor();
    expect(withResolve.toolSet.hostedWebSearch).not.toBeNull();

    const withoutResolve = createSourcingChatToolExecutor({
      baseSpec: null,
      baseVersionEstimated: false,
      claim,
      clock,
      companyFacts: null,
      explore: unavailableSourcingExploreValues,
      findCompanies: unavailableSourcingFindCompanies,
      port: admittingPort(),
      preview: unavailableSourcingPeoplePreview,
      resolve: unavailableSourcingResolve,
    });
    expect(withoutResolve.toolSet.hostedWebSearch).toBeNull();
  });

  it("starts remainingCalls at the two-search cap", () => {
    const tools = executor();
    expect(tools.toolSet.hostedWebSearch?.remainingCalls()).toBe(2);
  });

  it("shrinks remainingCalls as recordHostedRound spends searches", async () => {
    const tools = executor();
    await tools.toolSet.recordHostedRound({
      sources: [{ title: null, url: "https://example.com/a" }],
      webSearchCalls: 1,
    });
    expect(tools.toolSet.hostedWebSearch?.remainingCalls()).toBe(1);

    await tools.toolSet.recordHostedRound({ sources: [], webSearchCalls: 1 });
    expect(tools.toolSet.hostedWebSearch?.remainingCalls()).toBe(0);
  });

  it("shrinks remainingCalls as the shared eight-call cap is spent by a function tool", async () => {
    const tools = executor();
    await tools.toolSet.executeRound([
      call("title", ["a"]),
      call("title", ["b"]),
      call("title", ["c"]),
      call("title", ["d"]),
      call("title", ["e"]),
      call("title", ["f"]),
      call("title", ["g"]),
    ]);
    // Seven of the shared eight tool calls are already spent, so only one
    // web search call remains even though the web-search-only cap is two.
    expect(tools.toolCallCount()).toBe(7);
    expect(tools.toolSet.hostedWebSearch?.remainingCalls()).toBe(1);
  });

  it("adds to the shared tool_call_count, clamped at eight", async () => {
    const tools = executor();
    const result = await tools.toolSet.recordHostedRound({
      sources: [],
      webSearchCalls: 8,
    });
    expect(result).toEqual({ outcome: "ok", toolCallCount: 8 });
    expect(tools.toolCallCount()).toBe(8);
  });

  it("normalizes, dedupes and caps sources at ten", async () => {
    const tools = executor();
    await tools.toolSet.recordHostedRound({
      sources: [
        { title: "First", url: "https://example.com/a" },
        { title: "Duplicate", url: "https://example.com/a" },
        ...Array.from({ length: 12 }, (_, index) => ({
          title: null,
          url: `https://example.com/extra-${index}`,
        })),
      ],
      webSearchCalls: 1,
    });
    const sources = tools.webSources();
    expect(sources).toHaveLength(10);
    expect(sources[0]).toEqual({
      title: "First",
      url: "https://example.com/a",
    });
  });

  it("drops an unsafe url rather than storing it", async () => {
    const tools = executor();
    await tools.toolSet.recordHostedRound({
      sources: [
        { title: null, url: "http://example.com/insecure" },
        { title: null, url: "https://192.168.1.1/internal" },
        { title: null, url: "https://example.com/safe" },
      ],
      webSearchCalls: 1,
    });
    expect(tools.webSources()).toEqual([
      { title: null, url: "https://example.com/safe" },
    ]);
  });

  it("returns an empty title as null", async () => {
    const tools = executor();
    await tools.toolSet.recordHostedRound({
      sources: [{ title: "   ", url: "https://example.com/a" }],
      webSearchCalls: 1,
    });
    expect(tools.webSources()).toEqual([
      { title: null, url: "https://example.com/a" },
    ]);
  });

  it("reports stale, matching executeRound's own staleness contract, on a refused progress write", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "stale" });
    const tools = executor({
      port: { recordSourcingChatTurnProgress },
    });
    const result = await tools.toolSet.recordHostedRound({
      sources: [],
      webSearchCalls: 1,
    });
    expect(result.outcome).toBe("stale");
    expect(tools.isStale()).toBe(true);
  });

  it("returns an empty webSources() array when no search ran", () => {
    const tools = executor();
    expect(tools.webSources()).toEqual([]);
  });
});

describe("fillGroundedSourcingSpecCompanyNames", () => {
  const pastCompanyFilter = (
    companyIds: readonly number[] | null,
    values: readonly string[] | null | undefined,
  ) =>
    Object.freeze({
      companyIds,
      field: "past_company",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      ...(values === undefined ? {} : { values }),
    });

  it("fills a filter's null values from the grounded map", () => {
    const grounded = new Map([
      [689_494, "Ramp"],
      [631_432, "Robinhood"],
    ]);
    const spec = Object.freeze({
      filters: [pastCompanyFilter([689_494, 631_432], null)],
      ranking: [],
      sort: "stable",
    });

    const filled = fillGroundedSourcingSpecCompanyNames(
      spec,
      grounded,
      null,
    ) as {
      filters: readonly { values: readonly string[] }[];
    };

    expect(filled.filters[0]!.values).toEqual(["Ramp", "Robinhood"]);
  });

  it("fills from the base spec when the id was not resolved this turn", () => {
    const baseSpec: SourcingSearchSpec = sourcingSearchSpecSchema.parse({
      filters: [
        {
          companyIds: [101],
          field: "past_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Ramp"],
        },
      ],
      ranking: [],
      sort: "stable",
    });
    const spec = Object.freeze({
      filters: [pastCompanyFilter([101], null)],
      ranking: [],
      sort: "stable",
    });

    const filled = fillGroundedSourcingSpecCompanyNames(
      spec,
      new Map(),
      baseSpec,
    ) as { filters: readonly { values: readonly string[] }[] };

    expect(filled.filters[0]!.values).toEqual(["Ramp"]);
  });

  it("prefers this turn's grounded name over the base spec's own name for the same id", () => {
    const baseSpec: SourcingSearchSpec = sourcingSearchSpecSchema.parse({
      filters: [
        {
          companyIds: [101],
          field: "past_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Old Ramp Name"],
        },
      ],
      ranking: [],
      sort: "stable",
    });
    const spec = Object.freeze({
      filters: [pastCompanyFilter([101], null)],
      ranking: [],
      sort: "stable",
    });

    const filled = fillGroundedSourcingSpecCompanyNames(
      spec,
      new Map([[101, "Ramp"]]),
      baseSpec,
    ) as { filters: readonly { values: readonly string[] }[] };

    expect(filled.filters[0]!.values).toEqual(["Ramp"]);
  });

  it("leaves an item untouched when any one of its ids is unknown", () => {
    const grounded = new Map([[689_494, "Ramp"]]);
    const filter = pastCompanyFilter([689_494, 631_432], null);
    const spec = Object.freeze({
      filters: [filter],
      ranking: [],
      sort: "stable",
    });

    const filled = fillGroundedSourcingSpecCompanyNames(
      spec,
      grounded,
      null,
    ) as { filters: readonly unknown[] };

    expect(filled.filters[0]).toBe(filter);
  });

  it("leaves an item untouched when it already carries values, including an empty array", () => {
    const grounded = new Map([[689_494, "Ramp"]]);
    const withValues = pastCompanyFilter([689_494], ["Something Else"]);
    const withEmptyValues = pastCompanyFilter([689_494], []);
    const spec = Object.freeze({
      filters: [withValues, withEmptyValues],
      ranking: [],
      sort: "stable",
    });

    const filled = fillGroundedSourcingSpecCompanyNames(
      spec,
      grounded,
      null,
    ) as { filters: readonly unknown[] };

    expect(filled.filters[0]).toBe(withValues);
    expect(filled.filters[1]).toBe(withEmptyValues);
  });

  it("leaves a filter with no companyIds untouched", () => {
    const filter = Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: null,
    });
    const spec = Object.freeze({
      filters: [filter],
      ranking: [],
      sort: "stable",
    });

    const filled = fillGroundedSourcingSpecCompanyNames(
      spec,
      new Map([[689_494, "Ramp"]]),
      null,
    ) as { filters: readonly unknown[] };

    expect(filled.filters[0]).toBe(filter);
  });

  it("fills a ranking criterion's null values the same way as a filter", () => {
    const grounded = new Map([[689_494, "Ramp"]]);
    const criterion = Object.freeze({
      companyIds: [689_494],
      kind: "signal",
      max: null,
      min: null,
      signal: "company_set",
      text: null,
      values: null,
      weight: "high",
    });
    const spec = Object.freeze({
      filters: [],
      ranking: [criterion],
      sort: "stable",
    });

    const filled = fillGroundedSourcingSpecCompanyNames(
      spec,
      grounded,
      null,
    ) as { ranking: readonly { values: readonly string[] }[] };

    expect(filled.ranking[0]!.values).toEqual(["Ramp"]);
  });

  it.each([null, undefined, "not an object", 42, [1, 2, 3]])(
    "passes non-object input %p through unchanged",
    (value) => {
      expect(
        fillGroundedSourcingSpecCompanyNames(
          value,
          new Map([[1, "Anything"]]),
          null,
        ),
      ).toBe(value);
    },
  );

  it("does not mutate its input", () => {
    const filter = pastCompanyFilter([689_494], null);
    const spec = Object.freeze({
      filters: Object.freeze([filter]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    const snapshot = JSON.stringify(spec);

    fillGroundedSourcingSpecCompanyNames(
      spec,
      new Map([[689_494, "Ramp"]]),
      null,
    );

    expect(JSON.stringify(spec)).toBe(snapshot);
  });
});

// S6 (PRO-305), Step 0: the model-facing checklist predicate JSON Schema
// sends every sibling key required and nullable, but each per-kind zod
// schema is `.strict()` and declares only its own kind's keys -- a real
// model reply in that flat shape fails validation before this normalizer
// runs.
describe("normalizeSourcingChecklistPredicateShape (S6, PRO-305, Step 0)", () => {
  function flatSpec(rule: Record<string, unknown>) {
    return {
      kind: "checklist",
      schemaVersion: 1,
      filters: [
        {
          companyIds: null,
          field: "current_title",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["SDR"],
        },
      ],
      ranking: [],
      sort: "stable",
      requirements: [
        {
          id: "req-1",
          label: "A requirement",
          rule,
          allowance: { min: null, max: null },
          origin: "agent",
        },
      ],
      definitions: [],
      notes: { assumptions: [], answers: [] },
    };
  }

  const flatRoleTenureRule = {
    kind: "role_tenure_months",
    quantifier: null,
    definitionId: null,
    companyIds: null,
    values: null,
    scope: null,
    min: 12,
    max: 24,
    text: null,
    minMonths: null,
    value: null,
  };

  it("rejects the model's own flat predicate shape without the normalizer", () => {
    const result = sourcingSearchSpecSchema.safeParse(
      flatSpec(flatRoleTenureRule),
    );
    expect(result.success).toBe(false);
  });

  it("strips the irrelevant null keys so the flat shape parses", () => {
    const normalized = normalizeSourcingChecklistPredicateShape(
      flatSpec(flatRoleTenureRule),
    );
    const result = sourcingSearchSpecSchema.safeParse(normalized);
    expect(result.success).toBe(true);
  });

  it("normalizes a judgement predicate's flat shape too", () => {
    const flatJudgementRule = {
      kind: "judgement",
      quantifier: null,
      definitionId: null,
      companyIds: null,
      values: null,
      scope: null,
      min: null,
      max: null,
      text: "has worked on payments infrastructure",
      minMonths: null,
      value: null,
    };
    const result = sourcingSearchSpecSchema.safeParse(
      normalizeSourcingChecklistPredicateShape(flatSpec(flatJudgementRule)),
    );
    expect(result.success).toBe(true);
  });

  it("normalizes a nested group's own predicate children", () => {
    const nested = flatSpec({
      kind: "group",
      op: "and",
      rules: [
        {
          kind: "employer",
          quantifier: "any",
          definitionId: null,
          companyIds: [1],
          values: ["Ramp"],
          scope: null,
          min: null,
          max: null,
          text: null,
          minMonths: null,
          value: null,
        },
        flatRoleTenureRule,
      ],
    });
    const result = sourcingSearchSpecSchema.safeParse(
      normalizeSourcingChecklistPredicateShape(nested),
    );
    expect(result.success).toBe(true);
  });

  it("leaves a non-null irrelevant key alone so the schema still refuses it", () => {
    const badRule = { ...flatRoleTenureRule, text: "should not be here" };
    const normalized = normalizeSourcingChecklistPredicateShape(
      flatSpec(badRule),
    );
    const result = sourcingSearchSpecSchema.safeParse(normalized);
    expect(result.success).toBe(false);
  });

  const nullFlatKeys = {
    quantifier: null,
    definitionId: null,
    companyIds: null,
    values: null,
    scope: null,
    min: null,
    max: null,
    text: null,
    minMonths: null,
    value: null,
  };

  it.each(["estimated_age", "years_since_graduation", "years_of_experience"])(
    "strips the null value and minMonths keys from a flat %s predicate",
    (kind) => {
      const result = sourcingSearchSpecSchema.safeParse(
        normalizeSourcingChecklistPredicateShape(
          flatSpec({ ...nullFlatKeys, kind, min: 25, max: 35 }),
        ),
      );
      expect(result.success).toBe(true);
    },
  );

  it("parses a flat inferred_gender predicate", () => {
    const normalized = normalizeSourcingChecklistPredicateShape(
      flatSpec({ ...nullFlatKeys, kind: "inferred_gender", value: "female" }),
    );
    const result = sourcingSearchSpecSchema.safeParse(normalized);
    expect(result.success).toBe(true);
  });

  it.each([null, 12])(
    "keeps minMonths %p on a flat employer_definition predicate",
    (minMonths) => {
      const normalized = normalizeSourcingChecklistPredicateShape(
        flatSpec({
          ...nullFlatKeys,
          kind: "employer_definition",
          quantifier: "any",
          definitionId: "high-growth",
          minMonths,
        }),
      ) as { requirements: { rule: Record<string, unknown> }[] };
      expect(normalized.requirements[0]?.rule).toHaveProperty(
        "minMonths",
        minMonths,
      );
    },
  );

  it("leaves a non-null value on a numeric predicate so the schema refuses it", () => {
    const normalized = normalizeSourcingChecklistPredicateShape(
      flatSpec({
        ...nullFlatKeys,
        kind: "estimated_age",
        min: 25,
        max: 35,
        value: "male",
      }),
    );
    expect(sourcingSearchSpecSchema.safeParse(normalized).success).toBe(false);
  });

  it("leaves an already-clean spec untouched", () => {
    const clean = flatSpec({ kind: "role_tenure_months", min: 12, max: 24 });
    expect(normalizeSourcingChecklistPredicateShape(clean)).toEqual(clean);
  });

  it.each([null, undefined, "text", 42, [1, 2, 3]])(
    "passes non-object input %p through unchanged",
    (value) => {
      expect(normalizeSourcingChecklistPredicateShape(value)).toBe(value);
    },
  );

  it("does not mutate its input", () => {
    const spec = flatSpec(flatRoleTenureRule);
    const snapshot = JSON.stringify(spec);
    normalizeSourcingChecklistPredicateShape(spec);
    expect(JSON.stringify(spec)).toBe(snapshot);
  });
});

describe("estimate_checklist argument normalisation (PRO-308)", () => {
  const nullFlatKeys = {
    quantifier: null,
    definitionId: null,
    companyIds: null,
    values: null,
    scope: null,
    min: null,
    max: null,
    text: null,
    minMonths: null,
    value: null,
  };

  const flatChecklist = {
    kind: "checklist",
    schemaVersion: 1,
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        origin: "agent",
        radiusKm: null,
        values: ["Engineer"],
      },
    ],
    ranking: [],
    sort: "stable",
    requirements: [
      {
        id: "age-band",
        label: "Aged 25 to 35",
        rule: { ...nullFlatKeys, kind: "estimated_age", min: 25, max: 35 },
        allowance: { min: null, max: null },
        origin: "agent",
      },
    ],
    definitions: [],
    notes: { assumptions: [], answers: [] },
  };

  it("accepts the model's flat predicate shape (null irrelevant keys) instead of invalid_arguments", async () => {
    const previewPeople = vi.fn().mockResolvedValue({
      creditsUsedMilli: 3_000,
      dispatched: true,
      outcome: "accepted",
      profiles: [],
      remarks: [],
      totalCount: 0,
      totalCountRelation: null,
    });
    const tools = createSourcingChatToolExecutor({
      baseSpec: null,
      baseVersionEstimated: false,
      claim,
      clock,
      companyFacts: {
        clock: { now: () => clock.now(), sleep: async () => undefined },
        provider: {
          enrich: async () => ({ creditsUsedMilli: 0, results: [] }),
          searchByIds: async () => ({ creditsUsedMilli: 0, results: [] }),
        },
        store: {
          admitCompanyFactFetch: async () => ({ outcome: "admitted" as const }),
          loadCompanyFacts: async () => new Map(),
          recordHistory: async () => undefined,
          recordSnapshots: async () => undefined,
          reserveHistory: async () => new Map(),
          reserveSnapshots: async () => new Map(),
        },
      } as never,
      explore: exploringPort(),
      findCompanies: findCompaniesPort(),
      port: admittingPort(),
      preview: previewingPort({ previewPeople }),
      resolve: resolvingPort(),
    });

    const result = await tools.toolSet.executeRound([
      Object.freeze({
        callId: "estimate-flat-1",
        name: "estimate_checklist",
        rawArguments: JSON.stringify({ spec: flatChecklist }),
      }),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      const output = JSON.parse(result.outputs[0]!.output).untrustedToolResult;
      expect(output.status).toBeUndefined();
      expect(output.matchCount).toBeDefined();
    }
    expect(previewPeople).toHaveBeenCalledTimes(1);
  });
});

describe("analysis turns (PRO-467)", () => {
  const nullFlatKeys = {
    quantifier: null,
    definitionId: null,
    companyIds: null,
    values: null,
    scope: null,
    min: null,
    max: null,
    text: null,
    minMonths: null,
    value: null,
  };

  const flatChecklist = {
    kind: "checklist",
    schemaVersion: 1,
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        origin: "agent",
        radiusKm: null,
        values: ["Growth"],
      },
    ],
    ranking: [],
    sort: "stable",
    requirements: [
      {
        id: "senior-tenure",
        label: "At least two years in role",
        rule: { ...nullFlatKeys, kind: "role_tenure_months", min: 24 },
        allowance: { min: null, max: null },
        origin: "agent",
      },
    ],
    definitions: [],
    notes: { assumptions: [], answers: [] },
  };

  // The base spec is what a saved version holds: parsed, then given its
  // derived safe narrowing, exactly as the completion door stores it.
  const baseSpec = deriveSafeNarrowing(
    sourcingChecklistSpecSchema.parse(
      normalizeSourcingChecklistPredicateShape(flatChecklist),
    ),
  );

  const companyFacts = {
    clock: { now: () => clock.now(), sleep: async () => undefined },
    provider: {
      enrich: async () => ({ creditsUsedMilli: 0, results: [] }),
      searchByIds: async () => ({ creditsUsedMilli: 0, results: [] }),
    },
    store: {
      admitCompanyFactFetch: async () => ({ outcome: "admitted" as const }),
      loadCompanyFacts: async () => new Map(),
      recordHistory: async () => undefined,
      recordSnapshots: async () => undefined,
      reserveHistory: async () => new Map(),
      reserveSnapshots: async () => new Map(),
    },
  } as never;

  function estimatingPreview() {
    return vi.fn().mockResolvedValue({
      creditsUsedMilli: 3_000,
      dispatched: true,
      outcome: "accepted",
      profiles: [],
      remarks: [],
      totalCount: 4_000,
      totalCountRelation: null,
    });
  }

  function analysisExecutor(
    options: {
      analysis?: boolean;
      baseVersionEstimated?: boolean;
      previewPeople?: ReturnType<typeof estimatingPreview>;
    } = {},
  ) {
    return createSourcingChatToolExecutor({
      analysis: options.analysis ?? true,
      baseSpec,
      baseVersionEstimated: options.baseVersionEstimated ?? false,
      claim,
      clock,
      companyFacts,
      explore: exploringPort(),
      findCompanies: findCompaniesPort(),
      port: admittingPort(),
      preview: previewingPort({
        previewPeople: options.previewPeople ?? estimatingPreview(),
      }),
      resolve: resolvingPort(),
    });
  }

  function estimateCall(spec: unknown): SourcingChatToolCall {
    return Object.freeze({
      callId: `estimate-analysis-${Math.random().toString(36).slice(2)}`,
      name: "estimate_checklist",
      rawArguments: JSON.stringify({ spec }),
    });
  }

  async function estimateStatus(
    tools: ReturnType<typeof analysisExecutor>,
    spec: unknown,
  ): Promise<string | undefined> {
    const result = await tools.toolSet.executeRound([estimateCall(spec)]);
    expect(result.outcome).toBe("completed");
    if (result.outcome !== "completed") return undefined;
    return JSON.parse(result.outputs[0]!.output).untrustedToolResult.status;
  }

  it("offers only the lookup tools and the estimate, and no hosted web search", () => {
    const analysis = analysisExecutor();
    expect(analysis.toolSet.definitions.map((d) => d.name)).toEqual([
      "resolve",
      "explore_values",
      "estimate_checklist",
    ]);
    expect(analysis.toolSet.hostedWebSearch).toBeNull();

    const message = analysisExecutor({ analysis: false });
    expect(message.toolSet.definitions.map((d) => d.name)).toEqual([
      "resolve",
      "preview_people",
      "explore_values",
      "find_companies",
      "estimate_checklist",
    ]);
    expect(message.toolSet.hostedWebSearch).not.toBeNull();
  });

  it("answers preview_people and find_companies as unavailable without calling a provider", async () => {
    const previewPeople = estimatingPreview();
    const findCompanies = vi.fn();
    const tools = createSourcingChatToolExecutor({
      analysis: true,
      baseSpec,
      baseVersionEstimated: false,
      claim,
      clock,
      companyFacts,
      explore: exploringPort(),
      findCompanies: findCompaniesPort({ findCompanies }),
      port: admittingPort(),
      preview: previewingPort({ previewPeople }),
      resolve: resolvingPort(),
    });
    const result = await tools.toolSet.executeRound([
      previewCall(),
      findCompaniesCall(),
    ]);
    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      for (const output of result.outputs) {
        expect(JSON.parse(output.output).untrustedToolResult.status).toBe(
          "unavailable",
        );
      }
    }
    expect(previewPeople).not.toHaveBeenCalled();
    expect(findCompanies).not.toHaveBeenCalled();
  });

  it("estimates the stored base spec and keeps that estimate as the turn's last", async () => {
    const previewPeople = estimatingPreview();
    const tools = analysisExecutor({ previewPeople });
    expect(await estimateStatus(tools, flatChecklist)).toBeUndefined();
    expect(previewPeople).toHaveBeenCalledTimes(1);
    expect(tools.lastEstimate()).not.toBeNull();
    expect(tools.creditsUsedMilli()).toBeGreaterThan(0);
  });

  it("treats a rewritten note as the same strategy", async () => {
    const previewPeople = estimatingPreview();
    const tools = analysisExecutor({ previewPeople });
    const reworded = {
      ...flatChecklist,
      notes: { assumptions: ["A note the model reworded."], answers: [] },
    };
    expect(await estimateStatus(tools, reworded)).toBeUndefined();
    expect(previewPeople).toHaveBeenCalledTimes(1);
  });

  it("refuses to estimate a spec that is not the current strategy, without a provider call", async () => {
    const previewPeople = estimatingPreview();
    const tools = analysisExecutor({ previewPeople });
    const hypothetical = {
      ...flatChecklist,
      requirements: [
        {
          ...flatChecklist.requirements[0]!,
          rule: { ...nullFlatKeys, kind: "role_tenure_months", min: 36 },
        },
      ],
    };
    expect(await estimateStatus(tools, hypothetical)).toBe(
      "not_current_strategy",
    );
    expect(previewPeople).not.toHaveBeenCalled();
    expect(tools.lastEstimate()).toBeNull();
    expect(tools.creditsUsedMilli()).toBe(0);
  });

  it("refuses a second estimate of a base version that already has one", async () => {
    const previewPeople = estimatingPreview();
    const tools = analysisExecutor({
      baseVersionEstimated: true,
      previewPeople,
    });
    expect(await estimateStatus(tools, flatChecklist)).toBe("unchanged");
    expect(previewPeople).not.toHaveBeenCalled();
    expect(tools.lastEstimate()).toBeNull();
  });

  it("still lets a message turn estimate a changed spec", async () => {
    const previewPeople = estimatingPreview();
    const tools = analysisExecutor({ analysis: false, previewPeople });
    const changed = {
      ...flatChecklist,
      requirements: [
        {
          ...flatChecklist.requirements[0]!,
          rule: { ...nullFlatKeys, kind: "role_tenure_months", min: 36 },
        },
      ],
    };
    expect(await estimateStatus(tools, changed)).toBeUndefined();
    expect(previewPeople).toHaveBeenCalledTimes(1);
  });
});
