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
  CompleteAutonomousSourcingPersonaWritingCommand,
  RecordAutonomousSourcingPersonaWritingAttemptCommand,
  RequestAutonomousSourcingPersonaWritingCommand,
} from "@provena/application";
import type { AutonomousSourcingRolePersonaSpec } from "@provena/domain";

import { createAutonomousSourcingPersonaWritingRepository } from "../src/autonomous-sourcing/persona-writing-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ids = {
  ai: id(21),
  brief: id(11),
  correlation: id(12),
  cycle: id(14),
  key: id(13),
  role: id(10),
  run: id(20),
  token: id(22),
};

class RepositoryError extends Error {}
const createError = () => new RepositoryError("refused");

const spec: AutonomousSourcingRolePersonaSpec = {
  currentEmployers: [id(30)],
  educationLevel: "none",
  employment: "current",
  experienceYears: { max: 8, min: 3 },
  locations: ["London"],
  minTenureMonths: 12,
  pastEmployers: [],
  schemaVersion: 2,
  titles: ["Payments Engineer"],
};

const brief = {
  antiPatterns: [],
  company: {
    growth: [],
    sellsTo: [],
    stage: {
      fundingTotalUsd: null,
      growthBasisPoints: null,
      headcount: 50,
      latestRound: null,
    },
    stageAndFunding: [],
    whatTheyDo: [],
  },
  locationRule: [],
  mustHaves: [
    { id: "m1", sourceKey: "must_have:1", text: "Five years of payments" },
  ],
  namedCompanies: [],
  niceToHaves: [],
  role: { companyId: id(9), id: ids.role, title: "Payments lead" },
  schemaVersion: 1,
  seniority: {
    band: { levelMax: "senior", levelMin: "mid", yearsMax: 10, yearsMin: 3 },
    texts: [],
  },
  targetBackgrounds: [],
};

const numbers = {
  approved: 0,
  codePassed: 0,
  found: 0,
  maybe: 0,
  no: 0,
  rejected: 0,
  strong: 0,
};

function inputsJson(overrides: Record<string, unknown> = {}) {
  return {
    brief,
    briefId: ids.brief,
    cycleId: ids.cycle,
    learningsVersionId: null,
    lessons: [],
    limits: { companyPool: 40, personasMax: 15, sourceCompaniesMax: 12 },
    personas: [
      {
        held: false,
        label: "Payments engineers",
        numbers,
        personaId: id(40),
        rationale: "Engineers at payment companies.",
        spec,
        versionId: id(41),
        versionNumber: 1,
      },
    ],
    previousUncovered: [],
    roleId: ids.role,
    runId: ids.run,
    targetCompanies: [
      {
        domain: null,
        listPosition: 1,
        name: "Aurora Pay",
        providerCompanyId: null,
        sources: [{ reason: "Strong team", sourceGroup: "recommended" }],
        targetCompanyId: id(30),
      },
    ],
    trigger: "first",
    ...overrides,
  };
}

const requestCommand: RequestAutonomousSourcingPersonaWritingCommand = {
  briefId: ids.brief,
  correlationId: ids.correlation,
  cycleId: ids.cycle,
  requestKey: ids.key,
  requestedByMemberId: null,
  roleId: ids.role,
  trigger: "first",
};

const refusals = [
  { path: "personas[0].spec.skills", reason: "output_invalid" as const },
];

const recordCommand: RecordAutonomousSourcingPersonaWritingAttemptCommand = {
  aiRunId: ids.ai,
  answer: { keep: [], personas: [] },
  cost: { costMicroUsd: 12_345, status: "calculated" },
  errorCode: null,
  inputTokenCount: 1000,
  outcome: "refused",
  outputTokenCount: 500,
  refusals,
  runId: ids.run,
};

const completeCommand: CompleteAutonomousSourcingPersonaWritingCommand = {
  aiRunId: ids.ai,
  answer: { keep: ["p1"], personas: [] },
  claimToken: ids.token,
  cost: { status: "unknown" },
  inputTokenCount: 1000,
  outputTokenCount: 500,
  retiredPersonaIds: [id(42)],
  runId: ids.run,
  uncoveredTargetCompanyIds: [id(33)],
  writes: [
    { label: "Payments engineers", personaId: null, rationale: "Why.", spec },
    {
      label: "Ledger engineers",
      personaId: id(40),
      rationale: "Why.",
      spec,
    },
  ],
};

function beginRow(overrides: Record<string, unknown> = {}) {
  return [
    {
      aiRunId: ids.ai,
      attemptNumber: 1,
      inputsJson: inputsJson(),
      model: "gpt-6-sol",
      outcome: "admitted",
      outputSchemaJson: { type: "object" },
      promptTemplate: "Write personas.",
      promptVersionId: id(23),
      reasoningEffort: "medium",
      repairJson: null,
      ...overrides,
    },
  ];
}

function emptyBeginRow(outcome: string) {
  return [
    {
      aiRunId: null,
      attemptNumber: null,
      inputsJson: null,
      model: null,
      outcome,
      outputSchemaJson: null,
      promptTemplate: null,
      promptVersionId: null,
      reasoningEffort: null,
      repairJson: null,
    },
  ];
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
  return createAutonomousSourcingPersonaWritingRepository(execute, createError);
}

describe("the request door", () => {
  it("sends normalized ids and reads every outcome", async () => {
    const execute = executorReturning([
      {
        failureReason: null,
        outcome: "queued",
        runId: ids.run,
        runStatus: "writing",
      },
    ]);
    const result = await repository(
      execute,
    ).requestAutonomousSourcingPersonaWriting({
      ...requestCommand,
      roleId: ids.role.toUpperCase(),
    });
    expect(result).toEqual({ outcome: "queued", runId: ids.run });
    expect(valuesOf(execute)).toEqual([
      ids.role,
      ids.key,
      "first",
      ids.cycle,
      ids.brief,
      null,
      ids.correlation,
    ]);
    for (const outcome of ["replayed"] as const) {
      expect(
        await repository(
          executorReturning([
            {
              failureReason: null,
              outcome,
              runId: ids.run,
              runStatus: "writing",
            },
          ]),
        ).requestAutonomousSourcingPersonaWriting(requestCommand),
      ).toEqual({ outcome, runId: ids.run });
    }
    expect(
      await repository(
        executorReturning([
          {
            failureReason: "output_invalid",
            outcome: "ended",
            runId: ids.run,
            runStatus: "failed",
          },
        ]),
      ).requestAutonomousSourcingPersonaWriting(requestCommand),
    ).toEqual({
      failureReason: "output_invalid",
      outcome: "ended",
      runId: ids.run,
      runStatus: "failed",
    });
    expect(
      await repository(
        executorReturning([
          {
            failureReason: null,
            outcome: "ended",
            runId: ids.run,
            runStatus: "completed",
          },
        ]),
      ).requestAutonomousSourcingPersonaWriting(requestCommand),
    ).toMatchObject({ failureReason: null, runStatus: "completed" });
    expect(
      await repository(
        executorReturning([
          {
            failureReason: null,
            outcome: "run_open",
            runId: ids.run,
            runStatus: null,
          },
        ]),
      ).requestAutonomousSourcingPersonaWriting(requestCommand),
    ).toEqual({ outcome: "run_open", runId: ids.run });
    for (const outcome of [
      "cycle_ended",
      "idempotency_conflict",
      "invalid_request",
      "role_not_found",
      "role_inactive",
      "not_role_personas",
    ] as const) {
      expect(
        await repository(
          executorReturning([
            { failureReason: null, outcome, runId: null, runStatus: null },
          ]),
        ).requestAutonomousSourcingPersonaWriting(requestCommand),
      ).toEqual({ outcome });
    }
  });

  it("refuses a result that breaks the outcome's own shape", async () => {
    for (const row of [
      {
        failureReason: null,
        outcome: "queued",
        runId: null,
        runStatus: "writing",
      },
      {
        failureReason: "output_invalid",
        outcome: "queued",
        runId: ids.run,
        runStatus: "writing",
      },
      {
        failureReason: null,
        outcome: "queued",
        runId: ids.run,
        runStatus: "failed",
      },
      {
        failureReason: null,
        outcome: "ended",
        runId: ids.run,
        runStatus: "failed",
      },
      {
        failureReason: "output_invalid",
        outcome: "ended",
        runId: ids.run,
        runStatus: "completed",
      },
      {
        failureReason: null,
        outcome: "ended",
        runId: ids.run,
        runStatus: "writing",
      },
      {
        failureReason: null,
        outcome: "cycle_ended",
        runId: ids.run,
        runStatus: null,
      },
      {
        failureReason: "x",
        outcome: "invalid_request",
        runId: null,
        runStatus: null,
      },
      { failureReason: null, outcome: "mystery", runId: null, runStatus: null },
      { failureReason: null, outcome: "queued", runStatus: "writing" },
      {
        extra: 1,
        failureReason: null,
        outcome: "invalid_request",
        runId: null,
        runStatus: null,
      },
    ]) {
      await expect(
        repository(
          executorReturning([row]),
        ).requestAutonomousSourcingPersonaWriting(requestCommand),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    await expect(
      repository(executorReturning([])).requestAutonomousSourcingPersonaWriting(
        requestCommand,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a bad id, a Member request without a Member and a Member on another trigger before any query", async () => {
    for (const command of [
      { ...requestCommand, roleId: "role" },
      { ...requestCommand, requestKey: "key" },
      { ...requestCommand, cycleId: "cycle" },
      { ...requestCommand, briefId: "brief" },
      { ...requestCommand, correlationId: "x" },
      { ...requestCommand, trigger: "member_request" as const },
      { ...requestCommand, requestedByMemberId: id(1) },
      { ...requestCommand, trigger: "weekly" as never },
    ]) {
      const execute = executorReturning([]);
      await expect(
        repository(execute).requestAutonomousSourcingPersonaWriting(command),
      ).rejects.toBeInstanceOf(RepositoryError);
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("the claim door", () => {
  it("reads a claim with the lease and the Role, a busy lease and the closed refusals", async () => {
    const execute = executorReturning([
      {
        attemptCount: 1,
        claimToken: ids.token,
        leaseExpiresAt: new Date("2026-11-29T12:11:00Z"),
        outcome: "claimed",
        roleId: ids.role,
      },
    ]);
    expect(
      await repository(execute).claimAutonomousSourcingPersonaWriting(
        ids.run.toUpperCase(),
      ),
    ).toEqual({
      attemptCount: 1,
      claimToken: ids.token,
      leaseExpiresAt: "2026-11-29T12:11:00.000Z",
      outcome: "claimed",
      roleId: ids.role,
    });
    expect(valuesOf(execute)).toEqual([ids.run]);
    expect(
      await repository(
        executorReturning([
          {
            attemptCount: 0,
            claimToken: null,
            leaseExpiresAt: new Date("2026-11-29T12:11:00Z"),
            outcome: "busy",
            roleId: ids.role,
          },
        ]),
      ).claimAutonomousSourcingPersonaWriting(ids.run),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-29T12:11:00.000Z" });
    for (const outcome of ["stale", "not_found"] as const) {
      expect(
        await repository(
          executorReturning([
            {
              attemptCount: null,
              claimToken: null,
              leaseExpiresAt: null,
              outcome,
              roleId: null,
            },
          ]),
        ).claimAutonomousSourcingPersonaWriting(ids.run),
      ).toEqual({ outcome });
    }
  });

  it("refuses a claim without a Role or with a third attempt, a refusal with fields and a bad id", async () => {
    const claimed = {
      attemptCount: 0,
      claimToken: ids.token,
      leaseExpiresAt: new Date("2026-11-29T12:11:00Z"),
      outcome: "claimed",
      roleId: ids.role,
    };
    for (const row of [
      { ...claimed, roleId: null },
      { ...claimed, attemptCount: 3 },
      { ...claimed, claimToken: null },
      { ...claimed, leaseExpiresAt: "tomorrow" },
      { ...claimed, outcome: "stale" },
      { ...claimed, outcome: "busy" },
      { ...claimed, outcome: "other" },
    ]) {
      await expect(
        repository(
          executorReturning([row]),
        ).claimAutonomousSourcingPersonaWriting(ids.run),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    const execute = executorReturning([]);
    await expect(
      repository(execute).claimAutonomousSourcingPersonaWriting("run"),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the begin door", () => {
  it("reads an admitted attempt with its prompt and the stored inputs", async () => {
    const execute = executorReturning(beginRow());
    const result = await repository(
      execute,
    ).beginAutonomousSourcingPersonaWritingAttempt({
      claimToken: ids.token.toUpperCase(),
      runId: ids.run,
    });
    expect(valuesOf(execute)).toEqual([ids.run, ids.token]);
    expect(result).toMatchObject({
      aiRunId: ids.ai,
      attemptNumber: 1,
      outcome: "admitted",
      prompt: {
        jsonSchema: { type: "object" },
        model: "gpt-6-sol",
        promptTemplate: "Write personas.",
        reasoningEffort: "medium",
      },
      promptVersionId: id(23),
      repair: null,
    });
    if (result.outcome !== "admitted") throw new Error("expected admitted");
    expect(result.inputs.runId).toBe(ids.run);
    expect(result.inputs.cycleId).toBe(ids.cycle);
    expect(result.inputs.personas).toHaveLength(1);
    expect(result.inputs.targetCompanies[0]?.name).toBe("Aurora Pay");
  });

  it("reads the repair turn: the first answer and what was refused", async () => {
    const result = await repository(
      executorReturning(
        beginRow({
          attemptNumber: 2,
          repairJson: {
            previousAnswer: { keep: [], personas: [] },
            refusals,
          },
        }),
      ),
    ).beginAutonomousSourcingPersonaWritingAttempt({
      claimToken: ids.token,
      runId: ids.run,
    });
    expect(result).toMatchObject({
      attemptNumber: 2,
      repair: { previousAnswer: { keep: [], personas: [] }, refusals },
    });
    const none = await repository(
      executorReturning(
        beginRow({
          attemptNumber: 2,
          repairJson: { previousAnswer: null, refusals },
        }),
      ),
    ).beginAutonomousSourcingPersonaWritingAttempt({
      claimToken: ids.token,
      runId: ids.run,
    });
    expect(none).toMatchObject({ repair: { previousAnswer: null } });
  });

  it("reads every refusal as its outcome alone", async () => {
    for (const outcome of [
      "not_enabled",
      "role_inactive",
      "cycle_ended",
      "prompt_unavailable",
      "cycle_cap_reached",
      "monthly_cap_reached",
      "attempts_exhausted",
      "stale",
      "invalid_request",
      "not_found",
    ] as const) {
      expect(
        await repository(
          executorReturning(emptyBeginRow(outcome)),
        ).beginAutonomousSourcingPersonaWritingAttempt({
          claimToken: ids.token,
          runId: ids.run,
        }),
      ).toEqual({ outcome });
    }
  });

  it("refuses a result that breaks the shape of its outcome or of its inputs", async () => {
    const attempt = { claimToken: ids.token, runId: ids.run };
    const bad: unknown[][] = [
      [{ ...emptyBeginRow("stale")[0], model: "gpt-6-sol" }],
      [{ ...emptyBeginRow("stale")[0], extra: null }],
      beginRow({ attemptNumber: 3 }),
      beginRow({ attemptNumber: 0 }),
      beginRow({
        attemptNumber: 1,
        repairJson: { previousAnswer: null, refusals },
      }),
      beginRow({ outputSchemaJson: null }),
      beginRow({ outputSchemaJson: [] }),
      beginRow({ reasoningEffort: "extreme" }),
      beginRow({ model: "" }),
      beginRow({ inputsJson: inputsJson({ runId: id(99) }) }),
      beginRow({ inputsJson: inputsJson({ extra: 1 }) }),
      beginRow({
        inputsJson: inputsJson({ brief: { ...brief, schemaVersion: 2 } }),
      }),
      beginRow({
        inputsJson: inputsJson({
          brief: { ...brief, role: { ...brief.role, id: id(98) } },
        }),
      }),
      beginRow({
        attemptNumber: 2,
        repairJson: { previousAnswer: null, refusals: [] },
      }),
      beginRow({
        attemptNumber: 2,
        repairJson: {
          previousAnswer: null,
          refusals: [{ path: "a b", reason: "x" }],
        },
      }),
      beginRow({
        attemptNumber: 2,
        repairJson: { previousAnswer: [], refusals },
      }),
      beginRow({ attemptNumber: 2, repairJson: { previousAnswer: null } }),
      beginRow({
        attemptNumber: 2,
        repairJson: {
          previousAnswer: null,
          refusals: [{ path: "a", reason: "Bad" }],
        },
      }),
      beginRow({
        attemptNumber: 2,
        repairJson: {
          previousAnswer: null,
          refusals: [{ path: "a", reason: "x", text: "b" }],
        },
      }),
      beginRow({ outcome: "unknown" }),
    ];
    for (const rows of bad) {
      await expect(
        repository(
          executorReturning(rows),
        ).beginAutonomousSourcingPersonaWritingAttempt(attempt),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    for (const attemptArguments of [
      { claimToken: "token", runId: ids.run },
      { claimToken: ids.token, runId: "run" },
    ]) {
      const execute = executorReturning([]);
      await expect(
        repository(execute).beginAutonomousSourcingPersonaWritingAttempt(
          attemptArguments,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("the record door", () => {
  it("sends a refused answer with its refusals and a calculated cost", async () => {
    const execute = executorReturning([{ errorCode: null, outcome: "retry" }]);
    expect(
      await repository(execute).recordAutonomousSourcingPersonaWritingAttempt(
        recordCommand,
      ),
    ).toEqual({ outcome: "retry" });
    expect(valuesOf(execute)).toEqual([
      ids.run,
      ids.ai,
      "refused",
      null,
      JSON.stringify({ keep: [], personas: [] }),
      JSON.stringify(refusals),
      1000,
      500,
      12_345,
      "calculated",
    ]);
  });

  it("sends a provider failure and an unavailable agent with their codes and no answer", async () => {
    const execute = executorReturning([
      { errorCode: "provider_timeout", outcome: "failed" },
    ]);
    expect(
      await repository(execute).recordAutonomousSourcingPersonaWritingAttempt({
        ...recordCommand,
        answer: null,
        cost: { status: "unknown" },
        errorCode: "provider_timeout",
        outcome: "provider_failed",
        refusals: [],
      }),
    ).toEqual({ errorCode: "provider_timeout", outcome: "failed" });
    expect(valuesOf(execute)).toEqual([
      ids.run,
      ids.ai,
      "provider_failed",
      "provider_timeout",
      null,
      null,
      1000,
      500,
      null,
      "unknown",
    ]);
    await repository(execute).recordAutonomousSourcingPersonaWritingAttempt({
      ...recordCommand,
      answer: null,
      cost: { status: "unpriced" },
      errorCode: "provider_credits_exhausted",
      outcome: "agent_unavailable",
      refusals: [],
    });
    expect(valuesOf(execute, 1).slice(2, 4)).toEqual([
      "agent_unavailable",
      "provider_credits_exhausted",
    ]);
  });

  it("reads each outcome and refuses a failure without a known reason", async () => {
    for (const outcome of [
      "replayed",
      "stale",
      "invalid_request",
      "not_found",
    ] as const) {
      expect(
        await repository(
          executorReturning([{ errorCode: null, outcome }]),
        ).recordAutonomousSourcingPersonaWritingAttempt(recordCommand),
      ).toEqual({ outcome });
    }
    for (const row of [
      { errorCode: "output_invalid", outcome: "retry" },
      { errorCode: null, outcome: "failed" },
      { errorCode: "nonsense", outcome: "failed" },
      { errorCode: null, outcome: "other" },
    ]) {
      await expect(
        repository(
          executorReturning([row]),
        ).recordAutonomousSourcingPersonaWritingAttempt(recordCommand),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  it("refuses an inconsistent command before any query", async () => {
    const bad: RecordAutonomousSourcingPersonaWritingAttemptCommand[] = [
      { ...recordCommand, refusals: [] },
      { ...recordCommand, errorCode: "provider_timeout" },
      { ...recordCommand, refusals: [{ path: "a b", reason: "x" }] as never },
      { ...recordCommand, refusals: [{ path: "a", reason: "Bad" }] as never },
      {
        ...recordCommand,
        refusals: Array.from({ length: 51 }, () => refusals[0]!) as never,
      },
      { ...recordCommand, answer: [] },
      { ...recordCommand, answer: "text" },
      { ...recordCommand, answer: { text: "x".repeat(1_000_001) } },
      {
        ...recordCommand,
        outcome: "provider_failed",
        errorCode: null,
        refusals: [],
        answer: null,
      },
      {
        ...recordCommand,
        outcome: "provider_failed",
        errorCode: "configuration_unavailable",
        refusals: [],
        answer: null,
      },
      {
        ...recordCommand,
        outcome: "agent_unavailable",
        errorCode: "provider_timeout",
        refusals: [],
        answer: null,
      },
      {
        ...recordCommand,
        outcome: "provider_failed",
        errorCode: "provider_timeout",
        refusals: [],
        answer: { keep: [] },
      },
      { ...recordCommand, outcome: "mystery" as never },
      { ...recordCommand, inputTokenCount: -1 },
      { ...recordCommand, outputTokenCount: 1.5 },
      { ...recordCommand, cost: { costMicroUsd: -1, status: "calculated" } },
      {
        ...recordCommand,
        cost: { costMicroUsd: 2_000_000_000_000, status: "calculated" },
      },
      { ...recordCommand, cost: { status: "free" as never } },
      { ...recordCommand, runId: "run" },
      { ...recordCommand, aiRunId: "ai" },
    ];
    for (const command of bad) {
      const execute = executorReturning([]);
      await expect(
        repository(execute).recordAutonomousSourcingPersonaWritingAttempt(
          command,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("the complete door", () => {
  it("sends the answer, the writes, the retirements and the uncovered companies", async () => {
    const execute = executorReturning([
      {
        outcome: "completed",
        personasKept: 1,
        personasRetired: 1,
        personasWritten: 2,
      },
    ]);
    expect(
      await repository(execute).completeAutonomousSourcingPersonaWriting(
        completeCommand,
      ),
    ).toEqual({
      outcome: "completed",
      personasKept: 1,
      personasRetired: 1,
      personasWritten: 2,
    });
    const values = valuesOf(execute);
    expect(values[0]).toBe(ids.run);
    expect(values[1]).toBe(ids.token);
    expect(values[2]).toBe(ids.ai);
    expect(JSON.parse(values[3] as string)).toEqual(completeCommand.answer);
    expect(JSON.parse(values[4] as string)).toEqual([
      { label: "Payments engineers", personaId: null, rationale: "Why.", spec },
      { label: "Ledger engineers", personaId: id(40), rationale: "Why.", spec },
    ]);
    expect(values.slice(5)).toEqual([
      [id(42)],
      [id(33)],
      1000,
      500,
      null,
      "unknown",
    ]);
  });

  it("reads every outcome and refuses counts on a refusal", async () => {
    for (const outcome of [
      "stale",
      "completion_refused",
      "invalid_request",
      "not_found",
    ] as const) {
      expect(
        await repository(
          executorReturning([
            {
              outcome,
              personasKept: null,
              personasRetired: null,
              personasWritten: null,
            },
          ]),
        ).completeAutonomousSourcingPersonaWriting(completeCommand),
      ).toEqual({ outcome });
    }
    expect(
      await repository(
        executorReturning([
          {
            outcome: "replayed",
            personasKept: 3,
            personasRetired: 0,
            personasWritten: 0,
          },
        ]),
      ).completeAutonomousSourcingPersonaWriting(completeCommand),
    ).toEqual({
      outcome: "replayed",
      personasKept: 3,
      personasRetired: 0,
      personasWritten: 0,
    });
    for (const row of [
      {
        outcome: "completed",
        personasKept: null,
        personasRetired: 0,
        personasWritten: 0,
      },
      {
        outcome: "completed",
        personasKept: -1,
        personasRetired: 0,
        personasWritten: 0,
      },
      {
        outcome: "completed",
        personasKept: 40000,
        personasRetired: 0,
        personasWritten: 0,
      },
      {
        outcome: "stale",
        personasKept: 1,
        personasRetired: null,
        personasWritten: null,
      },
      {
        outcome: "mystery",
        personasKept: null,
        personasRetired: null,
        personasWritten: null,
      },
    ]) {
      await expect(
        repository(
          executorReturning([row]),
        ).completeAutonomousSourcingPersonaWriting(completeCommand),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  it("refuses an inconsistent command before any query", async () => {
    const bad: CompleteAutonomousSourcingPersonaWritingCommand[] = [
      { ...completeCommand, runId: "run" },
      { ...completeCommand, claimToken: "token" },
      { ...completeCommand, aiRunId: "ai" },
      { ...completeCommand, retiredPersonaIds: ["persona"] },
      { ...completeCommand, uncoveredTargetCompanyIds: ["company"] },
      {
        ...completeCommand,
        writes: [{ ...completeCommand.writes[0]!, personaId: "persona" }],
      },
      {
        ...completeCommand,
        writes: Array.from({ length: 31 }, () => completeCommand.writes[0]!),
      },
      { ...completeCommand, answer: null as never },
      { ...completeCommand, cost: { costMicroUsd: -1, status: "calculated" } },
      { ...completeCommand, inputTokenCount: -1 },
    ];
    for (const command of bad) {
      const execute = executorReturning([]);
      await expect(
        repository(execute).completeAutonomousSourcingPersonaWriting(command),
      ).rejects.toBeInstanceOf(RepositoryError);
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("the fail and dead letter doors", () => {
  it("sends a closed reason and reads every outcome", async () => {
    for (const failureReason of [
      "not_enabled",
      "role_inactive",
      "cycle_ended",
      "prompt_unavailable",
      "cycle_cap_reached",
      "monthly_cap_reached",
      "attempt_interrupted",
    ] as const) {
      const execute = executorReturning([{ outcome: "failed" }]);
      expect(
        await repository(execute).failAutonomousSourcingPersonaWriting({
          claimToken: ids.token,
          failureReason,
          runId: ids.run,
        }),
      ).toEqual({ outcome: "failed" });
      expect(valuesOf(execute)).toEqual([ids.run, ids.token, failureReason]);
    }
    for (const outcome of [
      "replayed",
      "stale",
      "not_found",
      "invalid_request",
    ] as const) {
      expect(
        await repository(
          executorReturning([{ outcome }]),
        ).failAutonomousSourcingPersonaWriting({
          claimToken: ids.token,
          failureReason: "not_enabled",
          runId: ids.run,
        }),
      ).toEqual({ outcome });
    }
    for (const command of [
      {
        claimToken: ids.token,
        failureReason: "output_invalid" as never,
        runId: ids.run,
      },
      {
        claimToken: ids.token,
        failureReason: "completion_refused" as never,
        runId: ids.run,
      },
      {
        claimToken: "token",
        failureReason: "not_enabled" as const,
        runId: ids.run,
      },
      {
        claimToken: ids.token,
        failureReason: "not_enabled" as const,
        runId: "run",
      },
    ]) {
      const execute = executorReturning([]);
      await expect(
        repository(execute).failAutonomousSourcingPersonaWriting(command),
      ).rejects.toBeInstanceOf(RepositoryError);
      expect(execute).not.toHaveBeenCalled();
    }
    await expect(
      repository(
        executorReturning([{ outcome: "mystery" }]),
      ).failAutonomousSourcingPersonaWriting({
        claimToken: ids.token,
        failureReason: "not_enabled",
        runId: ids.run,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("reads the dead letter, a busy lease and a refusal", async () => {
    for (const outcome of ["dead_lettered", "replayed", "not_found"] as const) {
      expect(
        await repository(
          executorReturning([{ outcome, retryAt: null }]),
        ).deadLetterAutonomousSourcingPersonaWriting(ids.run),
      ).toEqual({ outcome });
    }
    expect(
      await repository(
        executorReturning([
          { outcome: "busy", retryAt: new Date("2026-11-29T12:11:00Z") },
        ]),
      ).deadLetterAutonomousSourcingPersonaWriting(ids.run),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-29T12:11:00.000Z" });
    for (const row of [
      { outcome: "busy", retryAt: null },
      { outcome: "dead_lettered", retryAt: new Date() },
      { outcome: "mystery", retryAt: null },
    ]) {
      await expect(
        repository(
          executorReturning([row]),
        ).deadLetterAutonomousSourcingPersonaWriting(ids.run),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    const execute = executorReturning([]);
    await expect(
      repository(execute).deadLetterAutonomousSourcingPersonaWriting("run"),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the lesson personas door", () => {
  const entry = (ref: string, personaId = id(40)) => ({ personaId, ref });

  it("reads the persona each lesson is about and sends a normalized run id", async () => {
    const execute = executorReturning([
      {
        lessonsJson: [entry("l1"), entry("l3", id(41))],
        outcome: "loaded",
      },
    ]);
    await expect(
      repository(execute).loadAutonomousSourcingPersonaRunLessonPersonas(
        ids.run.toUpperCase(),
      ),
    ).resolves.toEqual({
      lessons: [
        { personaId: id(40), ref: "l1" },
        { personaId: id(41), ref: "l3" },
      ],
      outcome: "loaded",
    });
    const call = execute.mock.calls[0] as unknown as [TemplateStringsArray];
    expect(call[0].join("?")).toContain(
      "from private.load_autonomous_sourcing_persona_run_lesson_personas(",
    );
    expect(valuesOf(execute)).toEqual([ids.run]);
  });

  it("reads no lessons, and the two refusals as their outcome alone", async () => {
    await expect(
      repository(
        executorReturning([{ lessonsJson: [], outcome: "loaded" }]),
      ).loadAutonomousSourcingPersonaRunLessonPersonas(ids.run),
    ).resolves.toEqual({ lessons: [], outcome: "loaded" });
    for (const outcome of ["not_found", "invalid_request"] as const) {
      await expect(
        repository(
          executorReturning([{ lessonsJson: null, outcome }]),
        ).loadAutonomousSourcingPersonaRunLessonPersonas(ids.run),
      ).resolves.toEqual({ outcome });
    }
  });

  it("refuses an answer that is not exactly what the door gives", async () => {
    const loaded = (lessons: unknown) => ({
      lessonsJson: lessons,
      outcome: "loaded",
    });
    for (const row of [
      { lessonsJson: [], outcome: "elsewhere" },
      { lessonsJson: [entry("l1")], outcome: "not_found" },
      { lessonsJson: [], outcome: "invalid_request" },
      { lessonsJson: null, outcome: "loaded" },
      loaded("none"),
      loaded([entry("l0")]),
      loaded([entry("l100")]),
      loaded([entry("lesson1")]),
      loaded([entry("L1")]),
      loaded([entry("l1"), entry("l1", id(41))]),
      loaded([entry("l1", "not-a-uuid")]),
      loaded([{ personaId: id(40), ref: "l1", text: "A lesson" }]),
      loaded([{ ref: "l1" }]),
      loaded(Array.from({ length: 51 }, (_, index) => entry(`l${index + 1}`))),
      { ...loaded([]), extra: 1 },
    ]) {
      await expect(
        repository(
          executorReturning([row]),
        ).loadAutonomousSourcingPersonaRunLessonPersonas(ids.run),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    await expect(
      repository(
        executorReturning([]),
      ).loadAutonomousSourcingPersonaRunLessonPersonas(ids.run),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a run id that is not a UUID before any query", async () => {
    const execute = executorReturning([]);
    await expect(
      repository(execute).loadAutonomousSourcingPersonaRunLessonPersonas(
        "nope",
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("is served to the worker runtime only", async () => {
    prisma.query.mockReset();
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.loadAutonomousSourcingPersonaRunLessonPersonas(ids.run),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    await web.close();
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockResolvedValue([
      { lessonsJson: null, outcome: "not_found" },
    ]);
    await expect(
      worker.loadAutonomousSourcingPersonaRunLessonPersonas(ids.run),
    ).resolves.toEqual({ outcome: "not_found" });
    await worker.close();
    await expect(
      worker.loadAutonomousSourcingPersonaRunLessonPersonas(ids.run),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });
});

describe("the persona writing doors in the database client", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("serves the seven doors to the worker runtime only", async () => {
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    const calls = [
      () => web.requestAutonomousSourcingPersonaWriting(requestCommand),
      () => web.claimAutonomousSourcingPersonaWriting(ids.run),
      () =>
        web.beginAutonomousSourcingPersonaWritingAttempt({
          claimToken: ids.token,
          runId: ids.run,
        }),
      () => web.recordAutonomousSourcingPersonaWritingAttempt(recordCommand),
      () => web.completeAutonomousSourcingPersonaWriting(completeCommand),
      () =>
        web.failAutonomousSourcingPersonaWriting({
          claimToken: ids.token,
          failureReason: "not_enabled",
          runId: ids.run,
        }),
      () => web.deadLetterAutonomousSourcingPersonaWriting(ids.run),
    ];
    for (const call of calls) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
    await web.close();

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockResolvedValue([
      {
        failureReason: null,
        outcome: "queued",
        runId: ids.run,
        runStatus: "writing",
      },
    ]);
    await expect(
      worker.requestAutonomousSourcingPersonaWriting(requestCommand),
    ).resolves.toEqual({ outcome: "queued", runId: ids.run });
    prisma.query.mockResolvedValue([{ outcome: "failed" }]);
    await expect(
      worker.failAutonomousSourcingPersonaWriting({
        claimToken: ids.token,
        failureReason: "not_enabled",
        runId: ids.run,
      }),
    ).resolves.toEqual({ outcome: "failed" });
    prisma.query.mockResolvedValue([
      { outcome: "dead_lettered", retryAt: null },
    ]);
    await expect(
      worker.deadLetterAutonomousSourcingPersonaWriting(ids.run),
    ).resolves.toEqual({ outcome: "dead_lettered" });
    await worker.close();
    await expect(
      worker.claimAutonomousSourcingPersonaWriting(ids.run),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });
});
