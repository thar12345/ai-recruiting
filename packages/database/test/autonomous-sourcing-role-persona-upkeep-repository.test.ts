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
  autonomousSourcingPersonaRunFeedbackOutcomes,
  autonomousSourcingRolePersonaStatsOutcomes,
  autonomousSourcingRolePersonaUpkeepOutcomes,
} from "@provena/domain";

import {
  createAutonomousSourcingRolePersonaStatsRepository,
  createAutonomousSourcingRolePersonaUpkeepRepository,
} from "../src/autonomous-sourcing/role-persona-upkeep-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ids = {
  actor: id(1),
  auth: id(2),
  correlation: id(12),
  cycle: id(14),
  persona: id(30),
  role: id(10),
  run: id(20),
  upkeep: id(21),
  version: id(31),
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
const upkeep = (execute: Executor) =>
  createAutonomousSourcingRolePersonaUpkeepRepository(execute, createError);
const stats = (execute: Executor) =>
  createAutonomousSourcingRolePersonaStatsRepository(execute, createError);

function applyRow(overrides: Record<string, unknown> = {}) {
  return [
    {
      decision: "write",
      exhaustedCount: 1,
      flaggedCount: 0,
      outcome: "applied",
      personaRunId: ids.run,
      reasons: ["feedback", "uncovered_companies"],
      retiredCount: 2,
      runOutcome: "queued",
      upkeepId: ids.upkeep,
      ...overrides,
    },
  ];
}

function refusalRow(outcome: string) {
  return applyRow({
    decision: null,
    exhaustedCount: null,
    flaggedCount: null,
    outcome,
    personaRunId: null,
    reasons: null,
    retiredCount: null,
    runOutcome: null,
    upkeepId: null,
  });
}

describe("the persona upkeep door", () => {
  it("sends the cycle and the correlation id normalized and reads a queued run", async () => {
    const execute = executorReturning(applyRow());
    const result = await upkeep(
      execute,
    ).applyAutonomousSourcingRolePersonaUpkeep({
      correlationId: ids.correlation.toUpperCase(),
      cycleId: ids.cycle.toUpperCase(),
    });
    expect(valuesOf(execute)).toEqual([ids.cycle, ids.correlation]);
    expect(result).toEqual({
      counts: { exhausted: 1, flagged: 0, retired: 2 },
      decision: "write",
      outcome: "applied",
      personaRunId: ids.run,
      reasons: ["feedback", "uncovered_companies"],
      runOutcome: "queued",
      upkeepId: ids.upkeep,
    });
  });

  it("reads a reuse with no run", async () => {
    const result = await upkeep(
      executorReturning(
        applyRow({
          decision: "reuse",
          exhaustedCount: 0,
          personaRunId: null,
          reasons: [],
          retiredCount: 0,
          runOutcome: null,
        }),
      ),
    ).applyAutonomousSourcingRolePersonaUpkeep({
      correlationId: ids.correlation,
      cycleId: ids.cycle,
    });
    expect(result).toMatchObject({
      decision: "reuse",
      personaRunId: null,
      reasons: [],
      runOutcome: null,
    });
  });

  it("reads a request that found another run writing as unlinked", async () => {
    const result = await upkeep(
      executorReturning(
        applyRow({ personaRunId: null, runOutcome: "run_open" }),
      ),
    ).applyAutonomousSourcingRolePersonaUpkeep({
      correlationId: ids.correlation,
      cycleId: ids.cycle,
    });
    expect(result).toMatchObject({
      personaRunId: null,
      runOutcome: "run_open",
    });
  });

  it("reads a replay", async () => {
    const result = await upkeep(
      executorReturning(
        applyRow({ outcome: "replayed", runOutcome: "replayed" }),
      ),
    ).applyAutonomousSourcingRolePersonaUpkeep({
      correlationId: ids.correlation,
      cycleId: ids.cycle,
    });
    expect(result.outcome).toBe("replayed");
  });

  it.each(
    autonomousSourcingRolePersonaUpkeepOutcomes.filter(
      (outcome) => outcome !== "applied" && outcome !== "replayed",
    ),
  )("reads the refusal %s with nothing else", async (outcome) => {
    await expect(
      upkeep(
        executorReturning(refusalRow(outcome)),
      ).applyAutonomousSourcingRolePersonaUpkeep({
        correlationId: ids.correlation,
        cycleId: ids.cycle,
      }),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    [
      "a refusal that names a run",
      { ...refusalRow("cycle_ended")[0], personaRunId: ids.run },
    ],
    ["an unknown outcome", { ...applyRow()[0], outcome: "unsure" }],
    ["an unknown decision", { ...applyRow()[0], decision: "maybe" }],
    ["an unknown reason", { ...applyRow()[0], reasons: ["boredom"] }],
    [
      "a repeated reason",
      { ...applyRow()[0], reasons: ["feedback", "feedback"] },
    ],
    ["an unknown run outcome", { ...applyRow()[0], runOutcome: "sent" }],
    ["a write with no reason", { ...applyRow()[0], reasons: [] }],
    [
      "a reuse with a reason",
      {
        ...applyRow()[0],
        decision: "reuse",
        personaRunId: null,
        runOutcome: null,
      },
    ],
    ["a queued run with no run id", { ...applyRow()[0], personaRunId: null }],
    [
      "a run id with no queued run",
      { ...applyRow()[0], runOutcome: "run_open" },
    ],
    ["a bad upkeep id", { ...applyRow()[0], upkeepId: "upkeep" }],
    ["a negative count", { ...applyRow()[0], retiredCount: -1 }],
    ["a fractional count", { ...applyRow()[0], flaggedCount: 1.5 }],
    ["an extra column", { ...applyRow()[0], extra: 1 }],
  ] as const)("refuses %s", async (_name, row) => {
    await expect(
      upkeep(executorReturning([row])).applyAutonomousSourcingRolePersonaUpkeep(
        {
          correlationId: ids.correlation,
          cycleId: ids.cycle,
        },
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses two rows and no row", async () => {
    for (const rows of [[...applyRow(), ...applyRow()], []]) {
      await expect(
        upkeep(
          executorReturning(rows),
        ).applyAutonomousSourcingRolePersonaUpkeep({
          correlationId: ids.correlation,
          cycleId: ids.cycle,
        }),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  it("refuses an id that is not a uuid before it asks", async () => {
    const execute = executorReturning(applyRow());
    await expect(
      upkeep(execute).applyAutonomousSourcingRolePersonaUpkeep({
        correlationId: ids.correlation,
        cycleId: "cycle",
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      upkeep(execute).applyAutonomousSourcingRolePersonaUpkeep({
        correlationId: "correlation",
        cycleId: ids.cycle,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("turns a failing query into the repository's error and says nothing else", async () => {
    await expect(
      upkeep(
        vi.fn(async () => {
          throw new Error("select ... a note about a person");
        }),
      ).applyAutonomousSourcingRolePersonaUpkeep({
        correlationId: ids.correlation,
        cycleId: ids.cycle,
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof RepositoryError && error.message === "refused",
    );
  });
});

const numbersJson = {
  approved: 2,
  codePassed: 9,
  found: 30,
  maybe: 1,
  no: 2,
  rejected: 7,
  sampleApproved: 1,
  sampleRejected: 3,
  strong: 6,
};

function feedbackPersona(overrides: Record<string, unknown> = {}) {
  return {
    action: "kept",
    clusters: [{ code: "wrong_level", ofRejects: 7, rejects: 4 }],
    held: false,
    numbers: numbersJson,
    personaId: ids.persona,
    rejectReasons: [
      { code: "wrong_level", count: 4 },
      { code: "wrong_company_type", count: 2 },
    ],
    versionId: ids.version,
    ...overrides,
  };
}

function feedbackJson(overrides: Record<string, unknown> = {}) {
  return {
    personas: [feedbackPersona()],
    reasons: ["feedback"],
    upkeepId: ids.upkeep,
    ...overrides,
  };
}

const feedbackRow = (overrides: Record<string, unknown> = {}) => [
  { feedbackJson: feedbackJson(), outcome: "loaded", ...overrides },
];

describe("the persona run feedback door", () => {
  it("sends the run normalized and reads the frozen feedback", async () => {
    const execute = executorReturning(feedbackRow());
    const result = await upkeep(
      execute,
    ).loadAutonomousSourcingPersonaRunFeedback(ids.run.toUpperCase());
    expect(valuesOf(execute)).toEqual([ids.run]);
    expect(result).toEqual({
      feedback: {
        personas: [
          {
            action: "kept",
            clusters: [{ code: "wrong_level", ofRejects: 7, rejects: 4 }],
            held: false,
            numbers: numbersJson,
            personaId: ids.persona,
            rejectReasons: [
              { code: "wrong_level", count: 4 },
              { code: "wrong_company_type", count: 2 },
            ],
            versionId: ids.version,
          },
        ],
        reasons: ["feedback"],
        upkeepId: ids.upkeep,
      },
      outcome: "loaded",
    });
  });

  it.each(
    autonomousSourcingPersonaRunFeedbackOutcomes.filter(
      (outcome) => outcome !== "loaded",
    ),
  )("reads %s with no feedback", async (outcome) => {
    await expect(
      upkeep(
        executorReturning([{ feedbackJson: null, outcome }]),
      ).loadAutonomousSourcingPersonaRunFeedback(ids.run),
    ).resolves.toEqual({ outcome });
  });

  it("reads a feedback with no persona and a held persona", async () => {
    const empty = await upkeep(
      executorReturning(
        feedbackRow({ feedbackJson: feedbackJson({ personas: [] }) }),
      ),
    ).loadAutonomousSourcingPersonaRunFeedback(ids.run);
    expect(empty).toMatchObject({ feedback: { personas: [] } });
    const held = await upkeep(
      executorReturning(
        feedbackRow({
          feedbackJson: feedbackJson({
            personas: [feedbackPersona({ action: "flagged", held: true })],
          }),
        }),
      ),
    ).loadAutonomousSourcingPersonaRunFeedback(ids.run);
    expect(held).toMatchObject({
      feedback: { personas: [{ action: "flagged", held: true }] },
    });
  });

  it.each([
    [
      "feedback on a refusal",
      [{ feedbackJson: feedbackJson(), outcome: "none" }],
    ],
    ["no feedback on a load", [{ feedbackJson: null, outcome: "loaded" }]],
    ["an unknown outcome", feedbackRow({ outcome: "later" })],
    [
      "an extra key",
      feedbackRow({ feedbackJson: { ...feedbackJson(), extra: 1 } }),
    ],
    [
      "an unknown reason",
      feedbackRow({ feedbackJson: feedbackJson({ reasons: ["boredom"] }) }),
    ],
    [
      "a repeated reason",
      feedbackRow({
        feedbackJson: feedbackJson({ reasons: ["first", "first"] }),
      }),
    ],
    [
      "a persona with an extra key",
      feedbackRow({
        feedbackJson: feedbackJson({
          personas: [{ ...feedbackPersona(), note: "x" }],
        }),
      }),
    ],
    [
      "an unknown action",
      feedbackRow({
        feedbackJson: feedbackJson({
          personas: [feedbackPersona({ action: "left" })],
        }),
      }),
    ],
    [
      "the same persona twice",
      feedbackRow({
        feedbackJson: feedbackJson({
          personas: [feedbackPersona(), feedbackPersona()],
        }),
      }),
    ],
    [
      "a number missing",
      feedbackRow({
        feedbackJson: feedbackJson({
          personas: [
            feedbackPersona({ numbers: { ...numbersJson, found: undefined } }),
          ],
        }),
      }),
    ],
    [
      "a negative number",
      feedbackRow({
        feedbackJson: feedbackJson({
          personas: [
            feedbackPersona({ numbers: { ...numbersJson, found: -1 } }),
          ],
        }),
      }),
    ],
    [
      "an extra number",
      feedbackRow({
        feedbackJson: feedbackJson({
          personas: [
            feedbackPersona({ numbers: { ...numbersJson, extra: 1 } }),
          ],
        }),
      }),
    ],
    [
      "an unknown reject reason",
      feedbackRow({
        feedbackJson: feedbackJson({
          personas: [
            feedbackPersona({ rejectReasons: [{ code: "rude", count: 1 }] }),
          ],
        }),
      }),
    ],
    [
      "a repeated reject reason",
      feedbackRow({
        feedbackJson: feedbackJson({
          personas: [
            feedbackPersona({
              rejectReasons: [
                { code: "location", count: 1 },
                { code: "location", count: 2 },
              ],
            }),
          ],
        }),
      }),
    ],
    [
      "a cluster code that no rewrite acts on",
      feedbackRow({
        feedbackJson: feedbackJson({
          personas: [
            feedbackPersona({
              clusters: [{ code: "other", ofRejects: 3, rejects: 3 }],
            }),
          ],
        }),
      }),
    ],
    [
      "a cluster with more rejects than the whole",
      feedbackRow({
        feedbackJson: feedbackJson({
          personas: [
            feedbackPersona({
              clusters: [{ code: "location", ofRejects: 2, rejects: 3 }],
            }),
          ],
        }),
      }),
    ],
    [
      "a held flag that is not a boolean",
      feedbackRow({
        feedbackJson: feedbackJson({
          personas: [feedbackPersona({ held: "no" })],
        }),
      }),
    ],
    [
      "a bad version id",
      feedbackRow({
        feedbackJson: feedbackJson({
          personas: [feedbackPersona({ versionId: "version" })],
        }),
      }),
    ],
    ["an extra column", [{ ...feedbackRow()[0], extra: 1 }]],
    ["no rows", []],
  ] as const)("refuses %s", async (_name, rows) => {
    await expect(
      upkeep(executorReturning(rows)).loadAutonomousSourcingPersonaRunFeedback(
        ids.run,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a run id that is not a uuid before it asks", async () => {
    const execute = executorReturning(feedbackRow());
    await expect(
      upkeep(execute).loadAutonomousSourcingPersonaRunFeedback("run"),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

function statsVersion(overrides: Record<string, unknown> = {}) {
  return {
    clusters: [{ code: "wrong_level", ofRejects: 7, rejects: 4 }],
    createdAt: "2026-11-29T20:22:30.439702+00:00",
    numbers: numbersJson,
    origin: "agent",
    rejectReasons: [{ code: "wrong_level", count: 4 }],
    versionId: ids.version,
    versionNumber: 1,
    ...overrides,
  };
}

function statsPersona(overrides: Record<string, unknown> = {}) {
  return {
    exhausted: false,
    flagged: false,
    held: false,
    lowApproval: false,
    personaId: ids.persona,
    retiredReason: null,
    status: "active",
    totals: numbersJson,
    versions: [statsVersion()],
    ...overrides,
  };
}

const statsRow = (personas: unknown = [statsPersona()]) => [
  { outcome: "loaded", statsJson: personas },
];

const actor = { actorAuthUserId: ids.auth, actorMemberId: ids.actor };

describe("the persona stats door", () => {
  it("sends the Member pair and the Role normalized and reads every persona", async () => {
    const execute = executorReturning(
      statsRow([
        statsPersona({ exhausted: true }),
        statsPersona({
          personaId: id(32),
          retiredReason: "low_approval",
          status: "retired",
          versions: [statsVersion({ origin: "human_edit", versionId: id(33) })],
        }),
      ]),
    );
    const result = await stats(execute).loadAutonomousSourcingRolePersonaStats(
      {
        actorAuthUserId: ids.auth.toUpperCase(),
        actorMemberId: ids.actor.toUpperCase(),
      },
      ids.role.toUpperCase(),
    );
    expect(valuesOf(execute)).toEqual([ids.actor, ids.auth, ids.role]);
    if (result.outcome !== "loaded") throw new Error("not loaded");
    expect(result.personas.map((persona) => persona.status)).toEqual([
      "active",
      "retired",
    ]);
    expect(result.personas[0]).toMatchObject({
      exhausted: true,
      totals: numbersJson,
      versions: [{ numbers: numbersJson, versionNumber: 1 }],
    });
    expect(result.personas[1]?.retiredReason).toBe("low_approval");
  });

  it("reads a Role with no persona", async () => {
    await expect(
      stats(
        executorReturning(statsRow([])),
      ).loadAutonomousSourcingRolePersonaStats(actor, ids.role),
    ).resolves.toEqual({ outcome: "loaded", personas: [] });
  });

  it("reads a held persona below the bar as flagged", async () => {
    const result = await stats(
      executorReturning(
        statsRow([
          statsPersona({ flagged: true, held: true, lowApproval: true }),
        ]),
      ),
    ).loadAutonomousSourcingRolePersonaStats(actor, ids.role);
    expect(result).toMatchObject({
      personas: [{ flagged: true, held: true, lowApproval: true }],
    });
  });

  it.each(
    autonomousSourcingRolePersonaStatsOutcomes.filter(
      (outcome) => outcome !== "loaded",
    ),
  )("reads %s with no stats", async (outcome) => {
    await expect(
      stats(
        executorReturning([{ outcome, statsJson: null }]),
      ).loadAutonomousSourcingRolePersonaStats(actor, ids.role),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    ["stats on a refusal", [{ outcome: "actor_forbidden", statsJson: [] }]],
    ["no stats on a load", [{ outcome: "loaded", statsJson: null }]],
    ["an unknown outcome", [{ outcome: "later", statsJson: null }]],
    ["stats that are not a list", statsRow({} as never)],
    [
      "a persona with an extra key",
      statsRow([{ ...statsPersona(), note: "x" }]),
    ],
    ["an unknown status", statsRow([statsPersona({ status: "gone" })])],
    [
      "a retired persona with no reason",
      statsRow([statsPersona({ status: "retired" })]),
    ],
    [
      "an active persona with a retired reason",
      statsRow([statsPersona({ retiredReason: "low_approval" })]),
    ],
    [
      "an unknown retired reason",
      statsRow([statsPersona({ retiredReason: "bored", status: "retired" })]),
    ],
    [
      "a held retired persona",
      statsRow([
        statsPersona({
          held: true,
          retiredReason: "member_retired",
          status: "retired",
        }),
      ]),
    ],
    [
      "a flag on a free persona",
      statsRow([statsPersona({ flagged: true, lowApproval: true })]),
    ],
    [
      "a held persona below the bar that is not flagged",
      statsRow([statsPersona({ held: true, lowApproval: true })]),
    ],
    ["the same persona twice", statsRow([statsPersona(), statsPersona()])],
    [
      "the same version twice",
      statsRow([statsPersona({ versions: [statsVersion(), statsVersion()] })]),
    ],
    [
      "an unknown origin",
      statsRow([
        statsPersona({ versions: [statsVersion({ origin: "oracle" })] }),
      ]),
    ],
    [
      "a version number of zero",
      statsRow([
        statsPersona({ versions: [statsVersion({ versionNumber: 0 })] }),
      ]),
    ],
    [
      "a time that is not a time",
      statsRow([
        statsPersona({ versions: [statsVersion({ createdAt: "yesterday" })] }),
      ]),
    ],
    [
      "a missing total",
      statsRow([statsPersona({ totals: { ...numbersJson, no: undefined } })]),
    ],
    [
      "a negative number",
      statsRow([
        statsPersona({
          versions: [statsVersion({ numbers: { ...numbersJson, strong: -1 } })],
        }),
      ]),
    ],
    [
      "a version with an extra key",
      statsRow([statsPersona({ versions: [{ ...statsVersion(), extra: 1 }] })]),
    ],
    ["an extra column", [{ ...statsRow()[0], extra: 1 }]],
    ["no rows", []],
  ] as const)("refuses %s", async (_name, rows) => {
    await expect(
      stats(executorReturning(rows)).loadAutonomousSourcingRolePersonaStats(
        actor,
        ids.role,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a pair or a Role that is not a uuid before it asks", async () => {
    const execute = executorReturning(statsRow());
    for (const [pair, role] of [
      [{ ...actor, actorMemberId: "member" }, ids.role],
      [{ ...actor, actorAuthUserId: "auth" }, ids.role],
      [actor, "role"],
    ] as const) {
      await expect(
        stats(execute).loadAutonomousSourcingRolePersonaStats(pair, role),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the persona upkeep doors in the database client", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("serves the upkeep and the feedback to the worker runtime only", async () => {
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.applyAutonomousSourcingRolePersonaUpkeep({
        correlationId: ids.correlation,
        cycleId: ids.cycle,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.loadAutonomousSourcingPersonaRunFeedback(ids.run),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    await web.close();

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockResolvedValue(refusalRow("cycle_ended"));
    await expect(
      worker.applyAutonomousSourcingRolePersonaUpkeep({
        correlationId: ids.correlation,
        cycleId: ids.cycle,
      }),
    ).resolves.toEqual({ outcome: "cycle_ended" });
    prisma.query.mockResolvedValue([{ feedbackJson: null, outcome: "none" }]);
    await expect(
      worker.loadAutonomousSourcingPersonaRunFeedback(ids.run),
    ).resolves.toEqual({ outcome: "none" });
    await expect(
      worker.loadAutonomousSourcingRolePersonaStats(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
    await expect(
      worker.loadAutonomousSourcingPersonaRunFeedback(ids.run),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });

  it("serves the stats to the web runtime only", async () => {
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.loadAutonomousSourcingRolePersonaStats(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    await worker.close();

    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    prisma.query.mockResolvedValue([
      { outcome: "role_not_found", statsJson: null },
    ]);
    await expect(
      web.loadAutonomousSourcingRolePersonaStats(actor, ids.role),
    ).resolves.toEqual({ outcome: "role_not_found" });
    await web.close();
  });
});
