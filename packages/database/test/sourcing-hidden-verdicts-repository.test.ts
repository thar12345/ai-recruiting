import { describe, expect, it, vi } from "vitest";

import { createSourcingHiddenVerdictsRepository } from "../src/sourcing-hidden-verdicts-repository.ts";
import type { SourcingHiddenVerdictsQueryExecutor } from "../src/sourcing-hidden-verdicts-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const command = {
  actorAuthUserId: id(2),
  actorMemberId: id(1),
  afterResultId: null,
  limit: 100,
  roleId: id(3),
  runId: id(4),
};

function setup(result: unknown) {
  const statements: string[] = [];
  const values: unknown[][] = [];
  const execute: SourcingHiddenVerdictsQueryExecutor = vi.fn(
    async (sql, ...parameters) => {
      statements.push(sql.join("?"));
      values.push(parameters);
      return result;
    },
  );
  return {
    port: createSourcingHiddenVerdictsRepository(
      execute,
      () => new Error("runtime database error"),
    ),
    statements,
    values,
  };
}

const requirement = {
  explanation: "Synthetic explanation.",
  id: "payments",
  label: "Worked on payments",
  status: "fail",
  verdict: "not",
};
const entry = (n: number) => ({
  personId: id(100 + n),
  requirements: [requirement],
  resultId: id(200 + n),
});
const loaded = (rowJson: unknown, hasNext = false, hiddenCount = 2) => ({
  hasNext,
  hiddenCount,
  outcome: "loaded",
  rowJson,
});

describe("the hidden verdicts door", () => {
  it("passes every argument and reads each row of the page", async () => {
    const fixture = setup([loaded(entry(1), true), loaded(entry(2), true)]);

    await expect(
      fixture.port.loadSourcingRunHiddenVerdicts({
        ...command,
        afterResultId: id(9),
        limit: 2,
      }),
    ).resolves.toEqual({
      hasNext: true,
      hiddenCount: 2,
      outcome: "loaded",
      rows: [entry(1), entry(2)],
    });
    expect(fixture.statements[0]).toContain(
      "private.load_sourcing_run_hidden_verdicts(",
    );
    expect(fixture.values[0]).toEqual([id(1), id(2), id(3), id(4), id(9), 2]);
  });

  it("reads an empty page as one row with no entry", async () => {
    const fixture = setup([loaded(null, false, 0)]);
    await expect(
      fixture.port.loadSourcingRunHiddenVerdicts(command),
    ).resolves.toEqual({
      hasNext: false,
      hiddenCount: 0,
      outcome: "loaded",
      rows: [],
    });
  });

  it("keeps a redacted explanation as null", async () => {
    const fixture = setup([
      loaded({
        ...entry(1),
        requirements: [{ ...requirement, explanation: null, label: null }],
      }),
    ]);
    const result = await fixture.port.loadSourcingRunHiddenVerdicts(command);
    expect(result).toMatchObject({
      rows: [{ requirements: [{ explanation: null, label: null }] }],
    });
  });

  it.each(["actor_forbidden", "run_not_found"] as const)(
    "reads the refusal %s with empty fields",
    async (outcome) => {
      const fixture = setup([
        { hasNext: null, hiddenCount: null, outcome, rowJson: null },
      ]);
      await expect(
        fixture.port.loadSourcingRunHiddenVerdicts(command),
      ).resolves.toEqual({ outcome });
    },
  );

  it.each([
    ["no rows", []],
    ["a result that is not a list", { outcome: "loaded" }],
    [
      "an unknown outcome",
      [{ hasNext: null, hiddenCount: null, outcome: "other", rowJson: null }],
    ],
    [
      "a refusal that carries a count",
      [
        {
          hasNext: null,
          hiddenCount: 1,
          outcome: "actor_forbidden",
          rowJson: null,
        },
      ],
    ],
    ["a missing key", [{ hasNext: false, hiddenCount: 0, outcome: "loaded" }]],
    ["an extra key", [{ ...loaded(null), extra: 1 }]],
    ["an entry with an extra key", [loaded({ ...entry(1), name: "Sam" })]],
    ["an entry with a bad person id", [loaded({ ...entry(1), personId: "x" })]],
    [
      "an unknown verdict",
      [
        loaded({
          ...entry(1),
          requirements: [{ ...requirement, verdict: "maybe" }],
        }),
      ],
    ],
    [
      "a requirement with an extra key",
      [
        loaded({
          ...entry(1),
          requirements: [{ ...requirement, profileText: "x" }],
        }),
      ],
    ],
    ["a negative count", [loaded(null, false, -1)]],
    [
      "page rows that disagree",
      [loaded(entry(1), true), loaded(entry(2), false)],
    ],
    ["a null row among several", [loaded(entry(1)), loaded(null)]],
  ])("refuses %s", async (_name, result) => {
    const fixture = setup(result);
    await expect(
      fixture.port.loadSourcingRunHiddenVerdicts(command),
    ).rejects.toThrow("runtime database error");
  });

  it("maps a query failure to the runtime error and echoes nothing", async () => {
    const execute: SourcingHiddenVerdictsQueryExecutor = vi.fn(async () => {
      throw new Error("secret detail");
    });
    const port = createSourcingHiddenVerdictsRepository(
      execute,
      () => new Error("runtime database error"),
    );
    await expect(port.loadSourcingRunHiddenVerdicts(command)).rejects.toThrow(
      "runtime database error",
    );
  });
});
