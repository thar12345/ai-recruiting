import { describe, expect, it, vi } from "vitest";

vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = vi.fn();
    readonly $disconnect = vi.fn(async () => undefined);
  },
}));

import { createAutonomousSourcingMarketMoveSignalSource } from "../src/autonomous-sourcing/move-read-repository.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

class SourceError extends Error {}
const request = {
  asOf: "2026-11-30",
  currentTitle: "Payments Engineer",
  cycleId: id(1),
  employerExaCompanyId: "exa-1",
  personId: id(3),
  resultId: id(2),
} as const;

const company = {
  events: [{ event: "layoffs", occurredOn: "2026-10-01", strength: "high" }],
  headcount: {
    latest: { headcount: 80, observedOn: "2026-11-20" },
    sixMonthsBefore: { headcount: 100, observedOn: "2026-05-20" },
    twelveMonthsBefore: null,
  },
  lastRound: { on: "2024-06-15", token: "series_b" },
  openness: { score: 40, scoredOn: "2026-11-30" },
};

const source = (rows: unknown) => {
  const execute = vi.fn(async () => rows);
  return {
    execute,
    source: createAutonomousSourcingMarketMoveSignalSource(
      execute,
      () => new SourceError("refused"),
    ),
  };
};

describe("the market move signal source", () => {
  it("reads the employer's facts through the door and never fills Talent Intelligence", async () => {
    const { execute, source: reader } = source([
      { asOf: "2026-11-30", companyJson: company, outcome: "read" },
    ]);
    const result = await reader.readAutonomousSourcingMoveSignals(request);
    const call = execute.mock.calls[0] as unknown as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(call[0].join("?")).toContain(
      "private.read_autonomous_sourcing_move_signals(",
    );
    expect(call.slice(1)).toEqual([id(1), id(2), "exa-1"]);
    expect(result).toEqual({ asOf: "2026-11-30", company, talent: null });
  });

  it("answers nothing for an employer the market does not track", async () => {
    const { source: reader } = source([
      { asOf: "2026-11-30", companyJson: null, outcome: "untracked" },
    ]);
    expect(await reader.readAutonomousSourcingMoveSignals(request)).toEqual({
      asOf: "2026-11-30",
      company: null,
      talent: null,
    });
  });

  it("asks no question for a profile with no Exa company id", async () => {
    const { execute, source: reader } = source([]);
    expect(
      await reader.readAutonomousSourcingMoveSignals({
        ...request,
        employerExaCompanyId: null,
      }),
    ).toEqual({ asOf: "2026-11-30", company: null, talent: null });
    expect(execute).not.toHaveBeenCalled();
  });

  it("fails when the door cannot answer: stale, not found or a refused request", async () => {
    for (const outcome of ["stale", "not_found", "invalid_request"]) {
      const { source: reader } = source([
        { asOf: null, companyJson: null, outcome },
      ]);
      await expect(
        reader.readAutonomousSourcingMoveSignals(request),
      ).rejects.toBeInstanceOf(SourceError);
    }
  });

  it.each([
    [
      "an unknown outcome",
      { asOf: "2026-11-30", companyJson: null, outcome: "later" },
    ],
    [
      "an untracked answer with a company",
      { asOf: "2026-11-30", companyJson: company, outcome: "untracked" },
    ],
    [
      "an extra key",
      {
        asOf: "2026-11-30",
        companyJson: { ...company, name: "Acme" },
        outcome: "read",
      },
    ],
    [
      "a missing key",
      {
        asOf: "2026-11-30",
        companyJson: { events: [], headcount: null, lastRound: null },
        outcome: "read",
      },
    ],
    ["a bad day", { asOf: "soon", companyJson: company, outcome: "read" }],
    [
      "an unknown event",
      {
        asOf: "2026-11-30",
        companyJson: {
          ...company,
          events: [
            { event: "ipo", occurredOn: "2026-10-01", strength: "high" },
          ],
        },
        outcome: "read",
      },
    ],
    [
      "six events",
      {
        asOf: "2026-11-30",
        companyJson: {
          ...company,
          events: Array.from({ length: 6 }, () => company.events[0]),
        },
        outcome: "read",
      },
    ],
    [
      "a round token with a capital",
      {
        asOf: "2026-11-30",
        companyJson: {
          ...company,
          lastRound: { on: "2024-06-15", token: "Series_B" },
        },
        outcome: "read",
      },
    ],
    [
      "a headcount with no latest point",
      {
        asOf: "2026-11-30",
        companyJson: {
          ...company,
          headcount: {
            latest: null,
            sixMonthsBefore: null,
            twelveMonthsBefore: null,
          },
        },
        outcome: "read",
      },
    ],
    [
      "a negative headcount",
      {
        asOf: "2026-11-30",
        companyJson: {
          ...company,
          headcount: {
            ...company.headcount,
            latest: { headcount: -1, observedOn: "2026-11-20" },
          },
        },
        outcome: "read",
      },
    ],
    [
      "an openness score over the bound",
      {
        asOf: "2026-11-30",
        companyJson: {
          ...company,
          openness: { score: 10_001, scoredOn: "2026-11-30" },
        },
        outcome: "read",
      },
    ],
  ])("refuses %s", async (_name, row) => {
    const { source: reader } = source([row]);
    await expect(
      reader.readAutonomousSourcingMoveSignals(request),
    ).rejects.toBeInstanceOf(SourceError);
  });

  it("refuses a bad id, a bad day and a failing query without echoing the failure", async () => {
    const { execute, source: reader } = source([]);
    await expect(
      reader.readAutonomousSourcingMoveSignals({ ...request, cycleId: "nope" }),
    ).rejects.toBeInstanceOf(SourceError);
    await expect(
      reader.readAutonomousSourcingMoveSignals({ ...request, asOf: "later" }),
    ).rejects.toBeInstanceOf(SourceError);
    expect(execute).not.toHaveBeenCalled();
    const failing = createAutonomousSourcingMarketMoveSignalSource(
      async () => {
        throw new Error("secret Zed Quill");
      },
      () => new SourceError("refused"),
    );
    await expect(
      failing.readAutonomousSourcingMoveSignals(request),
    ).rejects.toThrow("refused");
  });
});
