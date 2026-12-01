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

import type {
  CompleteAutonomousSourcingLearningRunCommand,
  RecordAutonomousSourcingLearningAttemptCommand,
} from "@provena/application";

import {
  createAutonomousSourcingLearningRunWorkerRepository,
  type AutonomousSourcingLearningRunQueryExecutor,
} from "../src/autonomous-sourcing-learning-run-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  aiRun: "33333333-3333-4333-8333-333333333333",
  claimToken: "22222222-2222-4222-8222-222222222222",
  correlation: "88888888-8888-4888-8888-888888888888",
  event: "99999999-9999-4999-8999-999999999999",
  prompt: "44444444-4444-4444-8444-444444444444",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  run: "11111111-1111-4111-8111-111111111111",
  version: "55555555-5555-4555-8555-555555555555",
};
const error = () => new Error("database unavailable");

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingLearningRunQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingLearningRunWorkerRepository(execute, error),
  };
}

const sql = (
  execute: ReturnType<typeof vi.fn<AutonomousSourcingLearningRunQueryExecutor>>,
) => {
  const [strings, ...values] = execute.mock.calls[0]!;
  return { text: strings.join("?"), values };
};

const contextJson = (change: Record<string, unknown> = {}) => ({
  decisions: [
    {
      decision: "approved",
      inferredMustHaves: 2,
      judgeVerdict: "no",
      kind: "overrule",
      note: "Synthetic note about platform depth",
      number: 1,
      persona: 1,
      personaLabel: "Payments leads at Quartz",
      quickPicks: ["great_fit"],
      source: "company",
      targetCompany: { group: "recommended", name: "Quartz Pay" },
    },
    {
      decision: "rejected",
      inferredMustHaves: null,
      judgeVerdict: null,
      kind: "reject",
      note: null,
      number: 2,
      persona: null,
      personaLabel: null,
      quickPicks: [],
      source: null,
      targetCompany: null,
    },
  ],
  dismissedLines: ["A deleted synthetic line"],
  limits: { examples: 10, humanLines: 1, lines: 12 },
  lines: [
    { number: 1, origin: "human", text: "A Member line" },
    { number: 2, origin: "agent", text: "An agent line" },
  ],
  personas: [
    { active: true, label: "Payments leads at Quartz", number: 1 },
    { active: false, label: "Retired platform leads", number: 2 },
  ],
  roleBrain: {
    antiPatterns: ["Agency only"],
    locationRule: [],
    mustHaves: ["Payments"],
    niceToHaves: [],
    seniority: ["Senior"],
    targetBackgrounds: [],
  },
  ...change,
});

const beginRow = (change: Record<string, unknown> = {}) => ({
  aiRunId: ids.aiRun,
  attemptNumber: 1,
  contextJson: contextJson(),
  model: "gpt-6-sol",
  outcome: "admitted",
  outputSchemaJson: { type: "object" },
  promptTemplate: "Synthetic template",
  promptVersionId: ids.prompt,
  promptVersionNumber: 2,
  reasoningEffort: "medium",
  ...change,
});
const emptyBegin = (outcome: string) => ({
  aiRunId: null,
  attemptNumber: null,
  contextJson: null,
  model: null,
  outcome,
  outputSchemaJson: null,
  promptTemplate: null,
  promptVersionId: null,
  promptVersionNumber: null,
  reasoningEffort: null,
});

const counts = {
  droppedDismissed: 1,
  droppedDuplicate: 2,
  droppedMixedOutcome: 3,
  droppedOverLimit: 4,
  droppedPersonaMismatch: 5,
  droppedPersonalData: 6,
  droppedProtected: 7,
  droppedUncited: 8,
};
const completeCommand = (
  change: Partial<CompleteAutonomousSourcingLearningRunCommand> = {},
): CompleteAutonomousSourcingLearningRunCommand => ({
  aiRunId: ids.aiRun,
  answer: {
    lines: [
      {
        basedOnLine: null,
        decisions: [1, 2, 3],
        persona: 1,
        text: "A new line",
      },
    ],
  },
  claimToken: ids.claimToken,
  cost: { costMicroUsd: 1234, status: "calculated" },
  counts,
  inputTokenCount: 100,
  outputTokenCount: 50,
  runId: ids.run,
  ...change,
});
const recordCommand = (
  change: Partial<RecordAutonomousSourcingLearningAttemptCommand> = {},
): RecordAutonomousSourcingLearningAttemptCommand => ({
  aiRunId: ids.aiRun,
  cost: { status: "unknown" },
  errorCode: null,
  inputTokenCount: 10,
  outcome: "output_invalid",
  outputTokenCount: 5,
  runId: ids.run,
  ...change,
});

beforeEach(() => vi.clearAllMocks());

describe("enqueue", () => {
  it("queues the due runs and reads each one", async () => {
    const { execute, port } = repository([
      {
        outboxEventId: ids.event,
        roleId: ids.role,
        runId: ids.run,
        triggerKind: "decision_batch",
      },
    ]);
    expect(
      await port.enqueueDueAutonomousSourcingLearningRuns({
        batchSize: 25,
        correlationId: ids.correlation.toUpperCase(),
      }),
    ).toEqual([
      {
        outboxEventId: ids.event,
        roleId: ids.role,
        runId: ids.run,
        triggerKind: "decision_batch",
      },
    ]);
    const { text, values } = sql(execute);
    expect(text).toContain(
      "from private.enqueue_due_autonomous_sourcing_learning_runs(",
    );
    expect(values).toEqual([25, ids.correlation]);
  });

  it("reads no runs, and refuses a repeated run, an extra key and an unknown trigger", async () => {
    expect(
      await repository([]).port.enqueueDueAutonomousSourcingLearningRuns({
        batchSize: 1,
        correlationId: ids.correlation,
      }),
    ).toEqual([]);
    const row = {
      outboxEventId: ids.event,
      roleId: ids.role,
      runId: ids.run,
      triggerKind: "decision_batch",
    };
    for (const rows of [
      [row, row],
      [{ ...row, extra: 1 }],
      [{ ...row, triggerKind: "hourly" }],
    ]) {
      await expect(
        repository(rows).port.enqueueDueAutonomousSourcingLearningRuns({
          batchSize: 1,
          correlationId: ids.correlation,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a batch size or correlation id outside the contract before any query", async () => {
    for (const command of [
      { batchSize: 0, correlationId: ids.correlation },
      { batchSize: 101, correlationId: ids.correlation },
      { batchSize: 1.5, correlationId: ids.correlation },
      { batchSize: 1, correlationId: "not-a-uuid" },
    ]) {
      const { execute, port } = repository([]);
      await expect(
        port.enqueueDueAutonomousSourcingLearningRuns(command),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("claim", () => {
  it("claims a run", async () => {
    const { execute, port } = repository([
      {
        attemptCount: 1,
        claimToken: ids.claimToken,
        leaseExpiresAt: new Date("2026-11-21T12:11:00.123Z"),
        outcome: "claimed",
      },
    ]);
    expect(
      await port.claimAutonomousSourcingLearningRun(ids.run.toUpperCase()),
    ).toEqual({
      attemptCount: 1,
      claimToken: ids.claimToken,
      leaseExpiresAt: "2026-11-21T12:11:00.123Z",
      outcome: "claimed",
    });
    const { text, values } = sql(execute);
    expect(text).toContain(
      "from private.claim_autonomous_sourcing_learning_run(",
    );
    expect(values).toEqual([ids.run]);
  });

  it("reads busy with the lease end, stale and not found", async () => {
    expect(
      await repository([
        {
          attemptCount: 0,
          claimToken: null,
          leaseExpiresAt: new Date("2026-11-21T12:11:00.000Z"),
          outcome: "busy",
        },
      ]).port.claimAutonomousSourcingLearningRun(ids.run),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-21T12:11:00.000Z" });
    for (const outcome of ["stale", "not_found"] as const) {
      expect(
        await repository([
          {
            attemptCount: null,
            claimToken: null,
            leaseExpiresAt: null,
            outcome,
          },
        ]).port.claimAutonomousSourcingLearningRun(ids.run),
      ).toEqual({ outcome });
    }
  });

  it("refuses a drifted claim result", async () => {
    const claimed = {
      attemptCount: 0,
      claimToken: ids.claimToken,
      leaseExpiresAt: new Date("2026-11-21T12:11:00.000Z"),
      outcome: "claimed",
    };
    for (const rows of [
      [],
      [claimed, claimed],
      [{ ...claimed, attemptCount: 3 }],
      [{ ...claimed, claimToken: "nope" }],
      [{ ...claimed, outcome: "claimed_twice" }],
      [{ ...claimed, extra: true }],
      [{ ...claimed, outcome: "stale" }],
      [
        {
          attemptCount: null,
          claimToken: null,
          leaseExpiresAt: "2026-11-21T12:11:00.000Z",
          outcome: "stale",
        },
      ],
    ]) {
      await expect(
        repository(rows).port.claimAutonomousSourcingLearningRun(ids.run),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses an identifier that is not a UUID before any query", async () => {
    const { execute, port } = repository([]);
    await expect(
      port.claimAutonomousSourcingLearningRun("not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("begin", () => {
  it("reads the stored prompt and the bounded context an attempt starts from", async () => {
    const { execute, port } = repository([beginRow()]);
    const result = await port.beginAutonomousSourcingLearningAttempt({
      claimToken: ids.claimToken.toUpperCase(),
      runId: ids.run.toUpperCase(),
    });
    expect(result).toEqual({
      aiRunId: ids.aiRun,
      attemptNumber: 1,
      context: contextJson(),
      outcome: "admitted",
      prompt: {
        jsonSchema: { type: "object" },
        model: "gpt-6-sol",
        promptTemplate: "Synthetic template",
        reasoningEffort: "medium",
      },
      promptVersionId: ids.prompt,
      promptVersionNumber: 2,
    });
    const { text, values } = sql(execute);
    expect(text).toContain(
      "from private.begin_autonomous_sourcing_learning_attempt_v4(",
    );
    expect(text).toContain(
      'begun.prompt_version_number as "promptVersionNumber"',
    );
    expect(values).toEqual([ids.run, ids.claimToken]);
  });

  it("accepts a prompt with no stored effort", async () => {
    const result = await repository([
      beginRow({ reasoningEffort: null }),
    ]).port.beginAutonomousSourcingLearningAttempt({
      claimToken: ids.claimToken,
      runId: ids.run,
    });
    expect(result).toMatchObject({
      outcome: "admitted",
      prompt: { reasoningEffort: null },
    });
  });

  it("reads every refusal and refuses a refusal that carries a payload", async () => {
    for (const outcome of [
      "not_enabled",
      "role_inactive",
      "role_brain_not_approved",
      "prompt_unavailable",
      "monthly_cap_reached",
      "no_decisions",
      "attempts_exhausted",
      "stale",
      "invalid_request",
      "not_found",
    ] as const) {
      expect(
        await repository([
          emptyBegin(outcome),
        ]).port.beginAutonomousSourcingLearningAttempt({
          claimToken: ids.claimToken,
          runId: ids.run,
        }),
      ).toEqual({ outcome });
    }
    await expect(
      repository([
        { ...emptyBegin("no_decisions"), model: "gpt-6-sol" },
      ]).port.beginAutonomousSourcingLearningAttempt({
        claimToken: ids.claimToken,
        runId: ids.run,
      }),
    ).rejects.toThrow("database unavailable");
  });

  it("counts every stored text in code points, as the database does", async () => {
    const astral = (length: number) => "\u{1F600}".repeat(length);
    const context = contextJson();
    const decision = context.decisions[0]!;
    const read = (value: unknown) =>
      repository([
        beginRow({ contextJson: value }),
      ]).port.beginAutonomousSourcingLearningAttempt({
        claimToken: ids.claimToken,
        runId: ids.run,
      });
    // Each limit is the database's: an item of 1256 code points, a line of 300, a note of
    // 2000 and a target company name of 300, which the request builder cuts afterwards.
    const cases: readonly (readonly [
      string,
      number,
      (text: string) => unknown,
    ])[] = [
      [
        "a Role Brain item",
        1_256,
        (text) => ({
          ...context,
          roleBrain: { ...context.roleBrain, mustHaves: [text] },
        }),
      ],
      [
        "a learnings line",
        300,
        (text) => ({
          ...context,
          lines: [{ number: 1, origin: "human", text }],
        }),
      ],
      [
        "a deleted line",
        300,
        (text) => ({ ...context, dismissedLines: [text] }),
      ],
      [
        "a note",
        2_000,
        (text) => ({ ...context, decisions: [{ ...decision, note: text }] }),
      ],
      [
        "a target company name",
        300,
        (text) => ({
          ...context,
          decisions: [
            {
              ...decision,
              targetCompany: { group: "recommended", name: text },
            },
          ],
        }),
      ],
    ];
    for (const [label, limit, build] of cases) {
      const atLimit = astral(limit);
      // The text is twice the limit in UTF-16 units and exactly the limit in code points.
      expect(atLimit.length, label).toBe(limit * 2);
      await expect(read(build(atLimit)), label).resolves.toMatchObject({
        outcome: "admitted",
      });
      await expect(read(build(astral(limit + 1))), label).rejects.toThrow(
        "database unavailable",
      );
    }
  });

  it("refuses a drifted context", async () => {
    const context = contextJson();
    const decision = context.decisions[0]!;
    const drifted: readonly unknown[] = [
      { ...context, extra: [] },
      { ...context, limits: { ...context.limits, extra: 1 } },
      { ...context, limits: { ...context.limits, lines: 0 } },
      { ...context, limits: { ...context.limits, examples: 51 } },
      { ...context, roleBrain: { ...context.roleBrain, extra: [] } },
      { ...context, roleBrain: { ...context.roleBrain, mustHaves: [""] } },
      {
        ...context,
        roleBrain: {
          ...context.roleBrain,
          mustHaves: Array.from({ length: 21 }, () => "x"),
        },
      },
      { ...context, lines: [{ number: 1, origin: "robot", text: "x" }] },
      {
        ...context,
        lines: [
          { number: 1, origin: "human", text: "x" },
          { number: 1, origin: "agent", text: "y" },
        ],
      },
      {
        ...context,
        lines: [{ number: 1, origin: "human", text: "é".repeat(301) }],
      },
      { ...context, dismissedLines: Array.from({ length: 31 }, () => "x") },
      { ...context, decisions: [{ ...decision, decision: "maybe" }] },
      { ...context, decisions: [{ ...decision, kind: "shrug" }] },
      { ...context, decisions: [{ ...decision, judgeVerdict: "meh" }] },
      { ...context, decisions: [{ ...decision, quickPicks: ["made_up"] }] },
      { ...context, decisions: [{ ...decision, note: "   " }] },
      { ...context, decisions: [{ ...decision, note: "x".repeat(2_001) }] },
      { ...context, decisions: [{ ...decision, number: 0 }] },
      { ...context, decisions: [decision, decision] },
      {
        ...context,
        decisions: [
          {
            ...decision,
            targetCompany: { group: "recommended", name: "x".repeat(301) },
          },
        ],
      },
      {
        ...context,
        decisions: [
          { ...decision, targetCompany: { group: "unknown", name: "Quartz" } },
        ],
      },
      {
        ...context,
        decisions: [
          {
            ...decision,
            targetCompany: { group: "recommended", name: "Q", extra: 1 },
          },
        ],
      },
      "not an object",
      null,
    ];
    for (const value of drifted) {
      await expect(
        repository([
          beginRow({ contextJson: value }),
        ]).port.beginAutonomousSourcingLearningAttempt({
          claimToken: ids.claimToken,
          runId: ids.run,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("reads the first prompt version and no other than the domain's", async () => {
    expect(
      await repository([
        beginRow({ promptVersionNumber: 1 }),
      ]).port.beginAutonomousSourcingLearningAttempt({
        claimToken: ids.claimToken,
        runId: ids.run,
      }),
    ).toMatchObject({ outcome: "admitted", promptVersionNumber: 1 });
    for (const promptVersionNumber of [0, 3, 1.5, "2", null, undefined]) {
      await expect(
        repository([
          beginRow({ promptVersionNumber }),
        ]).port.beginAutonomousSourcingLearningAttempt({
          claimToken: ids.claimToken,
          runId: ids.run,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a context with no personas key, an extra key on a persona or a decision, and a persona that does not add up", async () => {
    const context = contextJson();
    const [first, second] = context.decisions as unknown as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    const without = (value: object, key: string) =>
      Object.fromEntries(
        Object.entries(value).filter(([name]) => name !== key),
      );
    const withoutPersonas = without(context, "personas");
    const withoutPersonaKey = without(first, "persona");
    const drifted: readonly unknown[] = [
      withoutPersonas,
      { ...context, personas: "none" },
      {
        ...context,
        personas: [{ active: true, label: "x", number: 1, extra: 1 }],
      },
      {
        ...context,
        personas: [
          { active: true, label: "x", number: 1 },
          { active: false, label: "y", number: 1 },
        ],
      },
      { ...context, personas: [{ active: true, label: "x", number: 0 }] },
      { ...context, personas: [{ active: true, label: "x", number: 100 }] },
      { ...context, personas: [{ active: "yes", label: "x", number: 1 }] },
      {
        ...context,
        personas: [{ active: true, label: "x".repeat(81), number: 1 }],
      },
      { ...context, personas: [{ active: true, label: "  ", number: 1 }] },
      {
        ...context,
        personas: Array.from({ length: 100 }, (_, index) => ({
          active: true,
          label: "x",
          number: index + 1,
        })),
      },
      { ...context, decisions: [{ ...first, extra: 1 }, second] },
      { ...context, decisions: [withoutPersonaKey, second] },
      // A decision names a persona the list does not hold.
      { ...context, decisions: [{ ...first, persona: 3 }, second] },
      { ...context, decisions: [{ ...first, persona: 0 }, second] },
      { ...context, decisions: [{ ...first, persona: 1.5 }, second] },
      { ...context, decisions: [{ ...first, personaLabel: null }, second] },
      { ...context, decisions: [{ ...first, personaLabel: "" }, second] },
      {
        ...context,
        decisions: [{ ...first, personaLabel: "x".repeat(81) }, second],
      },
      { ...context, decisions: [{ ...first, source: "elsewhere" }, second] },
      { ...context, decisions: [{ ...first, inferredMustHaves: -1 }, second] },
      {
        ...context,
        decisions: [{ ...first, inferredMustHaves: 101 }, second],
      },
      { ...context, decisions: [{ ...first, inferredMustHaves: "2" }, second] },
      // A decision no persona found carries no label and no scope.
      {
        ...context,
        decisions: [first, { ...second, personaLabel: "Orphan label" }],
      },
      { ...context, decisions: [first, { ...second, source: "market" }] },
    ];
    for (const value of drifted) {
      await expect(
        repository([
          beginRow({ contextJson: value }),
        ]).port.beginAutonomousSourcingLearningAttempt({
          claimToken: ids.claimToken,
          runId: ids.run,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("accepts a retired persona, a decision no persona found and a market search", async () => {
    const context = contextJson();
    const [first, second] = context.decisions;
    const result = await repository([
      beginRow({
        contextJson: {
          ...context,
          decisions: [
            { ...first, persona: 2, personaLabel: "Retired", source: "market" },
            second,
          ],
        },
      }),
    ]).port.beginAutonomousSourcingLearningAttempt({
      claimToken: ids.claimToken,
      runId: ids.run,
    });
    expect(result).toMatchObject({
      context: {
        decisions: [
          { persona: 2, personaLabel: "Retired", source: "market" },
          { persona: null, personaLabel: null, source: null },
        ],
        personas: [
          { active: true, number: 1 },
          { active: false, number: 2 },
        ],
      },
      outcome: "admitted",
    });
  });

  it("refuses a drifted prompt, an attempt number outside the limit and a bad identifier", async () => {
    for (const change of [
      { outputSchemaJson: [] },
      { outputSchemaJson: null },
      { attemptNumber: 0 },
      { attemptNumber: 3 },
      { reasoningEffort: "extreme" },
      { model: "" },
      { promptTemplate: "" },
      { aiRunId: "nope" },
    ]) {
      await expect(
        repository([
          beginRow(change),
        ]).port.beginAutonomousSourcingLearningAttempt({
          claimToken: ids.claimToken,
          runId: ids.run,
        }),
      ).rejects.toThrow("database unavailable");
    }
    const { execute, port } = repository([]);
    await expect(
      port.beginAutonomousSourcingLearningAttempt({
        claimToken: "nope",
        runId: ids.run,
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("record", () => {
  it("settles an invalid answer and sends the cost operands", async () => {
    const { execute, port } = repository([
      { errorCode: null, outcome: "retry" },
    ]);
    expect(
      await port.recordAutonomousSourcingLearningAttempt(recordCommand()),
    ).toEqual({ outcome: "retry" });
    const { text, values } = sql(execute);
    expect(text).toContain(
      "from private.record_autonomous_sourcing_learning_attempt(",
    );
    expect(values).toEqual([
      ids.run,
      ids.aiRun,
      "output_invalid",
      null,
      10,
      5,
      null,
      "unknown",
    ]);
  });

  it("sends a calculated cost and a provider code", async () => {
    const { execute, port } = repository([
      { errorCode: "provider_timeout", outcome: "failed" },
    ]);
    expect(
      await port.recordAutonomousSourcingLearningAttempt(
        recordCommand({
          cost: { costMicroUsd: 99, status: "calculated" },
          errorCode: "provider_timeout",
          outcome: "provider_failed",
        }),
      ),
    ).toEqual({ errorCode: "provider_timeout", outcome: "failed" });
    expect(sql(execute).values).toEqual([
      ids.run,
      ids.aiRun,
      "provider_failed",
      "provider_timeout",
      10,
      5,
      99,
      "calculated",
    ]);
  });

  it("reads the other outcomes and refuses a failure with no code", async () => {
    for (const outcome of [
      "replayed",
      "stale",
      "invalid_request",
      "not_found",
    ] as const) {
      expect(
        await repository([
          { errorCode: null, outcome },
        ]).port.recordAutonomousSourcingLearningAttempt(recordCommand()),
      ).toEqual({ outcome });
    }
    for (const row of [
      { errorCode: null, outcome: "failed" },
      { errorCode: "provider_timeout", outcome: "retry" },
      { errorCode: "made_up", outcome: "failed" },
      { errorCode: null, outcome: "done" },
    ]) {
      await expect(
        repository([row]).port.recordAutonomousSourcingLearningAttempt(
          recordCommand(),
        ),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses operands outside the contract before any query", async () => {
    for (const command of [
      recordCommand({ errorCode: "provider_timeout" }),
      recordCommand({ outcome: "provider_failed" }),
      recordCommand({ outcome: "agent_unavailable" }),
      recordCommand({
        errorCode: "provider_timeout",
        outcome: "agent_unavailable",
      }),
      recordCommand({
        errorCode: "provider_credits_exhausted",
        outcome: "provider_failed",
      }),
      recordCommand({ inputTokenCount: -1 }),
      recordCommand({ outputTokenCount: 1.5 }),
      recordCommand({ aiRunId: "nope" }),
      recordCommand({ runId: "nope" }),
      recordCommand({
        cost: { costMicroUsd: -1, status: "calculated" },
      }),
      recordCommand({
        outcome: "somehow" as "output_invalid",
      }),
    ]) {
      const { execute, port } = repository([]);
      await expect(
        port.recordAutonomousSourcingLearningAttempt(command),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("accepts the four unavailable codes for an agent that is not available", async () => {
    for (const errorCode of [
      "configuration_unavailable",
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_permission_denied",
    ] as const) {
      const { execute, port } = repository([{ errorCode, outcome: "failed" }]);
      await port.recordAutonomousSourcingLearningAttempt(
        recordCommand({ errorCode, outcome: "agent_unavailable" }),
      );
      expect(execute).toHaveBeenCalledTimes(1);
    }
  });
});

describe("complete", () => {
  it("sends the answer and counts as documents and reads what was written", async () => {
    const { execute, port } = repository([
      {
        droppedNamedPerson: 1,
        examplesWritten: 2,
        humanLinesKept: 1,
        linesWritten: 3,
        outcome: "completed",
        versionId: ids.version,
      },
    ]);
    expect(
      await port.completeAutonomousSourcingLearningRun(completeCommand()),
    ).toEqual({
      droppedNamedPerson: 1,
      examplesWritten: 2,
      humanLinesKept: 1,
      linesWritten: 3,
      outcome: "completed",
      versionId: ids.version,
    });
    const { text, values } = sql(execute);
    expect(text).toContain(
      "from private.complete_autonomous_sourcing_learning_run_v2(",
    );
    expect(text).toContain(
      'completed.dropped_named_person as "droppedNamedPerson"',
    );
    expect(values).toEqual([
      ids.run,
      ids.claimToken,
      ids.aiRun,
      JSON.stringify({
        lines: [
          {
            basedOnLine: null,
            decisions: [1, 2, 3],
            persona: 1,
            text: "A new line",
          },
        ],
      }),
      JSON.stringify(counts),
      100,
      50,
      1234,
      "calculated",
    ]);
  });

  it("reads superseded, a refused completion and the stale outcomes", async () => {
    const row = (outcome: string, versionId: string | null = null) => ({
      droppedNamedPerson: null,
      examplesWritten: null,
      humanLinesKept: null,
      linesWritten: null,
      outcome,
      versionId,
    });
    for (const outcome of [
      "superseded",
      "completion_refused",
      "stale",
      "invalid_request",
      "not_found",
    ] as const) {
      expect(
        await repository([
          row(outcome),
        ]).port.completeAutonomousSourcingLearningRun(completeCommand()),
      ).toEqual({ outcome });
    }
    expect(
      await repository([
        row("replayed", ids.version),
      ]).port.completeAutonomousSourcingLearningRun(completeCommand()),
    ).toEqual({ outcome: "replayed" });
    expect(
      await repository([
        row("replayed"),
      ]).port.completeAutonomousSourcingLearningRun(completeCommand()),
    ).toEqual({ outcome: "replayed" });
  });

  it("refuses a drifted completion result", async () => {
    const completed = {
      droppedNamedPerson: 0,
      examplesWritten: 2,
      humanLinesKept: 1,
      linesWritten: 3,
      outcome: "completed",
      versionId: ids.version,
    };
    for (const row of [
      { ...completed, droppedNamedPerson: null },
      { ...completed, droppedNamedPerson: 51 },
      { ...completed, droppedNamedPerson: -1 },
      { ...completed, outcome: "stale", versionId: null },
      { ...completed, versionId: null },
      { ...completed, linesWritten: 51 },
      { ...completed, examplesWritten: -1 },
      { ...completed, extra: 1 },
      { ...completed, outcome: "superseded" },
      { ...completed, outcome: "written" },
      { ...completed, outcome: "stale", versionId: ids.version },
    ]) {
      await expect(
        repository([row]).port.completeAutonomousSourcingLearningRun(
          completeCommand(),
        ),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses operands outside the contract before any query", async () => {
    const answer = completeCommand().answer;
    for (const command of [
      completeCommand({ runId: "nope" }),
      completeCommand({ claimToken: "nope" }),
      completeCommand({ aiRunId: "nope" }),
      completeCommand({ inputTokenCount: -1 }),
      completeCommand({
        cost: { costMicroUsd: 1.5, status: "calculated" },
      }),
      completeCommand({
        answer: {
          ...answer,
          lines: Array.from({ length: 51 }, () => answer.lines[0]!),
        },
      }),
      completeCommand({
        answer: {
          ...answer,
          lines: [
            { basedOnLine: null, decisions: [0], persona: null, text: "x" },
          ],
        },
      }),
      completeCommand({
        answer: {
          ...answer,
          lines: [
            { basedOnLine: null, decisions: [1, 2, 3], persona: 0, text: "x" },
          ],
        },
      }),
      completeCommand({
        answer: {
          ...answer,
          lines: [
            {
              basedOnLine: null,
              decisions: [1, 2, 3],
              persona: 100,
              text: "x",
            },
          ],
        },
      }),
      completeCommand({
        answer: {
          ...answer,
          lines: [
            {
              basedOnLine: null,
              decisions: [1, 2, 3],
              persona: 1.5,
              text: "x",
            },
          ],
        },
      }),
      completeCommand({
        answer: {
          ...answer,
          lines: [
            {
              basedOnLine: null,
              decisions: Array.from({ length: 21 }, (_, index) => index + 1),
              persona: null,
              text: "x",
            },
          ],
        },
      }),
      completeCommand({
        answer: {
          ...answer,
          lines: [
            { basedOnLine: 51, decisions: [1, 2, 3], persona: null, text: "x" },
          ],
        },
      }),
      completeCommand({ counts: { ...counts, droppedUncited: -1 } }),
      completeCommand({
        counts: { ...counts, droppedPersonaMismatch: 100_001 },
      }),
    ]) {
      const { execute, port } = repository([]);
      await expect(
        port.completeAutonomousSourcingLearningRun(command),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("sends no amount for a cost that is unpriced or unknown", async () => {
    for (const cost of [
      { status: "unpriced" },
      { status: "unknown" },
    ] as const) {
      const { execute, port } = repository([
        {
          droppedNamedPerson: null,
          examplesWritten: null,
          humanLinesKept: null,
          linesWritten: null,
          outcome: "superseded",
          versionId: null,
        },
      ]);
      await port.completeAutonomousSourcingLearningRun(
        completeCommand({ cost }),
      );
      expect(sql(execute).values.slice(-2)).toEqual([null, cost.status]);
    }
  });
});

describe("fail", () => {
  it("fails a run with a refusal code", async () => {
    const { execute, port } = repository([{ outcome: "failed" }]);
    expect(
      await port.failAutonomousSourcingLearningRun({
        claimToken: ids.claimToken,
        errorCode: "no_decisions",
        runId: ids.run,
      }),
    ).toEqual({ outcome: "failed" });
    const { text, values } = sql(execute);
    expect(text).toContain(
      "from private.fail_autonomous_sourcing_learning_run(",
    );
    expect(values).toEqual([ids.run, ids.claimToken, "no_decisions"]);
  });

  it("refuses a code outside the closed list, an identifier that is not a UUID and a drifted result", async () => {
    for (const command of [
      {
        claimToken: ids.claimToken,
        errorCode: "provider_timeout" as "no_decisions",
        runId: ids.run,
      },
      {
        claimToken: "nope",
        errorCode: "no_decisions" as const,
        runId: ids.run,
      },
    ]) {
      const { execute, port } = repository([]);
      await expect(
        port.failAutonomousSourcingLearningRun(command),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
    for (const rows of [
      [{ outcome: "failed", extra: 1 }],
      [{ outcome: "queued" }],
      [],
    ]) {
      await expect(
        repository(rows).port.failAutonomousSourcingLearningRun({
          claimToken: ids.claimToken,
          errorCode: "no_decisions",
          runId: ids.run,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("dead letter", () => {
  it("dead-letters a run and reads busy with the retry time", async () => {
    const { execute, port } = repository([
      { outcome: "dead_lettered", retryAt: null },
    ]);
    expect(await port.deadLetterAutonomousSourcingLearningRun(ids.run)).toEqual(
      { outcome: "dead_lettered" },
    );
    const { text, values } = sql(execute);
    expect(text).toContain(
      "from private.dead_letter_autonomous_sourcing_learning_run(",
    );
    expect(values).toEqual([ids.run]);
    expect(
      await repository([
        { outcome: "busy", retryAt: new Date("2026-11-21T12:11:00.000Z") },
      ]).port.deadLetterAutonomousSourcingLearningRun(ids.run),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-21T12:11:00.000Z" });
    for (const outcome of ["replayed", "not_found"] as const) {
      expect(
        await repository([
          { outcome, retryAt: null },
        ]).port.deadLetterAutonomousSourcingLearningRun(ids.run),
      ).toEqual({ outcome });
    }
  });

  it("refuses a drifted result and an identifier that is not a UUID", async () => {
    for (const rows of [
      [{ outcome: "busy", retryAt: null }],
      [{ outcome: "dead_lettered", retryAt: new Date() }],
      [{ outcome: "gone", retryAt: null }],
      [{ outcome: "replayed" }],
    ]) {
      await expect(
        repository(rows).port.deadLetterAutonomousSourcingLearningRun(ids.run),
      ).rejects.toThrow("database unavailable");
    }
    const { execute, port } = repository([]);
    await expect(
      port.deadLetterAutonomousSourcingLearningRun("nope"),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the runtime database", () => {
  const url = "postgresql://synthetic:synthetic@localhost:5432/synthetic";
  const doors = (database: ReturnType<typeof createDatabase>) => [
    () =>
      database.enqueueDueAutonomousSourcingLearningRuns({
        batchSize: 1,
        correlationId: ids.correlation,
      }),
    () => database.claimAutonomousSourcingLearningRun(ids.run),
    () =>
      database.beginAutonomousSourcingLearningAttempt({
        claimToken: ids.claimToken,
        runId: ids.run,
      }),
    () => database.recordAutonomousSourcingLearningAttempt(recordCommand()),
    () => database.completeAutonomousSourcingLearningRun(completeCommand()),
    () =>
      database.failAutonomousSourcingLearningRun({
        claimToken: ids.claimToken,
        errorCode: "no_decisions",
        runId: ids.run,
      }),
    () => database.deadLetterAutonomousSourcingLearningRun(ids.run),
  ];

  it("serves the learning run doors only to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "web-readiness",
      "worker-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      for (const call of doors(database)) {
        await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
      }
      await database.close();
    }
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    for (const call of doors(worker)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
