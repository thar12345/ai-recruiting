import { describe, expect, it, vi } from "vitest";

import {
  createSourcingChatToolExecutor,
  type SourcingChatToolCall,
  type SourcingChatToolExecutorPort,
} from "../src/sourcing-chat-tools.ts";
import { unavailableSourcingCompanyLookup } from "../src/sourcing-company-lookup-port.ts";
import { unavailableSourcingExploreValues } from "../src/sourcing-explore-values-port.ts";
import { unavailableSourcingFindCompanies } from "../src/sourcing-find-companies-port.ts";
import { unavailableSourcingPeoplePreview } from "../src/sourcing-people-preview-port.ts";
import { unavailableSourcingResolve } from "../src/sourcing-resolve-port.ts";
import {
  acceptedLookup,
  admission,
  ambiguousLookup,
  lookupPort,
  rateLimitedLookup,
  syntheticCompany,
} from "./sourcing-chat-v6-fixtures.ts";

const claim = Object.freeze({
  claimToken: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  jobId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
});
const clock = Object.freeze({
  now: () => new Date("2026-10-31T00:00:00.000Z"),
});

function progressPort(
  overrides: Partial<SourcingChatToolExecutorPort> = {},
): SourcingChatToolExecutorPort & {
  recordSourcingChatTurnProgress: ReturnType<typeof vi.fn>;
} {
  return {
    admitSourcingChatLookup: vi.fn().mockResolvedValue({ outcome: "admitted" }),
    recordSourcingChatTurnProgress: vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" }),
    ...overrides,
  } as never;
}

function executor(
  config: Partial<Parameters<typeof createSourcingChatToolExecutor>[0]> = {},
) {
  const port = progressPort();
  const gate = admission();
  const lookup = lookupPort();
  const spend = {
    recordSourcingChatTurnSpend: vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" }),
  };
  const built = createSourcingChatToolExecutor({
    baseSpec: null,
    baseVersionEstimated: false,
    claim,
    clock,
    companyFacts: null,
    companyLookup: lookup,
    exaAdmission: gate,
    explore: unavailableSourcingExploreValues,
    findCompanies: unavailableSourcingFindCompanies,
    port,
    preview: unavailableSourcingPeoplePreview,
    resolve: unavailableSourcingResolve,
    sleep: () => Promise.resolve(),
    spend,
    v6: true,
    ...config,
  });
  return { built, gate, lookup, port, spend };
}

let counter = 0;
function lookupCall(
  query = "seed-stage fintech startups",
  numResults = 5,
  name = "company_lookup",
): SourcingChatToolCall {
  counter += 1;
  return {
    callId: `call-${String(counter)}`,
    name,
    rawArguments: JSON.stringify({ numResults, query }),
  };
}

const statusOf = (output: string): unknown =>
  (JSON.parse(output) as { untrustedToolResult: { status?: string } })
    .untrustedToolResult.status;

describe("a search-provider tool set", () => {
  it("offers exactly company_lookup and the hosted web search", () => {
    const { built } = executor();
    expect(
      built.toolSet.definitions.map((definition) => definition.name),
    ).toEqual(["company_lookup"]);
    expect(built.toolSet.definitions[0]?.description.length).toBeGreaterThan(
      40,
    );
    expect(built.toolSet.hostedWebSearch?.remainingCalls()).toBe(2);
    expect(built.toolSet.maximumCalls).toBe(12);
  });

  it("offers neither tool without a company lookup", () => {
    const { built } = executor({
      companyLookup: unavailableSourcingCompanyLookup,
    });
    expect(built.toolSet.definitions).toEqual([]);
    expect(built.toolSet.hostedWebSearch).toBeNull();
  });

  it("never offers a Crust-era tool, whatever ports it is given", () => {
    const { built } = executor({
      explore: { exploreValues: vi.fn() },
      findCompanies: { findCompanies: vi.fn() },
      preview: { previewPeople: vi.fn() },
      resolve: { resolveCompanies: vi.fn(), suggestValues: vi.fn() },
    } as never);
    expect(
      built.toolSet.definitions.map((definition) => definition.name),
    ).toEqual(["company_lookup"]);
  });
});

describe("company_lookup", () => {
  it("dispatches an admitted lookup and wraps the facts as untrusted data", async () => {
    const { built, gate, lookup, port, spend } = executor();
    const result = await built.toolSet.executeRound([lookupCall()]);
    expect(result.outcome).toBe("completed");
    if (result.outcome !== "completed") return;
    const body = JSON.parse(result.outputs[0]!.output) as {
      untrustedToolResult: {
        companies: Record<string, unknown>[];
        droppedCount: number;
      };
    };
    expect(body.untrustedToolResult.companies[0]).toEqual({
      foundedYear: 2018,
      fundingTotalUsd: 12_000_000,
      headcount: 120,
      headquarters: { city: "Synthetic City", country: "Nowhere" },
      latestRound: {
        amountUsd: 9_000_000,
        date: "2024-05-01",
        name: "Series A",
      },
      name: "Northwind Synthetic 1",
      providerCompanyId: "synthetic-company-1",
    });
    expect(gate.admitExaCompanyLookup).toHaveBeenCalledOnce();
    expect(lookup.lookup).toHaveBeenCalledWith(
      { numResults: 5, query: "seed-stage fintech startups" },
      expect.objectContaining({ correlationId: claim.jobId }),
    );
    expect(built.groundedProviderCompanies()).toEqual(
      new Map([["synthetic-company-1", "Northwind Synthetic 1"]]),
    );
    expect(built.costMicroUsd()).toBe(7_000);
    expect(spend.recordSourcingChatTurnSpend).toHaveBeenCalledExactlyOnceWith({
      costMicroUsd: 7_000,
      jobId: claim.jobId,
    });
    expect(port.recordSourcingChatTurnProgress).toHaveBeenCalledWith(
      expect.objectContaining({ progressLabel: "looking_up_companies" }),
    );
    expect(port.recordSourcingChatTurnProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({
        progressDetail: null,
        progressLabel: "drafting_proposal",
        toolCallCount: 1,
      }),
    );
  });

  it("caps lookups at ten a turn and dispatches no eleventh", async () => {
    const { built, lookup } = executor();
    for (let index = 0; index < 10; index += 1) {
      await built.toolSet.executeRound([lookupCall(`query ${String(index)}`)]);
    }
    const result = await built.toolSet.executeRound([lookupCall("one more")]);
    expect(result.outcome).toBe("completed");
    if (result.outcome !== "completed") return;
    expect(statusOf(result.outputs[0]!.output)).toBe("cap_reached");
    expect(lookup.lookup).toHaveBeenCalledTimes(10);
  });

  it("answers invalid_arguments to a call outside the schema, with no dispatch", async () => {
    const { built, gate, lookup } = executor();
    const result = await built.toolSet.executeRound([
      { callId: "bad", name: "company_lookup", rawArguments: '{"query":"x"}' },
      lookupCall("ok", 11),
      { callId: "other", name: "resolve", rawArguments: "{}" },
    ]);
    expect(result.outcome).toBe("completed");
    if (result.outcome !== "completed") return;
    expect(result.outputs.map((output) => statusOf(output.output))).toEqual([
      "invalid_arguments",
      "invalid_arguments",
      "invalid_arguments",
    ]);
    expect(gate.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(lookup.lookup).not.toHaveBeenCalled();
  });

  it("records the cooldown a 429 reports and tells the model it was rate limited", async () => {
    const { built, gate } = executor({
      companyLookup: lookupPort(rateLimitedLookup(7_000)),
    });
    const result = await built.toolSet.executeRound([lookupCall()]);
    expect(result.outcome).toBe("completed");
    if (result.outcome !== "completed") return;
    expect(statusOf(result.outputs[0]!.output)).toBe("provider_rate_limited");
    expect(gate.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
      admissionId: "admission-1",
      retryAfterMs: 7_000,
    });
  });

  it("records a short default cooldown when the provider names none", async () => {
    const { built, gate } = executor({
      companyLookup: lookupPort(rateLimitedLookup(null)),
    });
    await built.toolSet.executeRound([lookupCall()]);
    expect(gate.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
      admissionId: "admission-1",
      retryAfterMs: 5_000,
    });
  });

  it("does not retry an ambiguous lookup", async () => {
    const ambiguous = lookupPort(ambiguousLookup());
    const { built } = executor({ companyLookup: ambiguous });
    const result = await built.toolSet.executeRound([lookupCall()]);
    expect(result.outcome).toBe("completed");
    if (result.outcome !== "completed") return;
    expect(statusOf(result.outputs[0]!.output)).toBe("unavailable");
    expect(ambiguous.lookup).toHaveBeenCalledOnce();
    expect(built.toolCallCount()).toBe(1);
  });

  it("sums the cost of every lookup in micro-USD and skips an unreported one", async () => {
    const lookup = lookupPort();
    lookup.lookup
      .mockResolvedValueOnce(acceptedLookup([syntheticCompany(1)], 7_000))
      .mockResolvedValueOnce(acceptedLookup([syntheticCompany(2)], null))
      .mockResolvedValueOnce(acceptedLookup([syntheticCompany(3)], 8_000));
    const { built } = executor({ companyLookup: lookup });
    await built.toolSet.executeRound([lookupCall("a"), lookupCall("b")]);
    await built.toolSet.executeRound([lookupCall("c")]);
    expect(built.costMicroUsd()).toBe(15_000);
    expect(built.groundedProviderCompanies().size).toBe(3);
  });

  it("drops a company with no id, no name or a name the spec could not hold", async () => {
    const { built } = executor({
      companyLookup: lookupPort(
        acceptedLookup([
          syntheticCompany(1),
          syntheticCompany(2, { providerCompanyId: null }),
          syntheticCompany(3, { name: null }),
          syntheticCompany(4, { name: "Pipe | Separated" }),
          syntheticCompany(5, { providerCompanyId: "x".repeat(65) }),
        ]),
      ),
    });
    const result = await built.toolSet.executeRound([lookupCall()]);
    expect(result.outcome).toBe("completed");
    if (result.outcome !== "completed") return;
    const body = JSON.parse(result.outputs[0]!.output) as {
      untrustedToolResult: { companies: unknown[]; droppedCount: number };
    };
    expect(body.untrustedToolResult.companies).toHaveLength(1);
    expect(body.untrustedToolResult.droppedCount).toBe(4);
    expect([...built.groundedProviderCompanies().keys()]).toEqual([
      "synthetic-company-1",
    ]);
  });

  it("waits for a gate that is a moment from open, then dispatches", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const gate = admission({
      admitExaCompanyLookup: vi
        .fn()
        .mockResolvedValueOnce({ outcome: "waiting", retryAfterMs: 120 })
        .mockResolvedValueOnce({
          admissionId: "admission-2",
          outcome: "admitted",
        }),
    });
    const { built, lookup } = executor({ exaAdmission: gate, sleep });
    await built.toolSet.executeRound([lookupCall()]);
    expect(sleep).toHaveBeenCalledWith(120);
    expect(lookup.lookup).toHaveBeenCalledOnce();
  });

  it("answers unavailable, with no dispatch, to a gate that is far from open or locked", async () => {
    for (const refusal of [
      { outcome: "waiting", retryAfterMs: 60_000 },
      { outcome: "unavailable" },
    ]) {
      const { built, lookup } = executor({
        exaAdmission: admission({
          admitExaCompanyLookup: vi.fn().mockResolvedValue(refusal),
        }),
      });
      const result = await built.toolSet.executeRound([lookupCall()]);
      expect(result.outcome).toBe("completed");
      if (result.outcome !== "completed") return;
      expect(statusOf(result.outputs[0]!.output)).toBe("unavailable");
      expect(lookup.lookup).not.toHaveBeenCalled();
    }
  });

  it("gives up waiting after three admissions", async () => {
    const gate = admission({
      admitExaCompanyLookup: vi
        .fn()
        .mockResolvedValue({ outcome: "waiting", retryAfterMs: 50 }),
    });
    const { built, lookup } = executor({ exaAdmission: gate });
    await built.toolSet.executeRound([lookupCall()]);
    expect(gate.admitExaCompanyLookup).toHaveBeenCalledTimes(3);
    expect(lookup.lookup).not.toHaveBeenCalled();
  });

  it("stops the whole turn when the first progress write says the claim is gone", async () => {
    const { built, lookup } = executor();
    const stalePort = progressPort({
      recordSourcingChatTurnProgress: vi
        .fn()
        .mockResolvedValue({ outcome: "stale" }),
    });
    const stale = executor({ port: stalePort });
    const result = await stale.built.toolSet.executeRound([lookupCall()]);
    expect(result).toEqual({ outcome: "stale" });
    expect(stale.built.isStale()).toBe(true);
    expect(stale.lookup.lookup).not.toHaveBeenCalled();
    expect(built.isStale()).toBe(false);
    expect(lookup.lookup).not.toHaveBeenCalled();
  });

  it("fences before every lookup of a round, so a stop in the middle reaches no further provider", async () => {
    const lookup = lookupPort();
    lookup.lookup
      .mockResolvedValueOnce(acceptedLookup([syntheticCompany(1)], 7_000))
      .mockResolvedValueOnce(acceptedLookup([syntheticCompany(2)], 7_000))
      .mockResolvedValueOnce(acceptedLookup([syntheticCompany(3)], 7_000));
    const port = progressPort({
      recordSourcingChatTurnProgress: vi
        .fn()
        .mockResolvedValueOnce({ outcome: "recorded" })
        .mockResolvedValueOnce({ outcome: "stale" }),
    });
    const { built, gate, spend } = executor({ companyLookup: lookup, port });
    const result = await built.toolSet.executeRound([
      lookupCall("a"),
      lookupCall("b"),
      lookupCall("c"),
    ]);
    expect(result).toEqual({ outcome: "stale" });
    expect(built.isStale()).toBe(true);
    // The first lookup ran; the second was fenced off before it reached the
    // gate or the provider, and the third was never considered.
    expect(lookup.lookup).toHaveBeenCalledOnce();
    expect(gate.admitExaCompanyLookup).toHaveBeenCalledOnce();
    expect(port.recordSourcingChatTurnProgress).toHaveBeenCalledTimes(2);
    // What the first lookup spent is kept even though the claim is gone.
    expect(spend.recordSourcingChatTurnSpend).toHaveBeenCalledExactlyOnceWith({
      costMicroUsd: 7_000,
      jobId: claim.jobId,
    });
  });

  it("writes one progress fence per lookup and none for a call refused before dispatch", async () => {
    const { built, port } = executor();
    await built.toolSet.executeRound([
      lookupCall("a"),
      { callId: "bad", name: "company_lookup", rawArguments: '{"query":"x"}' },
      lookupCall("b"),
    ]);
    const labels = port.recordSourcingChatTurnProgress.mock.calls.map(
      ([command]) => (command as { progressLabel: string }).progressLabel,
    );
    expect(labels).toEqual([
      "looking_up_companies",
      "looking_up_companies",
      "drafting_proposal",
    ]);
  });

  it("adds each lookup's spend as it happens, a failed one's included, and skips an unreported or zero one", async () => {
    const lookup = lookupPort();
    lookup.lookup
      .mockResolvedValueOnce(acceptedLookup([syntheticCompany(1)], 7_000))
      .mockResolvedValueOnce(acceptedLookup([syntheticCompany(2)], null))
      .mockResolvedValueOnce(acceptedLookup([syntheticCompany(3)], 0))
      .mockResolvedValueOnce({
        ...rateLimitedLookup(1_000),
        metadata: { costMicroUsd: 3_000, requestId: null, retryAfterMs: 1_000 },
      });
    const { built, spend } = executor({ companyLookup: lookup });
    await built.toolSet.executeRound([
      lookupCall("a"),
      lookupCall("b"),
      lookupCall("c"),
      lookupCall("d"),
    ]);
    expect(
      spend.recordSourcingChatTurnSpend.mock.calls.map(
        ([command]) => (command as { costMicroUsd: number }).costMicroUsd,
      ),
    ).toEqual([7_000, 3_000]);
    expect(built.costMicroUsd()).toBe(10_000);
  });

  it("counts web searches inside the twelve-call cap and writes searching_web", async () => {
    const { built, port } = executor();
    expect(
      await built.toolSet.recordHostedRound({
        sources: [{ title: null, url: "https://example.com/accelerator" }],
        webSearchCalls: 2,
      }),
    ).toEqual({ outcome: "ok", toolCallCount: 2 });
    expect(built.toolSet.hostedWebSearch?.remainingCalls()).toBe(0);
    expect(port.recordSourcingChatTurnProgress).toHaveBeenCalledWith(
      expect.objectContaining({
        progressLabel: "searching_web",
        toolCallCount: 2,
      }),
    );
    expect(built.webSources()).toHaveLength(1);
  });

  it("allows ten lookups and two web searches in one turn", async () => {
    const { built, lookup } = executor();
    await built.toolSet.recordHostedRound({ sources: [], webSearchCalls: 2 });
    for (let index = 0; index < 10; index += 1) {
      await built.toolSet.executeRound([lookupCall(`query ${String(index)}`)]);
    }
    expect(built.toolCallCount()).toBe(12);
    expect(lookup.lookup).toHaveBeenCalledTimes(10);
    const over = await built.toolSet.executeRound([lookupCall("past the cap")]);
    expect(over.outcome).toBe("completed");
    if (over.outcome !== "completed") return;
    expect(statusOf(over.outputs[0]!.output)).toBe("cap_reached");
  });
});
