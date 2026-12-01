import { describe, expect, it, vi } from "vitest";

import {
  companyAsOfPairMaximum,
  companyAsOfQuestionMaximum,
  type CompanyAsOfSettings,
  type MarketCompanyAsOfHistory,
} from "@provena/domain";

import {
  answerMarketCompanyAsOfQuestions,
  type LoadMarketCompanyAsOfHistoriesCommand,
  type LoadMarketCompanyAsOfHistoriesPortResult,
  type MarketCompanyAsOfQuestion,
} from "../../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-11-29T10:00:00.000Z");
const settings: CompanyAsOfSettings = {
  headcountToleranceMonths: 3,
  earlyJoinerHeadcountUnder: 50,
  earlyJoinerBeforeStageRank: 5,
};

function history(
  n: number,
  overrides: Partial<MarketCompanyAsOfHistory> = {},
): MarketCompanyAsOfHistory {
  return {
    marketCompanyId: id(n),
    trackingStatus: "tracked",
    listedOn: null,
    fundingStoredOn: "2025-01-01",
    rounds: [],
    headcountPoints: [],
    functionMonths: [],
    ...overrides,
  };
}

function port(
  histories: (
    command: LoadMarketCompanyAsOfHistoriesCommand,
  ) => readonly MarketCompanyAsOfHistory[],
) {
  return {
    loadMarketCompanyAsOfHistories: vi.fn(
      async (
        command: LoadMarketCompanyAsOfHistoriesCommand,
      ): Promise<LoadMarketCompanyAsOfHistoriesPortResult> => ({
        outcome: "loaded",
        policyVersion: 4,
        settings,
        histories: histories(command),
      }),
    ),
  };
}

const dependencies = (p: ReturnType<typeof port>) => ({
  port: p,
  now: () => now,
});

describe("answerMarketCompanyAsOfQuestions", () => {
  it("answers three kinds over two companies with one read of deduplicated pairs, in order", async () => {
    const reader = port(() => [
      history(1, {
        headcountPoints: [
          { provider: "crust", observedOn: "2023-01-01", headcount: 50 },
          { provider: "crust", observedOn: "2024-01-01", headcount: 150 },
        ],
        rounds: [
          { announcedOn: "2022-06-01", roundType: "seed", amountUsd: 1000 },
        ],
      }),
      history(2, {
        headcountPoints: [
          { provider: "crust", observedOn: "2023-01-01", headcount: 20 },
        ],
      }),
    ]);
    const questions: MarketCompanyAsOfQuestion[] = [
      {
        kind: "growth",
        marketCompanyId: id(1),
        startOn: "2023-01-01",
        endOn: "2024-01-01",
      },
      {
        kind: "early_joiner",
        marketCompanyId: id(2),
        start: { precision: "day", value: "2023-01-01" },
      },
      {
        kind: "as_of",
        marketCompanyId: id(1),
        on: "2023-01-01",
        functionKey: null,
      },
      {
        kind: "as_of",
        marketCompanyId: id(1),
        on: "2023-01-01",
        functionKey: "sales",
      },
    ];
    const result = await answerMarketCompanyAsOfQuestions(
      dependencies(reader),
      questions,
    );

    expect(reader.loadMarketCompanyAsOfHistories).toHaveBeenCalledTimes(1);
    expect(reader.loadMarketCompanyAsOfHistories.mock.calls[0]?.[0]).toEqual({
      pairs: [
        { marketCompanyId: id(1), on: "2023-01-01", functionKey: null },
        { marketCompanyId: id(1), on: "2024-01-01", functionKey: null },
        { marketCompanyId: id(2), on: "2023-01-01", functionKey: null },
        { marketCompanyId: id(1), on: "2023-01-01", functionKey: "sales" },
      ],
    });
    expect(result).toMatchObject({
      outcome: "answered",
      policyVersion: 4,
      settings,
    });
    if (result.outcome !== "answered") throw new Error("not answered");
    expect(result.answers.map((answer) => answer.kind)).toEqual([
      "growth",
      "early_joiner",
      "as_of",
      "as_of",
    ]);
    expect(result.answers[0]).toMatchObject({
      answer: { growth: { status: "known", ratioBp: 30_000 } },
    });
    expect(result.answers[1]).toMatchObject({
      answer: { answer: "yes", headcountPart: { verdict: "yes" } },
    });
    expect(result.answers[2]).toMatchObject({
      answer: {
        headcount: { status: "known", headcount: 50 },
        stage: { status: "known", stage: "seed" },
      },
    });
    expect(result.answers[3]).toMatchObject({
      answer: { functionHeadcount: { status: "unknown", reason: "no_points" } },
    });
    expect(Object.isFrozen(result.answers)).toBe(true);
  });

  it("asks an early joiner's earliest day, so a month or year start reads the first day", async () => {
    const reader = port(() => [history(1)]);
    await answerMarketCompanyAsOfQuestions(dependencies(reader), [
      {
        kind: "early_joiner",
        marketCompanyId: id(1),
        start: { precision: "month", value: "2024-03" },
      },
      {
        kind: "early_joiner",
        marketCompanyId: id(1),
        start: { precision: "year", value: "2023" },
      },
    ]);
    expect(
      reader.loadMarketCompanyAsOfHistories.mock.calls[0]?.[0].pairs,
    ).toEqual([
      { marketCompanyId: id(1), on: "2024-03-01", functionKey: null },
      { marketCompanyId: id(1), on: "2023-01-01", functionKey: null },
    ]);
  });

  it("answers untracked for an id with no market company, without anything to call", async () => {
    const reader = port((command) =>
      [...new Set(command.pairs.map((pair) => pair.marketCompanyId))].map(
        (marketCompanyId) =>
          history(1, { marketCompanyId, trackingStatus: "untracked" }),
      ),
    );
    const result = await answerMarketCompanyAsOfQuestions(
      dependencies(reader),
      [
        {
          kind: "as_of",
          marketCompanyId: id(9),
          on: "2024-01-01",
          functionKey: null,
        },
        {
          kind: "early_joiner",
          marketCompanyId: id(9),
          start: { precision: "day", value: "2024-01-01" },
        },
        {
          kind: "growth",
          marketCompanyId: id(9),
          startOn: "2023-01-01",
          endOn: "2024-01-01",
        },
      ],
    );
    expect(result).toMatchObject({
      outcome: "answered",
      answers: [
        { kind: "as_of", answer: { status: "untracked" } },
        { kind: "early_joiner", answer: { status: "untracked" } },
        { kind: "growth", answer: { status: "untracked" } },
      ],
    });
  });

  it("matches ids that differ only in letter case", async () => {
    const upper = id(1).replace(/0/gu, "A").toUpperCase();
    const reader = port(() => [
      history(1, { marketCompanyId: upper.toLowerCase() }),
    ]);
    const result = await answerMarketCompanyAsOfQuestions(
      dependencies(reader),
      [
        {
          kind: "as_of",
          marketCompanyId: upper,
          on: "2024-01-01",
          functionKey: null,
        },
      ],
    );
    expect(result.outcome).toBe("answered");
  });

  describe("refuses without a read", () => {
    const valid: MarketCompanyAsOfQuestion = {
      kind: "as_of",
      marketCompanyId: id(1),
      on: "2024-01-01",
      functionKey: null,
    };
    const cases: readonly [string, readonly MarketCompanyAsOfQuestion[]][] = [
      ["no question", []],
      [
        `${companyAsOfQuestionMaximum + 1} questions`,
        Array.from({ length: companyAsOfQuestionMaximum + 1 }, () => valid),
      ],
      ["a malformed id", [{ ...valid, marketCompanyId: "not-a-uuid" }]],
      ["a day that is not a day", [{ ...valid, on: "2024-02-30" }]],
      ["a day before 1900", [{ ...valid, on: "1899-12-31" }]],
      ["tomorrow", [{ ...valid, on: "2026-11-30" }]],
      ["the team other", [{ ...valid, functionKey: "other" }]],
      [
        "a start that is not a date",
        [
          {
            kind: "early_joiner",
            marketCompanyId: id(1),
            start: { precision: "month", value: "2024-13" },
          },
        ],
      ],
      [
        "a start in the future",
        [
          {
            kind: "early_joiner",
            marketCompanyId: id(1),
            start: { precision: "day", value: "2027-01-01" },
          },
        ],
      ],
      [
        "an end before the start",
        [
          {
            kind: "growth",
            marketCompanyId: id(1),
            startOn: "2024-01-02",
            endOn: "2024-01-01",
          },
        ],
      ],
      [
        "a growth day in the future",
        [
          {
            kind: "growth",
            marketCompanyId: id(1),
            startOn: "2024-01-02",
            endOn: "2027-01-01",
          },
        ],
      ],
    ];
    it.each(cases)("%s", async (_name, questions) => {
      const reader = port(() => []);
      await expect(
        answerMarketCompanyAsOfQuestions(dependencies(reader), questions),
      ).resolves.toEqual({ outcome: "invalid_request" });
      expect(reader.loadMarketCompanyAsOfHistories).not.toHaveBeenCalled();
    });
  });

  it("reads exactly the most pairs one door call answers for the most questions", async () => {
    expect(companyAsOfQuestionMaximum * 2).toBe(companyAsOfPairMaximum);
    const reader = port(() => [history(1)]);
    const day = (offset: number, year: number) =>
      new Date(Date.UTC(year, 0, 1 + offset)).toISOString().slice(0, 10);
    const questions: MarketCompanyAsOfQuestion[] = Array.from(
      { length: companyAsOfQuestionMaximum },
      (_unused, index) => ({
        kind: "growth",
        marketCompanyId: id(1),
        startOn: day(index, 2000),
        endOn: day(index, 2010),
      }),
    );
    const result = await answerMarketCompanyAsOfQuestions(
      dependencies(reader),
      questions,
    );
    expect(result.outcome).toBe("answered");
    expect(
      reader.loadMarketCompanyAsOfHistories.mock.calls[0]?.[0].pairs,
    ).toHaveLength(companyAsOfPairMaximum);
  });

  it("answers invalid_request when the database refuses the batch", async () => {
    const reader = {
      loadMarketCompanyAsOfHistories: vi.fn(
        async (): Promise<LoadMarketCompanyAsOfHistoriesPortResult> => ({
          outcome: "invalid_request",
        }),
      ),
    };
    await expect(
      answerMarketCompanyAsOfQuestions(dependencies(reader), [
        {
          kind: "as_of",
          marketCompanyId: id(1),
          on: "2024-01-01",
          functionKey: null,
        },
      ]),
    ).resolves.toEqual({ outcome: "invalid_request" });
  });

  it("throws when the read leaves a company out, repeats one or answers for another", async () => {
    const question: MarketCompanyAsOfQuestion = {
      kind: "as_of",
      marketCompanyId: id(1),
      on: "2024-01-01",
      functionKey: null,
    };
    await expect(
      answerMarketCompanyAsOfQuestions(dependencies(port(() => [])), [
        question,
      ]),
    ).rejects.toThrow("market_company_as_of_history_missing");
    await expect(
      answerMarketCompanyAsOfQuestions(
        dependencies(port(() => [history(1), history(1)])),
        [question],
      ),
    ).rejects.toThrow("market_company_as_of_history_duplicated");
    await expect(
      answerMarketCompanyAsOfQuestions(
        dependencies(port(() => [history(1), history(2)])),
        [question],
      ),
    ).rejects.toThrow("market_company_as_of_history_missing");
  });
});
