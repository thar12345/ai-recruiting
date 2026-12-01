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

import {
  autonomousSourcingMoveReadBeginOutcomes,
  autonomousSourcingMoveReadCloseOutcomes,
  autonomousSourcingMoveReadSettleOutcomes,
  autonomousSourcingMoveReadStageOutcomes,
  autonomousSourcingMoveReadWebOutcomes,
  type AutonomousSourcingMoveFact,
} from "@provena/domain";

import { createAutonomousSourcingMoveReadRepository } from "../src/autonomous-sourcing/move-read-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ids = {
  claim: id(3),
  cycle: id(4),
  member: id(5),
  auth: id(6),
  person: id(7),
  result: id(9),
  role: id(10),
  run: id(11),
  read: id(12),
  prompt: id(13),
};

class RepositoryError extends Error {}
const createError = () => new RepositoryError("refused");

function executorReturning(rows: unknown) {
  return vi.fn(async () => rows);
}
type Executor = ReturnType<typeof executorReturning>;
function valuesOf(execute: Executor): readonly unknown[] {
  const arguments_ = execute.mock.calls[0] as unknown as unknown[];
  return arguments_.slice(1);
}
function textOf(execute: Executor): string {
  const arguments_ = execute.mock.calls[0] as unknown as [TemplateStringsArray];
  return arguments_[0].join("?");
}
const doors = (execute: Executor) =>
  createAutonomousSourcingMoveReadRepository(execute, createError);

const facts: readonly AutonomousSourcingMoveFact[] = [
  { id: "t1", kind: "employer_tenure_months", months: 47 },
  { estimate: true, id: "v1", kind: "vesting_estimate", stage: "cliff_passed" },
  { id: "o1", kind: "openness_score", score: 40, scoredOn: "2026-11-30" },
];

const date = (value: string) => ({ precision: "month", value });
const entry = (overrides: Record<string, unknown> = {}) => ({
  companyId: null,
  endDate: null,
  providerCompanyId: "exa-1",
  startDate: date("2022-03"),
  title: "Engineer",
  ...overrides,
});
const pendingRow = (overrides: Record<string, unknown> = {}) => ({
  personId: ids.person,
  profile: {
    currentEmployment: [entry()],
    pastEmployment: [
      entry({ endDate: date("2022-02"), startDate: date("2019-01") }),
    ],
    schemaVersion: 5,
  },
  resultId: ids.result,
  ...overrides,
});
const stageRow = (overrides: Record<string, unknown> = {}) => ({
  enabled: true,
  outcome: "loaded",
  pendingJson: [pendingRow()],
  promptVersionId: ids.prompt,
  remainingCount: 4,
  ...overrides,
});
const emptyStage = (outcome: string, enabled: boolean | null) => ({
  enabled,
  outcome,
  pendingJson: null,
  promptVersionId: null,
  remainingCount: null,
});

const stage = (execute: Executor) =>
  doors(execute).loadAutonomousSourcingMoveReadStage({
    claimToken: ids.claim,
    cycleId: ids.cycle,
    limit: 50,
  });

describe("the stage door", () => {
  it("calls the door with the cycle, the claim and the limit, and reads the pending results", async () => {
    const execute = executorReturning([stageRow()]);
    const result = await stage(execute);
    expect(textOf(execute)).toContain(
      "private.load_autonomous_sourcing_move_read_stage(",
    );
    expect(valuesOf(execute)).toEqual([ids.cycle, ids.claim, 50]);
    expect(result).toEqual({
      outcome: "loaded",
      pending: [
        {
          personId: ids.person,
          profile: {
            currentEmployment: [entry()],
            pastEmployment: [
              entry({ endDate: date("2022-02"), startDate: date("2019-01") }),
            ],
            schemaVersion: 5,
          },
          resultId: ids.result,
        },
      ],
      promptVersionId: ids.prompt,
      remaining: 4,
    });
  });

  it("answers each refusal with no other field", async () => {
    for (const [outcome, enabled] of [
      ["disabled", false],
      ["prompt_unavailable", true],
      ["stale", null],
      ["not_found", null],
      ["invalid_request", null],
    ] as const) {
      expect(
        await stage(executorReturning([emptyStage(outcome, enabled)])),
      ).toEqual({
        outcome,
      });
    }
    expect(autonomousSourcingMoveReadStageOutcomes).toHaveLength(6);
  });

  it.each([
    ["an unknown outcome", { outcome: "later" }],
    [
      "a refusal that carries a field",
      emptyStage("stale", null) && {
        ...emptyStage("stale", null),
        remainingCount: 1,
      },
    ],
    ["a disabled answer that says enabled", emptyStage("disabled", true)],
    ["a loaded answer that is not enabled", stageRow({ enabled: false })],
    [
      "a missing key",
      Object.fromEntries(
        Object.entries(stageRow()).filter(([key]) => key !== "remainingCount"),
      ),
    ],
    ["an extra key", { ...stageRow(), extra: 1 }],
    [
      "a pending list over the limit",
      stageRow({ pendingJson: Array.from({ length: 51 }, () => pendingRow()) }),
    ],
    [
      "a pending entry with an extra key",
      stageRow({ pendingJson: [{ ...pendingRow(), name: "Zed" }] }),
    ],
    [
      "a profile with an extra key",
      stageRow({
        pendingJson: [
          pendingRow({
            profile: {
              currentEmployment: [],
              fullName: "Zed",
              pastEmployment: [],
              schemaVersion: 5,
            },
          }),
        ],
      }),
    ],
    [
      "an employment entry with an employer name",
      stageRow({
        pendingJson: [
          pendingRow({
            profile: {
              currentEmployment: [{ ...entry(), employerName: "X" }],
              pastEmployment: [],
              schemaVersion: 5,
            },
          }),
        ],
      }),
    ],
    [
      "too many employment entries",
      stageRow({
        pendingJson: [
          pendingRow({
            profile: {
              currentEmployment: Array.from({ length: 21 }, () => entry()),
              pastEmployment: [],
              schemaVersion: 5,
            },
          }),
        ],
      }),
    ],
    [
      "a date with an unknown precision",
      stageRow({
        pendingJson: [
          pendingRow({
            profile: {
              currentEmployment: [
                entry({ startDate: { precision: "hour", value: "2022" } }),
              ],
              pastEmployment: [],
              schemaVersion: 5,
            },
          }),
        ],
      }),
    ],
    [
      "a bad person id",
      stageRow({ pendingJson: [pendingRow({ personId: "nope" })] }),
    ],
    ["a negative remaining count", stageRow({ remainingCount: -1 })],
  ])("refuses %s", async (_name, row) => {
    await expect(stage(executorReturning([row]))).rejects.toBeInstanceOf(
      RepositoryError,
    );
  });

  it("refuses no row, two rows and a failing query, and a bad id or limit before any query", async () => {
    await expect(stage(executorReturning([]))).rejects.toBeInstanceOf(
      RepositoryError,
    );
    await expect(
      stage(executorReturning([stageRow(), stageRow()])),
    ).rejects.toBeInstanceOf(RepositoryError);
    const failing = vi.fn(async () => {
      throw new Error("boom with Zed Quill");
    });
    await expect(stage(failing)).rejects.toThrow("refused");
    const execute = executorReturning([stageRow()]);
    for (const bad of [
      { claimToken: "nope", cycleId: ids.cycle, limit: 5 },
      { claimToken: ids.claim, cycleId: "nope", limit: 5 },
      { claimToken: ids.claim, cycleId: ids.cycle, limit: 0 },
      { claimToken: ids.claim, cycleId: ids.cycle, limit: 51 },
    ]) {
      await expect(
        doors(execute).loadAutonomousSourcingMoveReadStage(bad),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("lowercases an identifier before the query", async () => {
    const execute = executorReturning([stageRow()]);
    await doors(execute).loadAutonomousSourcingMoveReadStage({
      claimToken: ids.claim.toUpperCase(),
      cycleId: ids.cycle.toUpperCase(),
      limit: 5,
    });
    expect(valuesOf(execute)).toEqual([ids.cycle, ids.claim, 5]);
  });
});

const admittedRow = (overrides: Record<string, unknown> = {}) => ({
  aiRunId: ids.run,
  attemptNumber: 1,
  factsJson: facts,
  model: "gpt-6-sol",
  moveReadId: ids.read,
  outcome: "admitted",
  outputSchemaJson: { type: "object" },
  promptTemplate: "Estimate how likely one person is to move.",
  promptVersionId: ids.prompt,
  reasoningEffort: "medium",
  ...overrides,
});
const nullBegin = (outcome: string) => ({
  aiRunId: null,
  attemptNumber: null,
  factsJson: null,
  model: null,
  moveReadId: null,
  outcome,
  outputSchemaJson: null,
  promptTemplate: null,
  promptVersionId: null,
  reasoningEffort: null,
});
const begin = (execute: Executor, overrides: Record<string, unknown> = {}) =>
  doors(execute).beginAutonomousSourcingMoveRead({
    claimToken: ids.claim,
    cycleId: ids.cycle,
    facts,
    resultId: ids.result,
    signalsAsOf: "2026-11-30",
    ...overrides,
  } as never);

describe("the begin door", () => {
  it("sends the facts as json and the day, and reads an admitted call", async () => {
    const execute = executorReturning([admittedRow()]);
    const result = await begin(execute);
    expect(textOf(execute)).toContain(
      "private.begin_autonomous_sourcing_move_read(",
    );
    expect(valuesOf(execute)).toEqual([
      ids.cycle,
      ids.claim,
      ids.result,
      JSON.stringify(facts),
      "2026-11-30",
    ]);
    expect(result).toEqual({
      aiRunId: ids.run,
      attemptNumber: 1,
      facts,
      jsonSchema: { type: "object" },
      model: "gpt-6-sol",
      moveReadId: ids.read,
      outcome: "admitted",
      promptTemplate: "Estimate how likely one person is to move.",
      promptVersionId: ids.prompt,
      reasoningEffort: "medium",
    });
  });

  it("reads a result with nothing beyond tenure, and every refusal, with no other field", async () => {
    expect(
      await begin(
        executorReturning([
          {
            ...nullBegin("not_enough_data"),
            factsJson: facts.slice(0, 2),
            moveReadId: ids.read,
          },
        ]),
      ),
    ).toEqual({ moveReadId: ids.read, outcome: "not_enough_data" });
    for (const outcome of autonomousSourcingMoveReadBeginOutcomes.filter(
      (name) => name !== "admitted" && name !== "not_enough_data",
    )) {
      expect(await begin(executorReturning([nullBegin(outcome)]))).toEqual({
        outcome,
      });
    }
  });

  it.each([
    ["an unknown outcome", nullBegin("later")],
    [
      "a refusal that carries a field",
      { ...nullBegin("busy"), model: "gpt-6-sol" },
    ],
    [
      "an admitted call with an invalid fact",
      admittedRow({
        factsJson: [{ id: "t1", kind: "employer_tenure_months", months: -1 }],
      }),
    ],
    [
      "an admitted call with a schema that is not an object",
      admittedRow({ outputSchemaJson: "x" }),
    ],
    ["an attempt past two", admittedRow({ attemptNumber: 3 })],
    ["an unknown effort", admittedRow({ reasoningEffort: "extreme" })],
    ["a bad run id", admittedRow({ aiRunId: "nope" })],
    [
      "not_enough_data with a run",
      {
        ...nullBegin("not_enough_data"),
        aiRunId: ids.run,
        factsJson: facts.slice(0, 2),
        moveReadId: ids.read,
      },
    ],
  ])("refuses %s", async (_name, row) => {
    await expect(begin(executorReturning([row]))).rejects.toBeInstanceOf(
      RepositoryError,
    );
  });

  it("refuses facts that are not valid, a bad day and a bad id before any query", async () => {
    const execute = executorReturning([admittedRow()]);
    for (const overrides of [
      { facts: [{ id: "t1", kind: "age", months: 1 }] },
      { facts: [...facts, ...facts] },
      { signalsAsOf: "yesterday" },
      { resultId: "nope" },
      { claimToken: "nope" },
    ]) {
      await expect(begin(execute, overrides)).rejects.toBeInstanceOf(
        RepositoryError,
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

const answer = {
  band: "high",
  factors: [{ direction: "more_likely", factId: "t1", note: "Long tenure." }],
  score: 70,
  status: "scored",
  summary: "Long tenure makes a move more likely.",
} as const;
const settleCommand = (overrides: Record<string, unknown> = {}) =>
  ({
    aiRunId: ids.run,
    answer,
    claimToken: ids.claim,
    cost: { costMicroUsd: 30_000, status: "calculated" },
    errorCode: null,
    inputTokenCount: 1200,
    kind: "answered",
    moveReadId: ids.read,
    outputTokenCount: 400,
    ...overrides,
  }) as never;
const settle = (execute: Executor, overrides: Record<string, unknown> = {}) =>
  doors(execute).settleAutonomousSourcingMoveRead(settleCommand(overrides));

describe("the settle door", () => {
  it("sends exactly the answer's keys and the cost, and reads the status", async () => {
    const execute = executorReturning([
      { outcome: "settled", status: "scored" },
    ]);
    expect(await settle(execute)).toEqual({
      outcome: "settled",
      status: "scored",
    });
    expect(textOf(execute)).toContain(
      "private.settle_autonomous_sourcing_move_read(",
    );
    const values = valuesOf(execute);
    expect(values.slice(0, 3)).toEqual([ids.read, ids.claim, ids.run]);
    expect(values[3]).toBe("answered");
    expect(JSON.parse(values[4] as string)).toEqual(answer);
    expect(Object.keys(JSON.parse(values[4] as string)).sort()).toEqual([
      "band",
      "factors",
      "score",
      "status",
      "summary",
    ]);
    expect(values.slice(5)).toEqual([null, 1200, 400, 30_000, "calculated"]);
  });

  it("sends an invalid answer, a provider failure and a reader that cannot be asked", async () => {
    const execute = executorReturning([
      { outcome: "settled", status: "invalid" },
    ]);
    await settle(execute, {
      answer: { invalidReason: "protected_attribute", status: "invalid" },
    });
    expect(JSON.parse(valuesOf(execute)[4] as string)).toEqual({
      invalidReason: "protected_attribute",
      status: "invalid",
    });
    const failed = executorReturning([
      { outcome: "settled", status: "reading" },
    ]);
    await settle(failed, {
      answer: null,
      cost: { status: "unknown" },
      errorCode: "provider_timeout",
      kind: "provider_failed",
    });
    expect(valuesOf(failed).slice(3)).toEqual([
      "provider_failed",
      null,
      "provider_timeout",
      1200,
      400,
      null,
      "unknown",
    ]);
    const unavailable = executorReturning([
      { outcome: "replayed", status: "skipped" },
    ]);
    expect(
      await settle(unavailable, {
        answer: null,
        cost: { status: "unpriced" },
        errorCode: "provider_credits_exhausted",
        kind: "reader_unavailable",
      }),
    ).toEqual({ outcome: "replayed", status: "skipped" });
  });

  it("reads every refusal with no status", async () => {
    for (const outcome of autonomousSourcingMoveReadSettleOutcomes.filter(
      (name) => name !== "settled" && name !== "replayed",
    )) {
      expect(
        await settle(executorReturning([{ outcome, status: null }])),
      ).toEqual({ outcome });
    }
  });

  it.each([
    ["a band that is not the score's", { answer: { ...answer, band: "low" } }],
    ["a score over 100", { answer: { ...answer, score: 101, band: "high" } }],
    ["no factor", { answer: { ...answer, factors: [] } }],
    [
      "six factors",
      {
        answer: {
          ...answer,
          factors: Array.from({ length: 6 }, () => answer.factors[0]),
        },
      },
    ],
    ["a two-line summary", { answer: { ...answer, summary: "one\ntwo" } }],
    [
      "a note over 160 characters",
      {
        answer: {
          ...answer,
          factors: [{ ...answer.factors[0], note: "x".repeat(161) }],
        },
      },
    ],
    [
      "an unknown direction",
      {
        answer: {
          ...answer,
          factors: [{ ...answer.factors[0], direction: "sideways" }],
        },
      },
    ],
    [
      "an unknown invalid reason",
      { answer: { invalidReason: "because", status: "invalid" } },
    ],
    [
      "a kind that is not answered with an answer",
      { kind: "provider_failed", errorCode: "provider_timeout" },
    ],
    ["an answered call with no answer", { answer: null }],
    ["an answered call with an error code", { errorCode: "provider_timeout" }],
    [
      "a provider failure with an unavailable code the door would not accept for the reader",
      {
        answer: null,
        kind: "reader_unavailable",
        errorCode: "provider_timeout",
      },
    ],
    ["an unknown kind", { kind: "later" }],
    ["a negative token count", { inputTokenCount: -1 }],
    [
      "a cost over the ceiling",
      { cost: { costMicroUsd: 1_000_000_000_001, status: "calculated" } },
    ],
    ["a bad id", { moveReadId: "nope" }],
  ])("refuses %s before any query", async (_name, overrides) => {
    const execute = executorReturning([
      { outcome: "settled", status: "scored" },
    ]);
    await expect(settle(execute, overrides)).rejects.toBeInstanceOf(
      RepositoryError,
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an unknown outcome or status", async () => {
    await expect(
      settle(executorReturning([{ outcome: "later", status: null }])),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      settle(executorReturning([{ outcome: "settled", status: "maybe" }])),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      settle(executorReturning([{ outcome: "stale", status: "scored" }])),
    ).rejects.toBeInstanceOf(RepositoryError);
  });
});

describe("the close door", () => {
  const close = (
    execute: Executor,
    skipReason: string | null = "cycle_cap_reached",
  ) =>
    doors(execute).closeAutonomousSourcingMoveReadStage({
      claimToken: ids.claim,
      cycleId: ids.cycle,
      skipReason: skipReason as never,
    });

  it("sends the reason, or none, and reads the count", async () => {
    const execute = executorReturning([{ outcome: "closed", skippedCount: 3 }]);
    expect(await close(execute)).toEqual({
      outcome: "closed",
      skippedCount: 3,
    });
    expect(valuesOf(execute)).toEqual([
      ids.cycle,
      ids.claim,
      "cycle_cap_reached",
    ]);
    const none = executorReturning([{ outcome: "replayed", skippedCount: 0 }]);
    await close(none, null);
    expect(valuesOf(none)[2]).toBeNull();
  });

  it("reads every refusal with no count and refuses anything else", async () => {
    for (const outcome of autonomousSourcingMoveReadCloseOutcomes.filter(
      (name) => name !== "closed" && name !== "replayed",
    )) {
      expect(
        await close(executorReturning([{ outcome, skippedCount: null }])),
      ).toEqual({ outcome });
    }
    await expect(
      close(executorReturning([{ outcome: "stale", skippedCount: 1 }])),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      close(executorReturning([{ outcome: "later", skippedCount: null }])),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      close(executorReturning([{ outcome: "closed", skippedCount: -1 }])),
    ).rejects.toBeInstanceOf(RepositoryError);
    const execute = executorReturning([{ outcome: "closed", skippedCount: 0 }]);
    await expect(close(execute, "tired")).rejects.toBeInstanceOf(
      RepositoryError,
    );
    expect(execute).not.toHaveBeenCalled();
  });
});

const actor = { actorAuthUserId: ids.auth, actorMemberId: ids.member };
const readView = (overrides: Record<string, unknown> = {}) => ({
  band: "high",
  factors: [
    {
      direction: "more_likely",
      fact: facts[0],
      factId: "t1",
      note: "Long tenure.",
    },
  ],
  notAvailableReason: null,
  resultId: ids.result,
  score: 70,
  signalsAsOf: "2026-11-30",
  status: "scored",
  summary: "Long tenure makes a move more likely.",
  ...overrides,
});
const unavailableView = (reason: string, status = "skipped") =>
  readView({
    band: null,
    factors: [],
    notAvailableReason: reason,
    score: null,
    signalsAsOf: null,
    status,
    summary: null,
  });
const web = (execute: Executor, resultIds: readonly string[] = [ids.result]) =>
  doors(execute).loadAutonomousSourcingMoveReads(actor, ids.role, resultIds);

describe("the web read", () => {
  it("sends the actor, the Role and the ids and reads each read with the fact it cites", async () => {
    const execute = executorReturning([
      { enabled: true, outcome: "loaded", readsJson: [readView()] },
    ]);
    const result = await web(execute);
    expect(textOf(execute)).toContain(
      "private.load_autonomous_sourcing_move_reads(",
    );
    expect(valuesOf(execute)).toEqual([
      ids.member,
      ids.auth,
      ids.role,
      [ids.result],
    ]);
    expect(result).toEqual({
      enabled: true,
      outcome: "loaded",
      reads: [
        {
          band: "high",
          factors: [
            {
              direction: "more_likely",
              fact: facts[0],
              factId: "t1",
              note: "Long tenure.",
            },
          ],
          notAvailableReason: null,
          resultId: ids.result,
          score: 70,
          signalsAsOf: "2026-11-30",
          status: "scored",
          summary: "Long tenure makes a move more likely.",
        },
      ],
    });
  });

  it("reads a score that is not available with its reason, redacted or skipped", async () => {
    for (const [reason, status] of [
      ["not_enough_data", "not_enough_data"],
      ["invalid", "invalid"],
      ["redacted", "scored"],
      ["cycle_cap_reached", "skipped"],
    ] as const) {
      const result = await web(
        executorReturning([
          {
            enabled: true,
            outcome: "loaded",
            readsJson: [unavailableView(reason, status)],
          },
        ]),
      );
      expect(result).toMatchObject({
        outcome: "loaded",
        reads: [
          {
            notAvailableReason: reason,
            score: null,
            summary: null,
            factors: [],
          },
        ],
      });
    }
  });

  it("reads the switch being off as no read, and every refusal", async () => {
    expect(
      await web(
        executorReturning([
          { enabled: false, outcome: "loaded", readsJson: [] },
        ]),
      ),
    ).toEqual({ enabled: false, outcome: "loaded", reads: [] });
    for (const outcome of autonomousSourcingMoveReadWebOutcomes.filter(
      (name) => name !== "loaded",
    )) {
      expect(
        await web(
          executorReturning([{ enabled: null, outcome, readsJson: null }]),
        ),
      ).toEqual({ outcome });
    }
  });

  it.each([
    [
      "a result nobody asked about",
      { readsJson: [readView({ resultId: id(99) })] },
    ],
    ["a repeated result", { readsJson: [readView(), readView()] }],
    ["a read with an extra key", { readsJson: [{ ...readView(), facts: [] }] }],
    [
      "reads while the switch is off",
      { enabled: false, readsJson: [readView()] },
    ],
    [
      "a band that is not the score's",
      { readsJson: [readView({ band: "low" })] },
    ],
    [
      "a scored read with no factor",
      { readsJson: [readView({ factors: [] })] },
    ],
    [
      "a factor whose fact is another",
      {
        readsJson: [
          readView({
            factors: [
              {
                direction: "more_likely",
                fact: facts[1],
                factId: "t1",
                note: "x",
              },
            ],
          }),
        ],
      },
    ],
    [
      "a factor whose fact is not a fact",
      {
        readsJson: [
          readView({
            factors: [
              {
                direction: "more_likely",
                fact: { id: "t1", kind: "age", months: 4 },
                factId: "t1",
                note: "x",
              },
            ],
          }),
        ],
      },
    ],
    [
      "a factor cited twice",
      {
        readsJson: [
          readView({ factors: [readView().factors[0], readView().factors[0]] }),
        ],
      },
    ],
    [
      "a note with a line break",
      {
        readsJson: [
          readView({ factors: [{ ...readView().factors[0], note: "a\nb" }] }),
        ],
      },
    ],
    [
      "an unavailable read with a score",
      { readsJson: [readView({ notAvailableReason: "invalid" })] },
    ],
    ["an unknown reason", { readsJson: [unavailableView("shy")] }],
    ["a status of reading", { readsJson: [readView({ status: "reading" })] }],
    ["a bad day", { readsJson: [readView({ signalsAsOf: "soon" })] }],
    [
      "more than 200 reads",
      { readsJson: Array.from({ length: 201 }, () => readView()) },
    ],
  ])("refuses %s", async (_name, overrides) => {
    await expect(
      web(
        executorReturning([{ enabled: true, outcome: "loaded", ...overrides }]),
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a refusal that carries a field and an unknown outcome", async () => {
    await expect(
      web(
        executorReturning([
          { enabled: true, outcome: "role_not_found", readsJson: null },
        ]),
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      web(
        executorReturning([
          { enabled: null, outcome: "later", readsJson: null },
        ]),
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses bad ids and more than 200 ids before any query", async () => {
    const execute = executorReturning([]);
    await expect(web(execute, ["nope"])).rejects.toBeInstanceOf(
      RepositoryError,
    );
    await expect(
      web(
        execute,
        Array.from({ length: 201 }, (_, n) => id(1000 + n)),
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      doors(execute).loadAutonomousSourcingMoveReads(
        { actorAuthUserId: "x", actorMemberId: ids.member },
        ids.role,
        [],
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the runtime guard", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  it("serves the four worker doors and the signals to the worker only and the read to the web only", async () => {
    const workerCalls = (database: ReturnType<typeof createDatabase>) => [
      () =>
        database.loadAutonomousSourcingMoveReadStage({
          claimToken: ids.claim,
          cycleId: ids.cycle,
          limit: 5,
        }),
      () =>
        database.beginAutonomousSourcingMoveRead({
          claimToken: ids.claim,
          cycleId: ids.cycle,
          facts,
          resultId: ids.result,
          signalsAsOf: "2026-11-30",
        }),
      () => database.settleAutonomousSourcingMoveRead(settleCommand()),
      () =>
        database.closeAutonomousSourcingMoveReadStage({
          claimToken: ids.claim,
          cycleId: ids.cycle,
          skipReason: null,
        }),
      () =>
        database.readAutonomousSourcingMoveSignals({
          asOf: "2026-11-30",
          currentTitle: null,
          cycleId: ids.cycle,
          employerExaCompanyId: null,
          personId: ids.person,
          resultId: ids.result,
        }),
    ];
    const webCall = (database: ReturnType<typeof createDatabase>) => () =>
      database.loadAutonomousSourcingMoveReads(actor, ids.role, []);

    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    for (const call of workerCalls(web)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
    prisma.query.mockResolvedValue([
      { enabled: null, outcome: "role_not_found", readsJson: null },
    ]);
    await expect(webCall(web)()).resolves.toEqual({
      outcome: "role_not_found",
    });
    await web.close();

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(webCall(worker)()).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    prisma.query.mockResolvedValue([{ outcome: "stale", skippedCount: null }]);
    await expect(workerCalls(worker)[3]!()).resolves.toEqual({
      outcome: "stale",
    });
    await worker.close();
    await expect(workerCalls(worker)[3]!()).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
  });
});
