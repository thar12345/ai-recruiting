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

import type { SaveAutonomousSourcingPersonaSearchPlanCommand } from "@provena/application";
import {
  autonomousSourcingPersonaSearchCompanySkipReasons,
  autonomousSourcingPersonaSearchPlanLoadOutcomes,
  autonomousSourcingPersonaSearchPlanRefusals,
  autonomousSourcingPersonaSearchPlanSaveOutcomes,
  autonomousSourcingPersonaSearchPlanStops,
} from "@provena/domain";

import { createAutonomousSourcingPersonaSearchPlanRepository } from "../src/autonomous-sourcing/persona-search-plan-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fingerprint = (n: number): string => String(n).padStart(64, "0");

const ids = {
  company: id(40),
  correlation: id(12),
  cycle: id(14),
  persona: id(30),
  role: id(10),
  version: id(31),
};

class RepositoryError extends Error {}
const createError = () => new RepositoryError("refused");

function sourceCompany(overrides: Record<string, unknown> = {}) {
  return {
    domain: "aurora.example.test",
    listPosition: 1,
    name: "Aurora Pay",
    skipReason: null,
    targetCompanyId: ids.company,
    ...overrides,
  };
}

function persona(overrides: Record<string, unknown> = {}) {
  return {
    approvedCount: 3,
    createdAt: "2026-11-29T16:00:00.123456Z",
    employment: "current",
    exhausted: false,
    locations: ["London"],
    personaId: ids.persona,
    rejectedCount: 1,
    sourceCompanies: [sourceCompany()],
    titles: ["Payments Engineer"],
    versionId: ids.version,
    ...overrides,
  };
}

function inputs(overrides: Record<string, unknown> = {}) {
  return {
    cycleId: ids.cycle,
    exhaustedFingerprints: [fingerprint(1)],
    headroom: { cycleMicroUsd: 74_000_000, monthMicroUsd: -5 },
    limits: {
      marketSearchesPerPersona: 1,
      marketSpendShareMaxPercent: 25,
      searchesMax: 40,
    },
    numResults: 50,
    personas: [persona()],
    reserveMicroUsd: 47_000,
    roleId: ids.role,
    ...overrides,
  };
}

const summaryJson = {
  exhaustedPersonaIds: [ids.persona],
  notSentCount: 1,
  plannedCount: 7,
  stopReason: "search_limit",
};
const summary = {
  exhaustedPersonaIds: [ids.persona],
  notSentCount: 1,
  plannedCount: 7,
  stopReason: "search_limit",
};

function executorReturning(rows: unknown) {
  return vi.fn(async () => rows);
}
type Executor = ReturnType<typeof executorReturning>;
function valuesOf(execute: Executor, call = 0): readonly unknown[] {
  const arguments_ = execute.mock.calls[call] as unknown as unknown[];
  return arguments_.slice(1);
}
function repository(execute: Executor) {
  return createAutonomousSourcingPersonaSearchPlanRepository(
    execute,
    createError,
  );
}
function loadRow(overrides: Record<string, unknown> = {}) {
  return [
    {
      inputsJson: inputs(),
      outcome: "loaded",
      summaryJson: null,
      ...overrides,
    },
  ];
}

describe("the load door", () => {
  it("sends the cycle normalized and reads the inputs", async () => {
    const execute = executorReturning(loadRow());
    const result = await repository(
      execute,
    ).loadAutonomousSourcingPersonaSearchPlanInputs(ids.cycle.toUpperCase());
    expect(valuesOf(execute)).toEqual([ids.cycle]);
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") throw new Error("not loaded");
    expect(result.inputs).toEqual({
      cycleId: ids.cycle,
      exhaustedFingerprints: [fingerprint(1)],
      headroom: { cycleMicroUsd: 74_000_000, monthMicroUsd: -5 },
      limits: {
        marketSearchesPerPersona: 1,
        marketSpendShareMaxPercent: 25,
        searchesMax: 40,
      },
      numResults: 50,
      personas: [persona()],
      reserveMicroUsd: 47_000,
      roleId: ids.role,
    });
  });

  it("reads a persona the upkeep marked exhausted", async () => {
    const execute = executorReturning(
      loadRow({
        inputsJson: inputs({ personas: [persona({ exhausted: true })] }),
      }),
    );
    const result = await repository(
      execute,
    ).loadAutonomousSourcingPersonaSearchPlanInputs(ids.cycle);
    if (result.outcome !== "loaded") throw new Error("not loaded");
    expect(result.inputs.personas.map((entry) => entry.exhausted)).toEqual([
      true,
    ]);
  });

  it("reads the summary of a planned cycle", async () => {
    const result = await repository(
      executorReturning([
        { inputsJson: null, outcome: "already_planned", summaryJson },
      ]),
    ).loadAutonomousSourcingPersonaSearchPlanInputs(ids.cycle);
    expect(result).toEqual({ outcome: "already_planned", summary });
  });

  it.each(
    autonomousSourcingPersonaSearchPlanLoadOutcomes.filter(
      (outcome) => outcome !== "loaded" && outcome !== "already_planned",
    ),
  )("reads %s with no inputs and no summary", async (outcome) => {
    await expect(
      repository(
        executorReturning([{ inputsJson: null, outcome, summaryJson: null }]),
      ).loadAutonomousSourcingPersonaSearchPlanInputs(ids.cycle),
    ).resolves.toEqual({ outcome });
  });

  it("reads every skip reason, a missing domain and an employment of each kind", async () => {
    for (const skipReason of [
      null,
      ...autonomousSourcingPersonaSearchCompanySkipReasons,
    ]) {
      const result = await repository(
        executorReturning(
          loadRow({
            inputsJson: inputs({
              personas: [
                persona({
                  employment: "either",
                  sourceCompanies: [
                    sourceCompany({ domain: null, skipReason }),
                  ],
                }),
              ],
            }),
          }),
        ),
      ).loadAutonomousSourcingPersonaSearchPlanInputs(ids.cycle);
      expect(result.outcome).toBe("loaded");
    }
  });

  it.each([
    ["an extra key", loadRow({ inputsJson: { ...inputs(), extra: 1 } })],
    [
      "a missing key",
      loadRow({
        inputsJson: Object.fromEntries(
          Object.entries(inputs()).filter(([key]) => key !== "reserveMicroUsd"),
        ),
      }),
    ],
    [
      "an unknown outcome",
      [{ inputsJson: null, outcome: "elsewhere", summaryJson: null }],
    ],
    ["a loaded outcome with a summary", loadRow({ summaryJson })],
    [
      "a refusal with inputs",
      [{ inputsJson: inputs(), outcome: "stale", summaryJson: null }],
    ],
    [
      "a planned cycle with inputs",
      [{ inputsJson: inputs(), outcome: "already_planned", summaryJson }],
    ],
    [
      "a planned cycle with no summary",
      [{ inputsJson: null, outcome: "already_planned", summaryJson: null }],
    ],
    [
      "a summary with an extra key",
      [
        {
          inputsJson: null,
          outcome: "already_planned",
          summaryJson: { ...summaryJson, extra: 1 },
        },
      ],
    ],
    [
      "a summary with an unknown stop",
      [
        {
          inputsJson: null,
          outcome: "already_planned",
          summaryJson: { ...summaryJson, stopReason: "whenever" },
        },
      ],
    ],
    ["another cycle", loadRow({ inputsJson: inputs({ cycleId: id(99) }) })],
    ["a bad role id", loadRow({ inputsJson: inputs({ roleId: "role" }) })],
    ["no rows", []],
    ["two rows", [...loadRow(), ...loadRow()]],
    [
      "a fingerprint of the wrong form",
      loadRow({ inputsJson: inputs({ exhaustedFingerprints: ["abc"] }) }),
    ],
    [
      "a repeated fingerprint",
      loadRow({
        inputsJson: inputs({
          exhaustedFingerprints: [fingerprint(1), fingerprint(1)],
        }),
      }),
    ],
    [
      "a limit out of range",
      loadRow({
        inputsJson: inputs({
          limits: {
            marketSearchesPerPersona: 6,
            marketSpendShareMaxPercent: 25,
            searchesMax: 40,
          },
        }),
      }),
    ],
    ["too many results", loadRow({ inputsJson: inputs({ numResults: 101 }) })],
    [
      "a negative reserve",
      loadRow({ inputsJson: inputs({ reserveMicroUsd: -1 }) }),
    ],
    [
      "a persona with an unknown employment",
      loadRow({
        inputsJson: inputs({ personas: [persona({ employment: "past" })] }),
      }),
    ],
    [
      "a persona age that is not fixed width",
      loadRow({
        inputsJson: inputs({
          personas: [persona({ createdAt: "2026-11-29T16:00:00.123+00:00" })],
        }),
      }),
    ],
    [
      "a persona with no title",
      loadRow({ inputsJson: inputs({ personas: [persona({ titles: [] })] }) }),
    ],
    [
      "a persona with an empty title",
      loadRow({
        inputsJson: inputs({ personas: [persona({ titles: [""] })] }),
      }),
    ],
    [
      "a persona whose exhausted flag is not a boolean",
      loadRow({
        inputsJson: inputs({ personas: [persona({ exhausted: "yes" })] }),
      }),
    ],
    [
      "a persona with no exhausted flag",
      loadRow({
        inputsJson: inputs({
          personas: [
            Object.fromEntries(
              Object.entries(persona()).filter(([key]) => key !== "exhausted"),
            ),
          ],
        }),
      }),
    ],
    [
      "a persona with an extra key",
      loadRow({
        inputsJson: inputs({ personas: [{ ...persona(), extra: 1 }] }),
      }),
    ],
    [
      "the same persona twice",
      loadRow({
        inputsJson: inputs({
          personas: [persona(), persona({ versionId: id(32) })],
        }),
      }),
    ],
    [
      "the same version twice",
      loadRow({
        inputsJson: inputs({
          personas: [persona(), persona({ personaId: id(33) })],
        }),
      }),
    ],
    [
      "a company with an unknown skip reason",
      loadRow({
        inputsJson: inputs({
          personas: [
            persona({
              sourceCompanies: [sourceCompany({ skipReason: "tired" })],
            }),
          ],
        }),
      }),
    ],
    [
      "a company with no name",
      loadRow({
        inputsJson: inputs({
          personas: [
            persona({ sourceCompanies: [sourceCompany({ name: "" })] }),
          ],
        }),
      }),
    ],
    [
      "the same company twice",
      loadRow({
        inputsJson: inputs({
          personas: [
            persona({
              sourceCompanies: [
                sourceCompany(),
                sourceCompany({ listPosition: 2 }),
              ],
            }),
          ],
        }),
      }),
    ],
    [
      "a company position of zero",
      loadRow({
        inputsJson: inputs({
          personas: [
            persona({ sourceCompanies: [sourceCompany({ listPosition: 0 })] }),
          ],
        }),
      }),
    ],
  ] as const)("refuses %s", async (_name, rows) => {
    await expect(
      repository(
        executorReturning(rows),
      ).loadAutonomousSourcingPersonaSearchPlanInputs(ids.cycle),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a cycle id that is not a uuid before it asks", async () => {
    const execute = executorReturning(loadRow());
    await expect(
      repository(execute).loadAutonomousSourcingPersonaSearchPlanInputs(
        "cycle",
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("turns a failing query into the repository's error and says nothing else", async () => {
    await expect(
      repository(
        vi.fn(async () => {
          throw new Error("select ... persona text");
        }),
      ).loadAutonomousSourcingPersonaSearchPlanInputs(ids.cycle),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof RepositoryError && error.message === "refused",
    );
  });
});

const command: SaveAutonomousSourcingPersonaSearchPlanCommand = {
  correlationId: ids.correlation.toUpperCase(),
  cycleId: ids.cycle.toUpperCase(),
  plan: {
    personas: [
      {
        counts: {
          companiesSkipped: 0,
          companySearchesPlanned: 1,
          duplicatesSkipped: 0,
          marketSearchesPlanned: 0,
          pairsExhausted: 0,
          queriesRefused: 1,
          variantsSkippedLowYield: 0,
        },
        personaId: ids.persona.toUpperCase(),
        rank: 0,
        status: "planned",
        versionId: ids.version.toUpperCase(),
      },
    ],
    searches: [
      {
        failureReason: "query_refused",
        fingerprint: fingerprint(1),
        ordinal: 0,
        personaId: ids.persona,
        queryText: null,
        scope: "company",
        status: "not_sent",
        targetCompanyId: ids.company.toUpperCase(),
        variantIndex: 0,
        variantKind: "all_titles",
        versionId: ids.version,
      },
      {
        failureReason: null,
        fingerprint: fingerprint(2),
        ordinal: 1,
        personaId: ids.persona,
        queryText: "Payments Engineer in London",
        scope: "market",
        status: "planned",
        targetCompanyId: null,
        variantIndex: 0,
        variantKind: "all_titles",
        versionId: ids.version,
      },
    ],
    stopReason: "monthly_cap_reached",
  },
};

function saveRow(overrides: Record<string, unknown> = {}) {
  return [
    {
      exhaustedPersonaIds: [ids.persona],
      notSentCount: 1,
      outcome: "planned",
      plannedCount: 7,
      refusalCode: null,
      stopReason: "search_limit",
      ...overrides,
    },
  ];
}

describe("the save door", () => {
  it("sends the cycle, the exact plan document and the correlation id, normalized", async () => {
    const execute = executorReturning(saveRow());
    const result =
      await repository(execute).saveAutonomousSourcingPersonaSearchPlan(
        command,
      );
    expect(result).toEqual({ outcome: "planned", summary });
    const values = valuesOf(execute);
    expect(values[0]).toBe(ids.cycle);
    expect(values[2]).toBe(ids.correlation);
    expect(JSON.parse(values[1] as string)).toEqual({
      personas: [
        {
          counts: {
            companiesSkipped: 0,
            companySearchesPlanned: 1,
            duplicatesSkipped: 0,
            marketSearchesPlanned: 0,
            pairsExhausted: 0,
            queriesRefused: 1,
            variantsSkippedLowYield: 0,
          },
          personaId: ids.persona,
          rank: 0,
          status: "planned",
          versionId: ids.version,
        },
      ],
      searches: [
        {
          failureReason: "query_refused",
          fingerprint: fingerprint(1),
          ordinal: 0,
          personaId: ids.persona,
          queryText: null,
          scope: "company",
          status: "not_sent",
          targetCompanyId: ids.company,
          variantIndex: 0,
          variantKind: "all_titles",
          versionId: ids.version,
        },
        {
          failureReason: null,
          fingerprint: fingerprint(2),
          ordinal: 1,
          personaId: ids.persona,
          queryText: "Payments Engineer in London",
          scope: "market",
          status: "planned",
          targetCompanyId: null,
          variantIndex: 0,
          variantKind: "all_titles",
          versionId: ids.version,
        },
      ],
      stopReason: "monthly_cap_reached",
    });
  });

  it("reads a replay with its summary", async () => {
    await expect(
      repository(
        executorReturning(
          saveRow({
            exhaustedPersonaIds: [],
            outcome: "replayed",
            stopReason: null,
          }),
        ),
      ).saveAutonomousSourcingPersonaSearchPlan(command),
    ).resolves.toEqual({
      outcome: "replayed",
      summary: { ...summary, exhaustedPersonaIds: [], stopReason: null },
    });
  });

  it.each(autonomousSourcingPersonaSearchPlanRefusals)(
    "reads the refusal %s",
    async (refusalCode) => {
      await expect(
        repository(
          executorReturning(
            saveRow({
              exhaustedPersonaIds: null,
              notSentCount: null,
              outcome: "refused",
              plannedCount: null,
              refusalCode,
              stopReason: null,
            }),
          ),
        ).saveAutonomousSourcingPersonaSearchPlan(command),
      ).resolves.toEqual({ outcome: "refused", refusalCode });
    },
  );

  it.each(
    autonomousSourcingPersonaSearchPlanSaveOutcomes.filter(
      (outcome) =>
        outcome !== "planned" &&
        outcome !== "replayed" &&
        outcome !== "refused",
    ),
  )("reads %s with nothing else", async (outcome) => {
    await expect(
      repository(
        executorReturning(
          saveRow({
            exhaustedPersonaIds: null,
            notSentCount: null,
            outcome,
            plannedCount: null,
            stopReason: null,
          }),
        ),
      ).saveAutonomousSourcingPersonaSearchPlan(command),
    ).resolves.toEqual({ outcome });
  });

  it("reads every stop reason of a saved plan", async () => {
    for (const stopReason of [
      null,
      ...autonomousSourcingPersonaSearchPlanStops,
    ]) {
      await expect(
        repository(
          executorReturning(saveRow({ stopReason })),
        ).saveAutonomousSourcingPersonaSearchPlan(command),
      ).resolves.toMatchObject({ outcome: "planned" });
    }
  });

  it.each([
    ["an unknown outcome", saveRow({ outcome: "elsewhere" })],
    [
      "an unknown refusal code",
      saveRow({
        exhaustedPersonaIds: null,
        notSentCount: null,
        outcome: "refused",
        plannedCount: null,
        refusalCode: "tired",
        stopReason: null,
      }),
    ],
    [
      "a refusal that names counts",
      saveRow({ outcome: "refused", refusalCode: "search_limit" }),
    ],
    [
      "a refusal with no code",
      saveRow({
        exhaustedPersonaIds: null,
        notSentCount: null,
        outcome: "refused",
        plannedCount: null,
        stopReason: null,
      }),
    ],
    ["a plan with a refusal code", saveRow({ refusalCode: "search_limit" })],
    ["a plan with no count", saveRow({ plannedCount: null })],
    ["a plan with a negative count", saveRow({ notSentCount: -1 })],
    ["a plan with too many rows", saveRow({ plannedCount: 5001 })],
    ["a plan with an unknown stop", saveRow({ stopReason: "whenever" })],
    [
      "a plan with a bad persona id",
      saveRow({ exhaustedPersonaIds: ["persona"] }),
    ],
    [
      "a plan with a repeated persona id",
      saveRow({ exhaustedPersonaIds: [ids.persona, ids.persona] }),
    ],
    ["a stale outcome with counts", saveRow({ outcome: "stale" })],
    ["an extra column", [{ ...saveRow()[0], extra: 1 }]],
    ["no rows", []],
  ] as const)("refuses %s", async (_name, rows) => {
    await expect(
      repository(
        executorReturning(rows),
      ).saveAutonomousSourcingPersonaSearchPlan(command),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses an id that is not a uuid before it asks", async () => {
    const execute = executorReturning(saveRow());
    await expect(
      repository(execute).saveAutonomousSourcingPersonaSearchPlan({
        ...command,
        cycleId: "cycle",
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      repository(execute).saveAutonomousSourcingPersonaSearchPlan({
        ...command,
        correlationId: "correlation",
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the persona search plan doors in the database client", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("serves the two doors to the worker runtime only", async () => {
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.loadAutonomousSourcingPersonaSearchPlanInputs(ids.cycle),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.saveAutonomousSourcingPersonaSearchPlan(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    await web.close();

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockResolvedValue([
      { inputsJson: null, outcome: "stale", summaryJson: null },
    ]);
    await expect(
      worker.loadAutonomousSourcingPersonaSearchPlanInputs(ids.cycle),
    ).resolves.toEqual({ outcome: "stale" });
    prisma.query.mockResolvedValue(
      saveRow({
        exhaustedPersonaIds: null,
        notSentCount: null,
        outcome: "not_found",
        plannedCount: null,
        stopReason: null,
      }),
    );
    await expect(
      worker.saveAutonomousSourcingPersonaSearchPlan(command),
    ).resolves.toEqual({ outcome: "not_found" });
    await worker.close();
    await expect(
      worker.loadAutonomousSourcingPersonaSearchPlanInputs(ids.cycle),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });
});
