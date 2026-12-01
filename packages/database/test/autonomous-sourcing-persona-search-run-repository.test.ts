import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import type { PersistAutonomousSourcingPersonaResultsCommand } from "@provena/application";
import {
  autonomousSourcingPersonaSearchClaimOutcomes,
  autonomousSourcingPersonaSearchDispatchOutcomes,
  autonomousSourcingPersonaSearchFilterCountKeys,
  autonomousSourcingPersonaSearchPersistOutcomes,
  autonomousSourcingPersonaSearchSettleOutcomes,
} from "@provena/domain";

import { createAutonomousSourcingPersonaSearchRunRepository } from "../src/autonomous-sourcing/persona-search-run-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ids = {
  company: id(40),
  connection: id(50),
  cycle: id(14),
  search: id(60),
  token: id(70),
};

class RepositoryError extends Error {}
const createError = () => new RepositoryError("refused");

function criteria(overrides: Record<string, unknown> = {}) {
  return {
    blockedEmployers: [
      {
        domain: "client.example.test",
        name: "Client Company",
        providerCompanyId: null,
        targetCompanyId: null,
      },
      {
        domain: null,
        name: "Echo Excluded",
        providerCompanyId: "prov-9",
        targetCompanyId: id(41),
      },
    ],
    educationLevel: "bachelor",
    employment: "current",
    experienceYears: { max: null, min: 3 },
    locations: ["London"],
    minTenureMonths: 12,
    pastEmployerProviderIds: ["prov-2"],
    pastEmployersNamed: true,
    sourceCompanies: [
      { providerCompanyId: "prov-1", targetCompanyId: ids.company },
    ],
    titles: ["Payments Engineer"],
    ...overrides,
  };
}

function searchJson(overrides: Record<string, unknown> = {}) {
  return {
    criteria: criteria(),
    numResults: 20,
    queryText: "Payments Engineer currently at Aurora Pay",
    reserveMicroUsd: 17_000,
    scope: "company",
    searchId: ids.search,
    targetCompanyId: ids.company,
    ...overrides,
  };
}

function executorReturning(rows: unknown) {
  return vi.fn(async () => rows);
}
type Executor = ReturnType<typeof executorReturning>;
function valuesOf(execute: Executor, call = 0): readonly unknown[] {
  const arguments_ = execute.mock.calls[call] as unknown as unknown[];
  return arguments_.slice(1);
}
function repository(execute: Executor) {
  return createAutonomousSourcingPersonaSearchRunRepository(
    execute,
    createError,
  );
}

describe("the claim door", () => {
  it("sends the cycle normalized and reads the search with its criteria", async () => {
    const execute = executorReturning([
      { outcome: "claimed", searchJson: searchJson() },
    ]);
    const result = await repository(
      execute,
    ).claimAutonomousSourcingPersonaSearch(ids.cycle.toUpperCase());
    expect(valuesOf(execute)).toEqual([ids.cycle]);
    expect(result).toEqual({
      outcome: "claimed",
      search: {
        criteria: criteria(),
        numResults: 20,
        queryText: "Payments Engineer currently at Aurora Pay",
        reserveMicroUsd: 17_000,
        scope: "company",
        searchId: ids.search,
        targetCompanyId: ids.company,
      },
    });
  });

  it("reads a market search with no company", async () => {
    const result = await repository(
      executorReturning([
        {
          outcome: "claimed",
          searchJson: searchJson({ scope: "market", targetCompanyId: null }),
        },
      ]),
    ).claimAutonomousSourcingPersonaSearch(ids.cycle);
    expect(result).toMatchObject({
      outcome: "claimed",
      search: { scope: "market", targetCompanyId: null },
    });
  });

  it.each(
    autonomousSourcingPersonaSearchClaimOutcomes.filter(
      (outcome) => outcome !== "claimed",
    ),
  )("reads %s with no search", async (outcome) => {
    await expect(
      repository(
        executorReturning([{ outcome, searchJson: null }]),
      ).claimAutonomousSourcingPersonaSearch(ids.cycle),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", [{ outcome: "claimed_twice", searchJson: null }]],
    ["a missing key", [{ outcome: "done" }]],
    ["an extra key", [{ extra: 1, outcome: "done", searchJson: null }]],
    ["no row", []],
    [
      "two rows",
      [
        { outcome: "done", searchJson: null },
        { outcome: "done", searchJson: null },
      ],
    ],
    [
      "a search with a refusal",
      [{ outcome: "stale", searchJson: searchJson() }],
    ],
    ["a claim with no search", [{ outcome: "claimed", searchJson: null }]],
    [
      "an extra search key",
      [{ outcome: "claimed", searchJson: { ...searchJson(), extra: true } }],
    ],
    [
      "a missing search key",
      [
        {
          outcome: "claimed",
          searchJson: { ...searchJson(), queryText: undefined },
        },
      ],
    ],
    [
      "a bad search id",
      [{ outcome: "claimed", searchJson: searchJson({ searchId: "nope" }) }],
    ],
    [
      "a company search with no company",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({ targetCompanyId: null }),
        },
      ],
    ],
    [
      "a market search with a company",
      [{ outcome: "claimed", searchJson: searchJson({ scope: "market" }) }],
    ],
    [
      "an unknown scope",
      [{ outcome: "claimed", searchJson: searchJson({ scope: "global" }) }],
    ],
    [
      "empty query text",
      [{ outcome: "claimed", searchJson: searchJson({ queryText: "" }) }],
    ],
    [
      "query text over 500 characters",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({ queryText: "x".repeat(501) }),
        },
      ],
    ],
    [
      "query text with a line break",
      [{ outcome: "claimed", searchJson: searchJson({ queryText: "a\nb" }) }],
    ],
    [
      "zero results",
      [{ outcome: "claimed", searchJson: searchJson({ numResults: 0 }) }],
    ],
    [
      "over a hundred results",
      [{ outcome: "claimed", searchJson: searchJson({ numResults: 101 }) }],
    ],
    [
      "a negative reserve",
      [{ outcome: "claimed", searchJson: searchJson({ reserveMicroUsd: -1 }) }],
    ],
    [
      "an extra criteria key",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({ criteria: { ...criteria(), extra: 1 } }),
        },
      ],
    ],
    [
      "a bad employment",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({ employment: "past" }),
          }),
        },
      ],
    ],
    [
      "a bad education level",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({ educationLevel: "phd" }),
          }),
        },
      ],
    ],
    [
      "no titles",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({ criteria: criteria({ titles: [] }) }),
        },
      ],
    ],
    [
      "nine titles",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({
              titles: Array.from({ length: 9 }, (_, n) => `Title ${String(n)}`),
            }),
          }),
        },
      ],
    ],
    [
      "six places",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({
              locations: Array.from(
                { length: 6 },
                (_, n) => `Place ${String(n)}`,
              ),
            }),
          }),
        },
      ],
    ],
    [
      "a maximum below the minimum",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({ experienceYears: { max: 1, min: 3 } }),
          }),
        },
      ],
    ],
    [
      "an extra experience key",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({
              experienceYears: { extra: 1, max: null, min: 3 },
            }),
          }),
        },
      ],
    ],
    [
      "a tenure over ten years",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({ minTenureMonths: 121 }),
          }),
        },
      ],
    ],
    [
      "an over-long provider id",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({
              sourceCompanies: [
                {
                  providerCompanyId: "p".repeat(65),
                  targetCompanyId: ids.company,
                },
              ],
            }),
          }),
        },
      ],
    ],
    [
      "an over-long past employer id",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({ pastEmployerProviderIds: ["p".repeat(65)] }),
          }),
        },
      ],
    ],
    [
      "a repeated source company",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({
              sourceCompanies: [
                { providerCompanyId: "prov-1", targetCompanyId: ids.company },
                { providerCompanyId: "prov-2", targetCompanyId: ids.company },
              ],
            }),
          }),
        },
      ],
    ],
    [
      "a source company with a bad target id",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({
              sourceCompanies: [
                { providerCompanyId: "prov-1", targetCompanyId: "nope" },
              ],
            }),
          }),
        },
      ],
    ],
    [
      "resolved past employers on a persona that names none",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({ pastEmployersNamed: false }),
          }),
        },
      ],
    ],
    [
      "a past employers flag that is not a boolean",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({ pastEmployersNamed: "yes" }),
          }),
        },
      ],
    ],
    [
      "a blocked employer with no name",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({
              blockedEmployers: [
                {
                  domain: null,
                  name: "",
                  providerCompanyId: null,
                  targetCompanyId: null,
                },
              ],
            }),
          }),
        },
      ],
    ],
    [
      "a blocked employer with an extra key",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({
              blockedEmployers: [
                {
                  domain: null,
                  extra: 1,
                  name: "X Co",
                  providerCompanyId: null,
                  targetCompanyId: null,
                },
              ],
            }),
          }),
        },
      ],
    ],
    [
      "a blocked employer with an empty domain",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({
              blockedEmployers: [
                {
                  domain: "",
                  name: "X Co",
                  providerCompanyId: null,
                  targetCompanyId: null,
                },
              ],
            }),
          }),
        },
      ],
    ],
    [
      "a blocked employer with a bad target id",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({
              blockedEmployers: [
                {
                  domain: null,
                  name: "X Co",
                  providerCompanyId: null,
                  targetCompanyId: "nope",
                },
              ],
            }),
          }),
        },
      ],
    ],
    [
      "a blocked employer with an over-long provider id",
      [
        {
          outcome: "claimed",
          searchJson: searchJson({
            criteria: criteria({
              blockedEmployers: [
                {
                  domain: null,
                  name: "X Co",
                  providerCompanyId: "p".repeat(65),
                  targetCompanyId: null,
                },
              ],
            }),
          }),
        },
      ],
    ],
  ])("refuses %s", async (_name, rows) => {
    await expect(
      repository(executorReturning(rows)).claimAutonomousSourcingPersonaSearch(
        ids.cycle,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a cycle id that is not a uuid before querying", async () => {
    const execute = executorReturning([]);
    await expect(
      repository(execute).claimAutonomousSourcingPersonaSearch("nope"),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("turns a failing query into the runtime error without echoing it", async () => {
    const execute = vi.fn(async () => {
      throw new Error("select claimed.outcome from secret_table");
    });
    await expect(
      repository(execute).claimAutonomousSourcingPersonaSearch(ids.cycle),
    ).rejects.toThrow("refused");
  });
});

describe("the dispatch door", () => {
  const command = {
    queryText: "Payments Engineer currently at Aurora Pay",
    searchId: ids.search,
  };

  it("sends the search and the text and reads the token and lease once", async () => {
    const execute = executorReturning([
      {
        claimToken: ids.token,
        leaseExpiresAt: new Date("2026-11-29T00:11:00.000Z"),
        numResults: 20,
        outcome: "dispatched",
      },
    ]);
    const result = await repository(
      execute,
    ).markAutonomousSourcingPersonaSearchDispatched({
      ...command,
      searchId: ids.search.toUpperCase(),
    });
    expect(valuesOf(execute)).toEqual([ids.search, command.queryText]);
    expect(result).toEqual({
      claimToken: ids.token,
      leaseExpiresAt: "2026-11-29T00:11:00.000Z",
      numResults: 20,
      outcome: "dispatched",
    });
  });

  it.each(
    autonomousSourcingPersonaSearchDispatchOutcomes.filter(
      (outcome) => outcome !== "dispatched",
    ),
  )("reads %s with no token", async (outcome) => {
    await expect(
      repository(
        executorReturning([
          { claimToken: null, leaseExpiresAt: null, numResults: null, outcome },
        ]),
      ).markAutonomousSourcingPersonaSearchDispatched(command),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    [
      "an unknown outcome",
      [
        {
          claimToken: null,
          leaseExpiresAt: null,
          numResults: null,
          outcome: "sent",
        },
      ],
    ],
    [
      "a refusal that carries a token",
      [
        {
          claimToken: ids.token,
          leaseExpiresAt: null,
          numResults: null,
          outcome: "already_dispatched",
        },
      ],
    ],
    [
      "a refusal that carries a lease",
      [
        {
          claimToken: null,
          leaseExpiresAt: new Date(),
          numResults: null,
          outcome: "stale",
        },
      ],
    ],
    [
      "a dispatch with no token",
      [
        {
          claimToken: null,
          leaseExpiresAt: new Date(),
          numResults: 20,
          outcome: "dispatched",
        },
      ],
    ],
    [
      "a dispatch with a bad token",
      [
        {
          claimToken: "nope",
          leaseExpiresAt: new Date(),
          numResults: 20,
          outcome: "dispatched",
        },
      ],
    ],
    [
      "a dispatch with a lease that is not a date",
      [
        {
          claimToken: ids.token,
          leaseExpiresAt: "tomorrow",
          numResults: 20,
          outcome: "dispatched",
        },
      ],
    ],
    [
      "a dispatch for no results",
      [
        {
          claimToken: ids.token,
          leaseExpiresAt: new Date(),
          numResults: 0,
          outcome: "dispatched",
        },
      ],
    ],
    ["a missing key", [{ claimToken: null, outcome: "stale" }]],
  ])("refuses %s", async (_name, rows) => {
    await expect(
      repository(
        executorReturning(rows),
      ).markAutonomousSourcingPersonaSearchDispatched(command),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it.each([
    ["a bad search id", { ...command, searchId: "nope" }],
    ["empty text", { ...command, queryText: "" }],
    ["text over 500 characters", { ...command, queryText: "x".repeat(501) }],
    ["text with a line break", { ...command, queryText: "a\r\nb" }],
  ])("refuses %s before querying", async (_name, bad) => {
    const execute = executorReturning([]);
    await expect(
      repository(execute).markAutonomousSourcingPersonaSearchDispatched(bad),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

const zeroCounts = Object.fromEntries(
  autonomousSourcingPersonaSearchFilterCountKeys.map((key) => [key, 0]),
) as PersistAutonomousSourcingPersonaResultsCommand["filterCounts"];

function row(overrides: Record<string, unknown> = {}) {
  return {
    contentChecksum: "a".repeat(64),
    currentCompanyName: "Aurora Pay",
    currentTitle: "Payments Engineer",
    firstName: "Synthetic",
    fullName: "Synthetic Person",
    headline: null,
    lastName: "Person",
    linkedinUrl: "https://www.linkedin.com/in/synthetic-person",
    matchedTargetCompanyId: ids.company,
    photoUrl: null,
    profileJson: { schemaVersion: 5 },
    providerPersonId: "exa-person-1",
    providerRank: 1,
    ...overrides,
  };
}

function persistCommand(
  overrides: Partial<PersistAutonomousSourcingPersonaResultsCommand> = {},
): PersistAutonomousSourcingPersonaResultsCommand {
  return {
    claimToken: ids.token,
    costMicroUsd: 31_000,
    costReported: true,
    filterCounts: zeroCounts,
    providerConnectionId: ids.connection,
    returnedCount: 3,
    rows: [row()],
    searchId: ids.search,
    ...overrides,
  };
}

const persistedRow = {
  duplicateCount: 1,
  excludedEmployerCount: 4,
  identityConflictCount: 0,
  outcome: "persisted",
  persistedCount: 2,
  pipelineCount: 1,
  redactedProfileCount: 0,
  suppressedCount: 3,
};

describe("the persist door", () => {
  it("sends the rows with their matched company, the cost and the counts, and reads the answer", async () => {
    const execute = executorReturning([persistedRow]);
    const result = await repository(
      execute,
    ).persistAutonomousSourcingPersonaResults(
      persistCommand({
        claimToken: ids.token.toUpperCase(),
        rows: [
          row(),
          row({
            matchedTargetCompanyId: null,
            providerPersonId: "exa-person-2",
          }),
        ],
      }),
    );
    const values = valuesOf(execute);
    expect(values[0]).toBe(ids.search);
    expect(values[1]).toBe(ids.token);
    expect(values[2]).toBe(ids.connection);
    expect(
      (
        JSON.parse(values[3] as string) as { matchedTargetCompanyId: unknown }[]
      ).map((document) => document.matchedTargetCompanyId),
    ).toEqual([ids.company, null]);
    expect(values.slice(4, 6)).toEqual([31_000, true]);
    expect(values[6]).toBe(3);
    expect(JSON.parse(values[7] as string)).toEqual(zeroCounts);
    expect(result).toEqual({
      duplicateCount: 1,
      excludedEmployerCount: 4,
      identityConflictCount: 0,
      outcome: "persisted",
      persistedCount: 2,
      pipelineCount: 1,
      redactedProfileCount: 0,
      suppressedCount: 3,
    });
  });

  it("reads a replay as the stored answer", async () => {
    await expect(
      repository(
        executorReturning([{ ...persistedRow, outcome: "replayed" }]),
      ).persistAutonomousSourcingPersonaResults(persistCommand()),
    ).resolves.toMatchObject({ outcome: "replayed", persistedCount: 2 });
  });

  it("sends no cost when the provider reported none", async () => {
    const execute = executorReturning([persistedRow]);
    await repository(execute).persistAutonomousSourcingPersonaResults(
      persistCommand({ costMicroUsd: null, costReported: false }),
    );
    expect(valuesOf(execute).slice(4, 6)).toEqual([null, false]);
  });

  it.each(
    autonomousSourcingPersonaSearchPersistOutcomes.filter(
      (outcome) => outcome !== "persisted" && outcome !== "replayed",
    ),
  )("reads %s with no counts", async (outcome) => {
    await expect(
      repository(
        executorReturning([
          {
            duplicateCount: null,
            excludedEmployerCount: null,
            identityConflictCount: null,
            outcome,
            persistedCount: null,
            pipelineCount: null,
            redactedProfileCount: null,
            suppressedCount: null,
          },
        ]),
      ).persistAutonomousSourcingPersonaResults(persistCommand()),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", { ...persistedRow, outcome: "stored" }],
    ["a refusal that carries a count", { ...persistedRow, outcome: "stale" }],
    ["a missing count", { ...persistedRow, suppressedCount: undefined }],
    ["a negative count", { ...persistedRow, persistedCount: -1 }],
    [
      "more people persisted than a search can ask for",
      { ...persistedRow, persistedCount: 101 },
    ],
    ["an extra key", { ...persistedRow, extra: 1 }],
  ])("refuses %s in the answer", async (_name, answer) => {
    await expect(
      repository(
        executorReturning([answer]),
      ).persistAutonomousSourcingPersonaResults(persistCommand()),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it.each([
    ["a bad search id", { searchId: "nope" }],
    ["a bad token", { claimToken: "nope" }],
    ["a bad connection id", { providerConnectionId: "nope" }],
    [
      "a row with no matched company key",
      { rows: [{ ...row(), matchedTargetCompanyId: undefined }] },
    ],
    [
      "a row with a matched company that is not a uuid",
      { rows: [row({ matchedTargetCompanyId: "nope" })] },
    ],
    ["a row with an extra key", { rows: [{ ...row(), extra: 1 }] }],
    [
      "a row with a short checksum",
      { rows: [row({ contentChecksum: "abc" })] },
    ],
    [
      "a row with a profile of another schema version",
      { rows: [row({ profileJson: { schemaVersion: 4 } })] },
    ],
    ["a row with no name", { rows: [row({ fullName: "" })] }],
    [
      "a row with an over-long provider person id",
      { rows: [row({ providerPersonId: "x".repeat(201) })] },
    ],
    ["a row with an empty headline", { rows: [row({ headline: "" })] }],
    [
      "more than a hundred rows",
      {
        returnedCount: 101,
        rows: Array.from({ length: 101 }, (_, n) =>
          row({ providerPersonId: `exa-${String(n)}` }),
        ),
      },
    ],
    [
      "a reported cost with no amount",
      { costMicroUsd: null, costReported: true },
    ],
    ["a negative cost", { costMicroUsd: -1 }],
    ["a cost over a thousand dollars", { costMicroUsd: 1_000_000_001 }],
    ["fewer returned than stored", { returnedCount: 0 }],
    ["more than a thousand returned", { returnedCount: 1_001 }],
    [
      "counts missing a key",
      { filterCounts: { ...zeroCounts, education: undefined } as never },
    ],
    [
      "counts with an extra key",
      { filterCounts: { ...zeroCounts, suppressed: 0 } as never },
    ],
    ["a negative count", { filterCounts: { ...zeroCounts, title: -1 } }],
  ])("refuses %s before querying", async (_name, overrides) => {
    const execute = executorReturning([persistedRow]);
    await expect(
      repository(execute).persistAutonomousSourcingPersonaResults(
        persistCommand(
          overrides as Partial<PersistAutonomousSourcingPersonaResultsCommand>,
        ),
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the settle door", () => {
  const command = {
    costMicroUsd: null,
    costReported: false,
    failureReason: "provider_timeout",
    outcome: "failed",
    searchId: ids.search,
  } as const;

  it("sends the outcome, the cost and the reason", async () => {
    const execute = executorReturning([{ outcome: "settled" }]);
    await expect(
      repository(execute).settleAutonomousSourcingPersonaSearch({
        ...command,
        costMicroUsd: 2_500,
        costReported: true,
        searchId: ids.search.toUpperCase(),
      }),
    ).resolves.toEqual({ outcome: "settled" });
    expect(valuesOf(execute)).toEqual([
      ids.search,
      "failed",
      2_500,
      true,
      "provider_timeout",
    ]);
  });

  it.each(autonomousSourcingPersonaSearchSettleOutcomes)(
    "reads %s",
    async (outcome) => {
      await expect(
        repository(
          executorReturning([{ outcome }]),
        ).settleAutonomousSourcingPersonaSearch(command),
      ).resolves.toEqual({ outcome });
    },
  );

  it.each([
    ["an unknown outcome", [{ outcome: "done" }]],
    ["an extra key", [{ extra: 1, outcome: "settled" }]],
    ["no row", []],
  ])("refuses %s in the answer", async (_name, rows) => {
    await expect(
      repository(executorReturning(rows)).settleAutonomousSourcingPersonaSearch(
        command,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it.each([
    ["a bad search id", { searchId: "nope" }],
    [
      "not_sent, which a dispatched search cannot become",
      { outcome: "not_sent" },
    ],
    ["an unknown reason", { failureReason: "query_refused" }],
    ["a reported cost with no amount", { costReported: true }],
    ["a negative cost", { costMicroUsd: -1, costReported: true }],
  ])("refuses %s before querying", async (_name, overrides) => {
    const execute = executorReturning([{ outcome: "settled" }]);
    await expect(
      repository(execute).settleAutonomousSourcingPersonaSearch({
        ...command,
        ...overrides,
      } as never),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the persona search run doors in the database client", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("serves the four doors to the worker runtime only", async () => {
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.claimAutonomousSourcingPersonaSearch(ids.cycle),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.markAutonomousSourcingPersonaSearchDispatched({
        queryText: "x",
        searchId: ids.search,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.persistAutonomousSourcingPersonaResults(persistCommand()),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.settleAutonomousSourcingPersonaSearch({
        costMicroUsd: null,
        costReported: false,
        failureReason: "provider_timeout",
        outcome: "failed",
        searchId: ids.search,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    await web.close();

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockResolvedValue([{ outcome: "done", searchJson: null }]);
    await expect(
      worker.claimAutonomousSourcingPersonaSearch(ids.cycle),
    ).resolves.toEqual({ outcome: "done" });
    await worker.close();
    await expect(
      worker.claimAutonomousSourcingPersonaSearch(ids.cycle),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });
});
