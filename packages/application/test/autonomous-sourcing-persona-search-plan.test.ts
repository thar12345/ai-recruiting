import { describe, expect, it, vi } from "vitest";

import {
  planAutonomousSourcingPersonaSearches,
  type AutonomousSourcingPersonaSearchPlanInputs,
  type AutonomousSourcingPersonaSearchPlanPort,
  type AutonomousSourcingPersonaSearchPlanSummary,
  type LoadAutonomousSourcingPersonaSearchPlanInputsResult,
  type SaveAutonomousSourcingPersonaSearchPlanCommand,
  type SaveAutonomousSourcingPersonaSearchPlanResult,
} from "../src/index.ts";

const cycleId = "00000000-0000-4000-8000-000000000001";
const command = {
  correlationId: "00000000-0000-4000-8000-0000000000c1",
  cycleId,
} as const;

const summary: AutonomousSourcingPersonaSearchPlanSummary = {
  exhaustedPersonaIds: [],
  notSentCount: 0,
  plannedCount: 2,
  stopReason: null,
};

function inputs(
  overrides: Partial<AutonomousSourcingPersonaSearchPlanInputs> = {},
): AutonomousSourcingPersonaSearchPlanInputs {
  return {
    cycleId,
    exhaustedFingerprints: [],
    headroom: { cycleMicroUsd: 1_000_000, monthMicroUsd: 1_000_000 },
    limits: {
      marketSearchesPerPersona: 1,
      marketSpendShareMaxPercent: 50,
      searchesMax: 10,
    },
    numResults: 50,
    personas: [
      {
        approvedCount: 0,
        createdAt: "2026-01-01T00:00:00.000000Z",
        employment: "current",
        exhausted: false,
        locations: ["London"],
        personaId: "00000000-0000-4000-8000-000000000011",
        rejectedCount: 0,
        sourceCompanies: [
          {
            domain: "aurora.example.test",
            listPosition: 1,
            name: "Aurora Pay",
            skipReason: null,
            targetCompanyId: "00000000-0000-4000-8000-0000000000a1",
          },
          {
            domain: null,
            listPosition: 2,
            name: "Brightwell",
            skipReason: "removed",
            targetCompanyId: "00000000-0000-4000-8000-0000000000a2",
          },
        ],
        titles: ["Payments Engineer"],
        versionId: "00000000-0000-4000-8000-000000000021",
      },
    ],
    reserveMicroUsd: 47_000,
    roleId: "00000000-0000-4000-8000-000000000031",
    ...overrides,
  };
}

function port(
  loads: readonly LoadAutonomousSourcingPersonaSearchPlanInputsResult[],
  saves: readonly SaveAutonomousSourcingPersonaSearchPlanResult[],
) {
  let loadCalls = 0;
  let saveCalls = 0;
  const load = vi.fn(
    async (): Promise<LoadAutonomousSourcingPersonaSearchPlanInputsResult> => {
      loadCalls += 1;
      return loads[Math.min(loadCalls, loads.length) - 1]!;
    },
  );
  const save = vi.fn(
    async (
      command: SaveAutonomousSourcingPersonaSearchPlanCommand,
    ): Promise<SaveAutonomousSourcingPersonaSearchPlanResult> => {
      saveCalls += 1;
      expect(command.cycleId).toBe(cycleId);
      return saves[Math.min(saveCalls, saves.length) - 1]!;
    },
  );
  const fake: AutonomousSourcingPersonaSearchPlanPort = {
    loadAutonomousSourcingPersonaSearchPlanInputs: load,
    saveAutonomousSourcingPersonaSearchPlan: save,
  };
  return { fake, load, save };
}

const clear = () => false;

describe("planAutonomousSourcingPersonaSearches", () => {
  it("words, builds and saves a plan, then returns what the database says it saved", async () => {
    const { fake, save } = port(
      [{ inputs: inputs(), outcome: "loaded" }],
      [{ outcome: "planned", summary }],
    );
    const result = await planAutonomousSourcingPersonaSearches(fake, command, {
      mentionsProtectedAttribute: clear,
    });
    expect(result).toEqual({ outcome: "planned", summary });
    expect(save).toHaveBeenCalledTimes(1);
    const saved = save.mock.calls[0]![0];
    expect(saved.cycleId).toBe(cycleId);
    expect(saved.correlationId).toBe(command.correlationId);
    expect(
      saved.plan.searches.map((search) => [
        search.scope,
        search.variantKind,
        search.queryText,
      ]),
    ).toEqual([
      [
        "company",
        "all_titles",
        "Payments Engineer currently at Aurora Pay (aurora.example.test) in London",
      ],
      ["market", "all_titles", "Payments Engineer in London"],
    ]);
    expect(saved.plan.searches[0]!.fingerprint).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("gives a persona the upkeep marked exhausted no search and no wording, and still serves the others", async () => {
    const screened: string[] = [];
    const first = inputs().personas[0]!;
    const { fake, save } = port(
      [
        {
          inputs: inputs({
            personas: [
              { ...first, exhausted: true },
              {
                ...first,
                createdAt: "2026-01-02T00:00:00.000000Z",
                personaId: "00000000-0000-4000-8000-000000000012",
                versionId: "00000000-0000-4000-8000-000000000022",
              },
            ],
          }),
          outcome: "loaded",
        },
      ],
      [{ outcome: "planned", summary }],
    );
    await planAutonomousSourcingPersonaSearches(fake, command, {
      mentionsProtectedAttribute: (text) => {
        screened.push(text);
        return false;
      },
    });
    const saved = save.mock.calls[0]![0].plan;
    expect(saved.searches.map((search) => search.personaId)).toEqual([
      "00000000-0000-4000-8000-000000000012",
      "00000000-0000-4000-8000-000000000012",
    ]);
    expect(
      saved.personas.map((persona) => [
        persona.personaId,
        persona.status,
        persona.counts.companySearchesPlanned +
          persona.counts.marketSearchesPlanned,
      ]),
    ).toEqual([
      ["00000000-0000-4000-8000-000000000011", "exhausted", 0],
      ["00000000-0000-4000-8000-000000000012", "planned", 2],
    ]);
    expect(screened).toHaveLength(2);
  });

  it("words no text for a company that gets no search", async () => {
    const screened: string[] = [];
    const { fake } = port(
      [{ inputs: inputs(), outcome: "loaded" }],
      [{ outcome: "planned", summary }],
    );
    await planAutonomousSourcingPersonaSearches(fake, command, {
      mentionsProtectedAttribute: (text) => {
        screened.push(text);
        return false;
      },
    });
    expect(screened.some((text) => text.includes("Brightwell"))).toBe(false);
  });

  it("runs the screen over every text, the market's and the company's", async () => {
    const screened: string[] = [];
    const { fake } = port(
      [{ inputs: inputs(), outcome: "loaded" }],
      [{ outcome: "planned", summary }],
    );
    await planAutonomousSourcingPersonaSearches(fake, command, {
      mentionsProtectedAttribute: (text) => {
        screened.push(text);
        return false;
      },
    });
    expect(screened).toEqual([
      "Payments Engineer currently at Aurora Pay (aurora.example.test) in London",
      "Payments Engineer in London",
    ]);
  });

  it("stores a refused query as a search that was not sent and plans the next variant", async () => {
    const { fake, save } = port(
      [
        {
          inputs: inputs({
            personas: [
              {
                ...inputs().personas[0]!,
                titles: ["Payments Engineer", "Staff Engineer"],
              },
            ],
          }),
          outcome: "loaded",
        },
      ],
      [{ outcome: "planned", summary }],
    );
    await planAutonomousSourcingPersonaSearches(fake, command, {
      mentionsProtectedAttribute: (text) =>
        text.startsWith("Payments Engineer or Staff Engineer currently"),
    });
    const rows = save.mock.calls[0]![0].plan.searches;
    expect(
      rows.map((row) => [
        row.status,
        row.failureReason,
        row.queryText === null,
      ]),
    ).toEqual([
      ["not_sent", "query_refused", true],
      ["planned", null, false],
      ["planned", null, false],
    ]);
    expect(rows[1]!.queryText).toBe(
      "Payments Engineer currently at Aurora Pay (aurora.example.test) in London",
    );
  });

  it("answers replayed without a save when the cycle is already planned", async () => {
    const { fake, save } = port(
      [{ outcome: "already_planned", summary }],
      [{ outcome: "planned", summary }],
    );
    await expect(
      planAutonomousSourcingPersonaSearches(fake, command, {
        mentionsProtectedAttribute: clear,
      }),
    ).resolves.toEqual({ outcome: "replayed", summary });
    expect(save).not.toHaveBeenCalled();
  });

  it.each([
    "not_found",
    "invalid_request",
    "not_role_personas",
    "stale",
  ] as const)("returns %s from the load without a save", async (outcome) => {
    const { fake, save } = port(
      [{ outcome }],
      [{ outcome: "planned", summary }],
    );
    await expect(
      planAutonomousSourcingPersonaSearches(fake, command, {
        mentionsProtectedAttribute: clear,
      }),
    ).resolves.toEqual({ outcome });
    expect(save).not.toHaveBeenCalled();
  });

  it("passes a save that answers replayed or stale through", async () => {
    for (const saved of [
      { outcome: "replayed", summary },
      { outcome: "stale" },
    ] as const) {
      const { fake, load } = port(
        [{ inputs: inputs(), outcome: "loaded" }],
        [saved],
      );
      await expect(
        planAutonomousSourcingPersonaSearches(fake, command, {
          mentionsProtectedAttribute: clear,
        }),
      ).resolves.toEqual(saved);
      expect(load).toHaveBeenCalledTimes(1);
    }
  });

  it("reloads and builds again once when the database refuses the plan", async () => {
    const { fake, load, save } = port(
      [
        { inputs: inputs(), outcome: "loaded" },
        {
          inputs: inputs({ exhaustedFingerprints: [] }),
          outcome: "loaded",
        },
      ],
      [
        { outcome: "refused", refusalCode: "persona_not_current" },
        { outcome: "planned", summary },
      ],
    );
    await expect(
      planAutonomousSourcingPersonaSearches(fake, command, {
        mentionsProtectedAttribute: clear,
      }),
    ).resolves.toEqual({ outcome: "planned", summary });
    expect(load).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("builds the second plan from the inputs it just loaded", async () => {
    const { fake, save } = port(
      [
        { inputs: inputs(), outcome: "loaded" },
        { inputs: inputs({ personas: [] }), outcome: "loaded" },
      ],
      [
        { outcome: "refused", refusalCode: "persona_not_current" },
        { outcome: "planned", summary },
      ],
    );
    await planAutonomousSourcingPersonaSearches(fake, command, {
      mentionsProtectedAttribute: clear,
    });
    expect(save.mock.calls[0]![0].plan.searches.length).toBe(2);
    expect(save.mock.calls[1]![0].plan.searches).toEqual([]);
  });

  it("gives up after a second refusal and returns it", async () => {
    const { fake, load, save } = port(
      [{ inputs: inputs(), outcome: "loaded" }],
      [
        { outcome: "refused", refusalCode: "company_not_plannable" },
        { outcome: "refused", refusalCode: "fingerprint_exhausted" },
      ],
    );
    await expect(
      planAutonomousSourcingPersonaSearches(fake, command, {
        mentionsProtectedAttribute: clear,
      }),
    ).resolves.toEqual({
      outcome: "refused",
      refusalCode: "fingerprint_exhausted",
    });
    expect(load).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("answers replayed when the retry finds the cycle planned meanwhile", async () => {
    const { fake, save } = port(
      [
        { inputs: inputs(), outcome: "loaded" },
        { outcome: "already_planned", summary },
      ],
      [{ outcome: "refused", refusalCode: "persona_not_current" }],
    );
    await expect(
      planAutonomousSourcingPersonaSearches(fake, command, {
        mentionsProtectedAttribute: clear,
      }),
    ).resolves.toEqual({ outcome: "replayed", summary });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("skips what the inputs name as exhausted and plans the next variant", async () => {
    const baseline = port(
      [
        {
          inputs: inputs({
            personas: [
              {
                ...inputs().personas[0]!,
                titles: ["Payments Engineer", "Staff Engineer"],
              },
            ],
          }),
          outcome: "loaded",
        },
      ],
      [{ outcome: "planned", summary }],
    );
    await planAutonomousSourcingPersonaSearches(baseline.fake, command, {
      mentionsProtectedAttribute: clear,
    });
    const first = baseline.save.mock.calls[0]![0].plan.searches[0]!;
    const next = port(
      [
        {
          inputs: inputs({
            exhaustedFingerprints: [first.fingerprint],
            personas: [
              {
                ...inputs().personas[0]!,
                titles: ["Payments Engineer", "Staff Engineer"],
              },
            ],
          }),
          outcome: "loaded",
        },
      ],
      [{ outcome: "planned", summary }],
    );
    await planAutonomousSourcingPersonaSearches(next.fake, command, {
      mentionsProtectedAttribute: clear,
    });
    const rows = next.save.mock.calls[0]![0].plan.searches;
    expect(rows.map((row) => row.fingerprint)).not.toContain(first.fingerprint);
    expect(rows[0]!.variantKind).toBe("title");
  });
});
