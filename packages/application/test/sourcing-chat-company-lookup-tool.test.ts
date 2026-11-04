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

  it("fences once before the round's lookups, so a stale fence dispatches nothing", async () => {
    const port = progressPort({
      recordSourcingChatTurnProgress: vi
        .fn()
        .mockResolvedValue({ outcome: "stale" }),
    });
    const { built, gate, lookup, spend } = executor({ port });
    const result = await built.toolSet.executeRound([
      lookupCall("a"),
      lookupCall("b"),
      lookupCall("c"),
    ]);
    expect(result).toEqual({ outcome: "stale" });
    expect(built.isStale()).toBe(true);
    expect(port.recordSourcingChatTurnProgress).toHaveBeenCalledOnce();
    expect(gate.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(lookup.lookup).not.toHaveBeenCalled();
    expect(spend.recordSourcingChatTurnSpend).not.toHaveBeenCalled();
  });

  it("finds a stop that lands during the lookups at the closing write and keeps their spend", async () => {
    const port = progressPort({
      recordSourcingChatTurnProgress: vi
        .fn()
        .mockResolvedValueOnce({ outcome: "recorded" })
        .mockResolvedValueOnce({ outcome: "stale" }),
    });
    const { built, lookup, spend } = executor({ port });
    const result = await built.toolSet.executeRound([
      lookupCall("a"),
      lookupCall("b"),
    ]);
    expect(result).toEqual({ outcome: "stale" });
    expect(built.isStale()).toBe(true);
    expect(lookup.lookup).toHaveBeenCalledTimes(2);
    expect(spend.recordSourcingChatTurnSpend).toHaveBeenCalledTimes(2);
    expect(
      (await built.toolSet.executeRound([lookupCall("next")])).outcome,
    ).toBe("stale");
    expect(lookup.lookup).toHaveBeenCalledTimes(2);
  });

  it("writes one looking_up_companies fence and one drafting_proposal fence for a mixed round", async () => {
    const { built, port } = executor();
    await built.toolSet.executeRound([
      lookupCall("a"),
      { callId: "bad", name: "company_lookup", rawArguments: '{"query":"x"}' },
      lookupCall("b"),
    ]);
    const labels = port.recordSourcingChatTurnProgress.mock.calls.map(
      ([command]) => (command as { progressLabel: string }).progressLabel,
    );
    expect(labels).toEqual(["looking_up_companies", "drafting_proposal"]);
    expect(port.recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ toolCallCount: 3 }),
    );
  });

  it("writes no lookup fence for a round refused entirely", async () => {
    const { built, port } = executor();
    await built.toolSet.executeRound([
      { callId: "bad", name: "company_lookup", rawArguments: '{"query":"x"}' },
      { callId: "other", name: "resolve", rawArguments: "{}" },
    ]);
    const labels = port.recordSourcingChatTurnProgress.mock.calls.map(
      ([command]) => (command as { progressLabel: string }).progressLabel,
    );
    expect(labels).toEqual(["drafting_proposal"]);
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

describe("company_lookup in parallel", () => {
  function deferred<Value>() {
    let resolve!: (value: Value) => void;
    const promise = new Promise<Value>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  it("returns outputs in call order when the lookups resolve out of order", async () => {
    const releases = [1, 2, 3, 4].map(() =>
      deferred<ReturnType<typeof acceptedLookup>>(),
    );
    const lookup = lookupPort();
    for (const release of releases) {
      lookup.lookup.mockReturnValueOnce(release.promise);
    }
    const { built } = executor({ companyLookup: lookup });
    const calls = ["a", "b", "c", "d"].map((query) => lookupCall(query));
    const round = built.toolSet.executeRound(calls);
    await vi.waitFor(() => {
      expect(lookup.lookup).toHaveBeenCalledTimes(3);
    });
    releases[2]!.resolve(acceptedLookup([syntheticCompany(3)], 1_000));
    await vi.waitFor(() => {
      expect(lookup.lookup).toHaveBeenCalledTimes(4);
    });
    releases[3]!.resolve(acceptedLookup([syntheticCompany(4)], 1_000));
    releases[1]!.resolve(acceptedLookup([syntheticCompany(2)], 1_000));
    releases[0]!.resolve(acceptedLookup([syntheticCompany(1)], 1_000));
    const result = await round;
    expect(result.outcome).toBe("completed");
    if (result.outcome !== "completed") return;
    expect(result.outputs.map((output) => output.callId)).toEqual(
      calls.map((call) => call.callId),
    );
    expect(
      result.outputs.map(
        (output) =>
          (
            JSON.parse(output.output) as {
              untrustedToolResult: {
                companies: { providerCompanyId: string }[];
              };
            }
          ).untrustedToolResult.companies[0]?.providerCompanyId,
      ),
    ).toEqual([
      "synthetic-company-1",
      "synthetic-company-2",
      "synthetic-company-3",
      "synthetic-company-4",
    ]);
  });

  it("keeps at most three lookups in flight", async () => {
    let inFlight = 0;
    let peak = 0;
    const lookup = lookupPort();
    lookup.lookup.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return acceptedLookup([syntheticCompany(1)], 1_000);
    });
    const { built } = executor({ companyLookup: lookup });
    await built.toolSet.executeRound(
      Array.from({ length: 7 }, (_, index) => lookupCall(`q${String(index)}`)),
    );
    expect(lookup.lookup).toHaveBeenCalledTimes(7);
    expect(peak).toBe(3);
  });

  it("dispatches ten of eleven side-by-side lookups and answers the eleventh cap_reached", async () => {
    const { built, lookup } = executor();
    const result = await built.toolSet.executeRound(
      Array.from({ length: 11 }, (_, index) => lookupCall(`q${String(index)}`)),
    );
    expect(result.outcome).toBe("completed");
    if (result.outcome !== "completed") return;
    expect(lookup.lookup).toHaveBeenCalledTimes(10);
    expect(statusOf(result.outputs[10]!.output)).toBe("cap_reached");
    expect(built.toolCallCount()).toBe(11);
  });

  it("hands the count back when the gate will not admit, so a later call of the same round takes its place", async () => {
    const gate = admission({
      admitExaCompanyLookup: vi
        .fn()
        .mockResolvedValueOnce({ outcome: "unavailable" })
        .mockResolvedValue({ admissionId: "admission-1", outcome: "admitted" }),
    });
    const { built, lookup } = executor({ exaAdmission: gate });
    const result = await built.toolSet.executeRound(
      Array.from({ length: 11 }, (_, index) => lookupCall(`q${String(index)}`)),
    );
    expect(result.outcome).toBe("completed");
    if (result.outcome !== "completed") return;
    expect(result.outputs.map((output) => statusOf(output.output))).toEqual([
      "unavailable",
      ...Array.from({ length: 10 }, () => undefined),
    ]);
    expect(lookup.lookup).toHaveBeenCalledTimes(10);
    // And a later round finds the cap full: only dispatched lookups count.
    const later = await built.toolSet.executeRound([lookupCall("one more")]);
    expect(later.outcome).toBe("completed");
    if (later.outcome !== "completed") return;
    expect(statusOf(later.outputs[0]!.output)).toBe("cap_reached");
    expect(lookup.lookup).toHaveBeenCalledTimes(10);
  });

  it("stops starting lookups once one fails, and lets those in flight settle", async () => {
    const gate = admission({
      admitExaCompanyLookup: vi
        .fn()
        .mockResolvedValueOnce({
          admissionId: "admission-1",
          outcome: "admitted",
        })
        .mockRejectedValueOnce(new Error("gate down"))
        .mockResolvedValue({ admissionId: "admission-3", outcome: "admitted" }),
    });
    const lookup = lookupPort();
    lookup.lookup.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () => resolve(acceptedLookup([syntheticCompany(1)], 1_000)),
            10,
          ),
        ),
    );
    const { built, spend } = executor({
      companyLookup: lookup,
      exaAdmission: gate,
    });
    await expect(
      built.toolSet.executeRound(
        Array.from({ length: 7 }, (_, index) =>
          lookupCall(`q${String(index)}`),
        ),
      ),
    ).rejects.toThrow("gate down");
    await new Promise((resolve) => setTimeout(resolve, 60));
    // Three started together; the failure stopped the rest from starting.
    expect(gate.admitExaCompanyLookup).toHaveBeenCalledTimes(3);
    expect(lookup.lookup).toHaveBeenCalledTimes(2);
    expect(spend.recordSourcingChatTurnSpend).toHaveBeenCalledTimes(2);
  });

  it("stops starting lookups when a spend write fails", async () => {
    const spend = {
      recordSourcingChatTurnSpend: vi
        .fn()
        .mockRejectedValueOnce(new Error("spend down"))
        .mockResolvedValue({ outcome: "recorded" }),
    };
    const { built, gate, lookup } = executor({ spend });
    await expect(
      built.toolSet.executeRound(
        Array.from({ length: 7 }, (_, index) =>
          lookupCall(`q${String(index)}`),
        ),
      ),
    ).rejects.toThrow("spend down");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(gate.admitExaCompanyLookup).toHaveBeenCalledTimes(3);
    expect(lookup.lookup).toHaveBeenCalledTimes(3);
  });

  it("sums the cost and writes the spend of every lookup of a parallel round", async () => {
    const { built, spend } = executor();
    await built.toolSet.executeRound(
      ["a", "b", "c", "d", "e"].map((query) => lookupCall(query)),
    );
    expect(built.costMicroUsd()).toBe(35_000);
    expect(spend.recordSourcingChatTurnSpend).toHaveBeenCalledTimes(5);
  });

  it("admits the third of a wave within the three attempts a 100 ms gate needs", async () => {
    let attempts = 0;
    let nextFreeAt = 0;
    let virtualNow = 0;
    const gate = admission({
      admitExaCompanyLookup: vi.fn().mockImplementation(() => {
        attempts += 1;
        if (virtualNow >= nextFreeAt) {
          nextFreeAt = virtualNow + 100;
          return Promise.resolve({
            admissionId: `admission-${String(attempts)}`,
            outcome: "admitted",
          });
        }
        return Promise.resolve({
          outcome: "waiting",
          retryAfterMs: nextFreeAt - virtualNow,
        });
      }),
    });
    const sleep = vi.fn().mockImplementation((milliseconds: number) => {
      virtualNow += milliseconds;
      return Promise.resolve();
    });
    const { built, lookup } = executor({ exaAdmission: gate, sleep });
    const result = await built.toolSet.executeRound(
      ["a", "b", "c"].map((query) => lookupCall(query)),
    );
    expect(result.outcome).toBe("completed");
    if (result.outcome !== "completed") return;
    expect(
      result.outputs.map((output) => statusOf(output.output)),
    ).not.toContain("unavailable");
    expect(lookup.lookup).toHaveBeenCalledTimes(3);
  });

  describe("latency under virtual time", () => {
    const lookupMilliseconds = 1_000;
    const fenceMilliseconds = 200;

    async function roundMilliseconds(lookups: number): Promise<number> {
      vi.useFakeTimers();
      try {
        const lookup = lookupPort();
        lookup.lookup.mockImplementation(
          () =>
            new Promise((resolve) =>
              setTimeout(
                () => resolve(acceptedLookup([syntheticCompany(1)], 1_000)),
                lookupMilliseconds,
              ),
            ),
        );
        const port = progressPort({
          recordSourcingChatTurnProgress: vi
            .fn()
            .mockImplementation(
              () =>
                new Promise((resolve) =>
                  setTimeout(
                    () => resolve({ outcome: "recorded" }),
                    fenceMilliseconds,
                  ),
                ),
            ),
        });
        const { built } = executor({ companyLookup: lookup, port });
        const started = Date.now();
        const round = built.toolSet.executeRound(
          Array.from({ length: lookups }, (_, index) =>
            lookupCall(`q${String(index)}`),
          ),
        );
        await vi.runAllTimersAsync();
        await round;
        return Date.now() - started;
      } finally {
        vi.useRealTimers();
      }
    }

    it("costs two waves, not six lookups, for a six-lookup round", async () => {
      // Serial: 6 x (fence + lookup) + closing fence = 7,400 ms.
      // Parallel: fence + 2 waves of 3 + closing fence = 2,400 ms.
      expect(await roundMilliseconds(6)).toBe(
        2 * fenceMilliseconds + 2 * lookupMilliseconds,
      );
      expect(await roundMilliseconds(1)).toBe(
        2 * fenceMilliseconds + lookupMilliseconds,
      );
    });
  });
});
