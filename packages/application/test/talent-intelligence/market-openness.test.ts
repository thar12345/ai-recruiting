import { describe, expect, it, vi } from "vitest";

import {
  defaultMarketSignalRules,
  marketOpennessBatchMaximum,
  type MarketOpennessCompanyInput,
  type MarketOpennessSignalInput,
  type MarketSignalRules,
} from "@provena/domain";

import {
  loadMarketOpennessForFunction,
  loadMarketOpennessForFunctionForMember,
  loadMarketOpennessForPeople,
  type MarketOpennessMemberPort,
  type MarketOpennessWorkerPort,
} from "../../src/index.js";

const actor = {
  actorAuthUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  actorMemberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const alpha = "11111111-1111-4111-8111-111111111111";
const bravo = "22222222-2222-4222-8222-222222222222";
const charlie = "33333333-3333-4333-8333-333333333333";
const versionOne = "a5000000-0000-4000-8000-000000000001";
const versionTwo = "a5000000-0000-4000-8000-000000000002";

const heavyRules: MarketSignalRules = {
  ...defaultMarketSignalRules,
  weights: { high: 300, low: 100, medium: 200 },
};

function newsSignal(
  id: string,
  strength: MarketOpennessSignalInput["strength"],
): MarketOpennessSignalInput {
  return {
    detail: "scale_major",
    evidence: null,
    functionKey: null,
    kind: "layoffs",
    occurredOn: "2026-11-20",
    origin: "news_research",
    publisher: "example.com",
    signalId: id,
    sourceUrl: "https://example.com/story",
    strength,
  };
}

function current(
  id: string,
  policyVersionId: string,
  signals: readonly MarketOpennessSignalInput[],
): MarketOpennessCompanyInput {
  return {
    companyScore: 0,
    marketCompanyId: id,
    policyVersionId,
    scoredOn: "2026-11-30",
    signals,
    state: "current",
  };
}

const rulesByPolicyVersion = new Map<string, MarketSignalRules>([
  [versionOne, defaultMarketSignalRules],
  [versionTwo, heavyRules],
]);

function workerPort(
  overrides: Partial<MarketOpennessWorkerPort> = {},
): MarketOpennessWorkerPort {
  return {
    readMarketOpennessForFunction: vi.fn(async () => ({
      outcome: "invalid_request" as const,
    })),
    readMarketOpennessForPeople: vi.fn(async () => ({
      outcome: "invalid_request" as const,
    })),
    ...overrides,
  };
}

describe("loadMarketOpennessForFunction", () => {
  it("scores each company with the rules of its own policy version, in the order asked", async () => {
    const port = workerPort({
      readMarketOpennessForFunction: vi.fn(async () => ({
        asOf: "2026-11-30",
        companies: [
          { marketCompanyId: charlie, state: "untracked" as const },
          current(alpha, versionOne, [newsSignal("s1", "high")]),
          current(bravo, versionTwo, [newsSignal("s2", "high")]),
        ],
        outcome: "loaded" as const,
        rulesByPolicyVersion,
      })),
    });
    const result = await loadMarketOpennessForFunction(port, {
      functionKey: "sales",
      marketCompanyIds: [charlie, alpha, bravo],
    });
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.asOf).toBe("2026-11-30");
    expect(result.companies.map((company) => company.state)).toEqual([
      "untracked",
      "current",
      "current",
    ]);
    expect(
      result.companies.map((company) =>
        company.state === "current" ? company.score : null,
      ),
    ).toEqual([null, 30, 300]);
    expect(port.readMarketOpennessForFunction).toHaveBeenCalledWith(
      [charlie, alpha, bravo],
      "sales",
    );
  });

  it("passes stale and unscored companies through with no rules", async () => {
    const port = workerPort({
      readMarketOpennessForFunction: vi.fn(async () => ({
        asOf: "2026-11-30",
        companies: [
          {
            marketCompanyId: alpha,
            scoredOn: "2026-11-27",
            state: "stale" as const,
          },
          { marketCompanyId: bravo, state: "unscored" as const },
        ],
        outcome: "loaded" as const,
        rulesByPolicyVersion: new Map<string, MarketSignalRules>(),
      })),
    });
    const result = await loadMarketOpennessForFunction(port, {
      functionKey: null,
      marketCompanyIds: [alpha, bravo],
    });
    expect(result).toEqual({
      asOf: "2026-11-30",
      companies: [
        { marketCompanyId: alpha, scoredOn: "2026-11-27", state: "stale" },
        { marketCompanyId: bravo, state: "unscored" },
      ],
      outcome: "loaded",
    });
  });

  it("throws when a current company's policy version has no rules", async () => {
    const port = workerPort({
      readMarketOpennessForFunction: vi.fn(async () => ({
        asOf: "2026-11-30",
        companies: [current(alpha, versionTwo, [])],
        outcome: "loaded" as const,
        rulesByPolicyVersion: new Map([[versionOne, defaultMarketSignalRules]]),
      })),
    });
    await expect(
      loadMarketOpennessForFunction(port, {
        functionKey: "sales",
        marketCompanyIds: [alpha],
      }),
    ).rejects.toThrow("no rules");
  });

  it("throws when the answer is not in the order asked", async () => {
    const port = workerPort({
      readMarketOpennessForFunction: vi.fn(async () => ({
        asOf: "2026-11-30",
        companies: [
          { marketCompanyId: bravo, state: "untracked" as const },
          { marketCompanyId: alpha, state: "untracked" as const },
        ],
        outcome: "loaded" as const,
        rulesByPolicyVersion: new Map<string, MarketSignalRules>(),
      })),
    });
    await expect(
      loadMarketOpennessForFunction(port, {
        functionKey: null,
        marketCompanyIds: [alpha, bravo],
      }),
    ).rejects.toThrow("order asked");
  });

  it("throws when the answer has a different length", async () => {
    const port = workerPort({
      readMarketOpennessForFunction: vi.fn(async () => ({
        asOf: "2026-11-30",
        companies: [],
        outcome: "loaded" as const,
        rulesByPolicyVersion: new Map<string, MarketSignalRules>(),
      })),
    });
    await expect(
      loadMarketOpennessForFunction(port, {
        functionKey: null,
        marketCompanyIds: [alpha],
      }),
    ).rejects.toThrow("order asked");
  });

  it("answers invalid_request without a call for a batch the database would refuse", async () => {
    const port = workerPort();
    const tooMany = Array.from(
      { length: marketOpennessBatchMaximum + 1 },
      (_, index) =>
        `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    );
    for (const marketCompanyIds of [
      [],
      tooMany,
      [alpha, alpha],
      [alpha, alpha.toUpperCase()],
    ]) {
      await expect(
        loadMarketOpennessForFunction(port, {
          functionKey: "sales",
          marketCompanyIds,
        }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(port.readMarketOpennessForFunction).not.toHaveBeenCalled();
  });

  it("answers invalid_request without a call for an id that is not an id or a team that is not a function", async () => {
    const port = workerPort();
    await expect(
      loadMarketOpennessForFunction(port, {
        functionKey: "sales",
        marketCompanyIds: [alpha, "not-an-id"],
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      loadMarketOpennessForFunction(port, {
        functionKey: "astronaut" as unknown as "sales",
        marketCompanyIds: [alpha],
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(port.readMarketOpennessForFunction).not.toHaveBeenCalled();
  });

  it("accepts a batch of exactly the maximum", async () => {
    const ids = Array.from(
      { length: marketOpennessBatchMaximum },
      (_, index) =>
        `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    );
    const port = workerPort({
      readMarketOpennessForFunction: vi.fn(
        async (asked: readonly string[]) => ({
          asOf: "2026-11-30",
          companies: asked.map((id) => ({
            marketCompanyId: id,
            state: "untracked" as const,
          })),
          outcome: "loaded" as const,
          rulesByPolicyVersion: new Map<string, MarketSignalRules>(),
        }),
      ),
    });
    const result = await loadMarketOpennessForFunction(port, {
      functionKey: null,
      marketCompanyIds: ids,
    });
    expect(result.outcome === "loaded" && result.companies.length).toBe(
      marketOpennessBatchMaximum,
    );
  });

  it("returns the database's refusal as it is", async () => {
    const port = workerPort();
    await expect(
      loadMarketOpennessForFunction(port, {
        functionKey: "sales",
        marketCompanyIds: [alpha],
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(port.readMarketOpennessForFunction).toHaveBeenCalledOnce();
  });
});

describe("loadMarketOpennessForFunctionForMember", () => {
  it("passes the actor and answers like the worker read", async () => {
    const read = vi.fn(async () => ({
      asOf: "2026-11-30",
      companies: [current(alpha, versionOne, [newsSignal("s1", "medium")])],
      outcome: "loaded" as const,
      rulesByPolicyVersion,
    }));
    const port: MarketOpennessMemberPort = {
      readMarketOpennessForFunctionForMember: read,
    };
    const result = await loadMarketOpennessForFunctionForMember(port, actor, {
      functionKey: "sales",
      marketCompanyIds: [alpha],
    });
    expect(read).toHaveBeenCalledWith(actor, [alpha], "sales");
    expect(result.outcome === "loaded" && result.companies[0]).toMatchObject({
      score: 20,
      state: "current",
    });
  });

  it("refuses an id that is not an id and a team that is not a function without a call", async () => {
    const read = vi.fn(async () => ({ outcome: "actor_forbidden" as const }));
    const port: MarketOpennessMemberPort = {
      readMarketOpennessForFunctionForMember: read,
    };
    await expect(
      loadMarketOpennessForFunctionForMember(port, actor, {
        functionKey: null,
        marketCompanyIds: ["nope"],
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      loadMarketOpennessForFunctionForMember(port, actor, {
        functionKey: "astronaut" as unknown as "sales",
        marketCompanyIds: [alpha],
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(read).not.toHaveBeenCalled();
  });

  it("returns a forbidden actor as it is and refuses a bad batch without a call", async () => {
    const read = vi.fn(async () => ({ outcome: "actor_forbidden" as const }));
    const port: MarketOpennessMemberPort = {
      readMarketOpennessForFunctionForMember: read,
    };
    await expect(
      loadMarketOpennessForFunctionForMember(port, actor, {
        functionKey: null,
        marketCompanyIds: [alpha],
      }),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    await expect(
      loadMarketOpennessForFunctionForMember(port, actor, {
        functionKey: null,
        marketCompanyIds: [],
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(read).toHaveBeenCalledOnce();
  });
});

describe("loadMarketOpennessForPeople", () => {
  const personA = "44444444-4444-4444-8444-444444444444";
  const personB = "55555555-5555-4555-8555-555555555555";
  const personC = "66666666-6666-4666-8666-666666666666";

  it("scores a tracked person's employer for the function of their job and passes the rest through", async () => {
    const port = workerPort({
      readMarketOpennessForPeople: vi.fn(async () => ({
        asOf: "2026-11-30",
        outcome: "loaded" as const,
        people: [
          { employment: "no_facts" as const, personId: personA },
          {
            company: current(alpha, versionTwo, [newsSignal("s1", "low")]),
            employment: "tracked" as const,
            functionKey: "sales" as const,
            marketCompanyId: alpha,
            personId: personB,
          },
          {
            employment: "untracked" as const,
            personId: personC,
          },
        ],
        rulesByPolicyVersion,
      })),
    });
    const result = await loadMarketOpennessForPeople(port, {
      personIds: [personA, personB, personC],
    });
    expect(result).toMatchObject({
      asOf: "2026-11-30",
      outcome: "loaded",
      people: [
        { employment: "no_facts", personId: personA },
        {
          employment: "tracked",
          functionKey: "sales",
          openness: { functionKey: "sales", score: 100, state: "current" },
          personId: personB,
        },
        { employment: "untracked", personId: personC },
      ],
    });
  });

  it("throws for a tracked person whose version has no rules, and for an answer out of order", async () => {
    const missing = workerPort({
      readMarketOpennessForPeople: vi.fn(async () => ({
        asOf: "2026-11-30",
        outcome: "loaded" as const,
        people: [
          {
            company: current(alpha, versionTwo, []),
            employment: "tracked" as const,
            functionKey: "sales" as const,
            marketCompanyId: alpha,
            personId: personA,
          },
        ],
        rulesByPolicyVersion: new Map<string, MarketSignalRules>(),
      })),
    });
    await expect(
      loadMarketOpennessForPeople(missing, { personIds: [personA] }),
    ).rejects.toThrow("no rules");
    const swapped = workerPort({
      readMarketOpennessForPeople: vi.fn(async () => ({
        asOf: "2026-11-30",
        outcome: "loaded" as const,
        people: [
          { employment: "no_facts" as const, personId: personB },
          { employment: "no_facts" as const, personId: personA },
        ],
        rulesByPolicyVersion: new Map<string, MarketSignalRules>(),
      })),
    });
    await expect(
      loadMarketOpennessForPeople(swapped, { personIds: [personA, personB] }),
    ).rejects.toThrow("order asked");
  });

  it("refuses an empty, repeated or malformed batch without a call", async () => {
    const port = workerPort();
    for (const personIds of [[], [personA, personA], [personA, "nope"]]) {
      await expect(
        loadMarketOpennessForPeople(port, { personIds }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(port.readMarketOpennessForPeople).not.toHaveBeenCalled();
  });
});
