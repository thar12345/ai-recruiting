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
  autonomousSourcingCyclePanelOutcomes,
  autonomousSourcingPersonaCycleFinalizeOutcomes,
  autonomousSourcingPersonaCycleMoveOutcomes,
  autonomousSourcingPersonaCycleOpenOutcomes,
  autonomousSourcingPersonaSearchDropCountKeys,
} from "@provena/domain";

import {
  createAutonomousSourcingCyclePanelRepository,
  createAutonomousSourcingPersonaCycleRepository,
} from "../src/autonomous-sourcing/persona-cycle-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ids = {
  actor: id(1),
  auth: id(2),
  brief: id(3),
  claim: id(4),
  correlation: id(5),
  cycle: id(6),
  key: id(7),
  member: id(8),
  role: id(10),
  run: id(11),
};
const actor = { actorAuthUserId: ids.auth, actorMemberId: ids.actor };
const leaseEnd = "2026-11-29T12:00:00.000Z";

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
const doors = (execute: Executor) =>
  createAutonomousSourcingPersonaCycleRepository(execute, createError);
const panelDoor = (execute: Executor) =>
  createAutonomousSourcingCyclePanelRepository(execute, createError);

const dropped = Object.fromEntries(
  autonomousSourcingPersonaSearchDropCountKeys.map((key, index) => [
    key,
    index,
  ]),
);
function countsJson(overrides: Record<string, unknown> = {}) {
  return {
    dropped,
    personaRun: { failureReason: null, status: "completed" },
    personasUsed: 2,
    profilesFound: 120,
    searchesNotSent: 2,
    searchesPlanned: 9,
    searchesSent: 7,
    searchesSkipped: 3,
    stored: 40,
    ...overrides,
  };
}

describe("opening a round", () => {
  const command = {
    briefId: ids.brief,
    correlationId: ids.correlation,
    requestKey: ids.key,
    requestedByMemberId: ids.member,
    roleId: ids.role,
    trigger: "manual",
  } as const;

  it("sends every id normalized and reads the opened round", async () => {
    const execute = executorReturning([
      { cycleId: ids.cycle, outcome: "opened" },
    ]);
    const result = await doors(execute).openAutonomousSourcingPersonaCycle({
      ...command,
      roleId: ids.role.toUpperCase(),
    });
    expect(result).toEqual({ cycleId: ids.cycle, outcome: "opened" });
    expect(valuesOf(execute)).toEqual([
      ids.role,
      ids.brief,
      "manual",
      ids.member,
      ids.key,
      ids.correlation,
    ]);
  });

  it("sends no member for an automatic start and reads a replay", async () => {
    const execute = executorReturning([
      { cycleId: ids.cycle, outcome: "replayed" },
    ]);
    expect(
      await doors(execute).openAutonomousSourcingPersonaCycle({
        ...command,
        requestedByMemberId: null,
        trigger: "auto_start",
      }),
    ).toEqual({ cycleId: ids.cycle, outcome: "replayed" });
    expect(valuesOf(execute)[3]).toBeNull();
  });

  it("reads every refusal with no round", async () => {
    for (const outcome of autonomousSourcingPersonaCycleOpenOutcomes) {
      if (outcome === "opened" || outcome === "replayed") continue;
      expect(
        await doors(
          executorReturning([{ cycleId: null, outcome }]),
        ).openAutonomousSourcingPersonaCycle(command),
      ).toEqual({ outcome });
    }
  });

  it("refuses an unknown outcome, a missing or extra id, a missing or extra key and a bad input", async () => {
    for (const rows of [
      [{ cycleId: ids.cycle, outcome: "reopened" }],
      [{ cycleId: null, outcome: "opened" }],
      [{ cycleId: ids.cycle, outcome: "cycle_active" }],
      [{ cycleId: ids.cycle, extra: 1, outcome: "opened" }],
      [{ outcome: "opened" }],
      [],
      [
        { cycleId: ids.cycle, outcome: "opened" },
        { cycleId: ids.cycle, outcome: "opened" },
      ],
    ]) {
      await expect(
        doors(executorReturning(rows)).openAutonomousSourcingPersonaCycle(
          command,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    const execute = executorReturning([]);
    for (const bad of [
      { ...command, roleId: "nope" },
      { ...command, briefId: "nope" },
      { ...command, requestKey: "nope" },
      { ...command, correlationId: "nope" },
      { ...command, requestedByMemberId: "nope" },
      { ...command, trigger: "nightly" as never },
    ]) {
      await expect(
        doors(execute).openAutonomousSourcingPersonaCycle(bad),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

function claimRow(overrides: Record<string, unknown> = {}) {
  return [
    {
      claimToken: ids.claim,
      companyId: id(9),
      cycleId: ids.cycle,
      leaseExpiresAt: new Date(leaseEnd),
      outcome: "claimed",
      pendingLookupsJson: [
        { queryText: "Aurora Pay", targetCompanyId: id(40) },
      ],
      roleId: ids.role,
      ...overrides,
    },
  ];
}

describe("claiming a round", () => {
  it("sends the cycle and the refresh flag, which is on unless the caller says otherwise", async () => {
    const execute = executorReturning(claimRow());
    expect(
      await doors(execute).claimAutonomousSourcingPersonaCycle(
        ids.cycle.toUpperCase(),
      ),
    ).toEqual({
      claimToken: ids.claim,
      companyId: id(9),
      cycleId: ids.cycle,
      leaseExpiresAt: leaseEnd,
      outcome: "claimed",
      pendingLookups: [{ queryText: "Aurora Pay", targetCompanyId: id(40) }],
      roleId: ids.role,
    });
    expect(valuesOf(execute)).toEqual([ids.cycle, true]);
    const holdOnly = executorReturning(claimRow({ pendingLookupsJson: [] }));
    await doors(holdOnly).claimAutonomousSourcingPersonaCycle(ids.cycle, {
      refreshTargets: false,
    });
    expect(valuesOf(holdOnly)).toEqual([ids.cycle, false]);
  });

  it("reads busy with the lease end, stale and not found", async () => {
    const empty = {
      claimToken: null,
      companyId: null,
      pendingLookupsJson: null,
      roleId: null,
    };
    expect(
      await doors(
        executorReturning([
          {
            ...empty,
            cycleId: ids.cycle,
            leaseExpiresAt: new Date(leaseEnd),
            outcome: "busy",
          },
        ]),
      ).claimAutonomousSourcingPersonaCycle(ids.cycle),
    ).toEqual({ outcome: "busy", retryAt: leaseEnd });
    expect(
      await doors(
        executorReturning([
          {
            ...empty,
            cycleId: ids.cycle,
            leaseExpiresAt: null,
            outcome: "stale",
          },
        ]),
      ).claimAutonomousSourcingPersonaCycle(ids.cycle),
    ).toEqual({ outcome: "stale" });
    expect(
      await doors(
        executorReturning([
          {
            ...empty,
            cycleId: null,
            leaseExpiresAt: null,
            outcome: "not_found",
          },
        ]),
      ).claimAutonomousSourcingPersonaCycle(ids.cycle),
    ).toEqual({ outcome: "not_found" });
  });

  it("refuses an unknown outcome, a token on a busy answer, a missing key and a bad id", async () => {
    for (const rows of [
      claimRow({ outcome: "taken" }),
      claimRow({ outcome: "busy" }),
      claimRow({ extra: 1 }),
      claimRow({ pendingLookupsJson: "nope" }),
      claimRow({
        pendingLookupsJson: [
          { queryText: "A", targetCompanyId: id(40) },
          { queryText: "B", targetCompanyId: id(40) },
        ],
      }),
    ]) {
      await expect(
        doors(executorReturning(rows)).claimAutonomousSourcingPersonaCycle(
          ids.cycle,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    const execute = executorReturning(claimRow());
    await expect(
      doors(execute).claimAutonomousSourcingPersonaCycle("nope"),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      doors(execute).claimAutonomousSourcingPersonaCycle(ids.cycle, {
        refreshTargets: "yes" as never,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("reads the stage lookups claim and sends a scope that is known", async () => {
    const execute = executorReturning([
      {
        claimToken: ids.claim,
        leaseExpiresAt: new Date(leaseEnd),
        outcome: "claimed",
        pendingJson: [
          {
            domain: null,
            kind: "exa_company",
            providerCompanyId: "prov-1",
            queryText: "Employer One",
          },
        ],
      },
    ]);
    expect(
      await doors(execute).claimAutonomousSourcingPersonaCycleStageLookups(
        ids.cycle,
        "employers",
      ),
    ).toEqual({
      claimToken: ids.claim,
      leaseExpiresAt: leaseEnd,
      outcome: "claimed",
      pending: [
        {
          domain: null,
          kind: "exa_company",
          providerCompanyId: "prov-1",
          queryText: "Employer One",
        },
      ],
    });
    expect(valuesOf(execute)).toEqual([ids.cycle, "employers"]);
    await expect(
      doors(execute).claimAutonomousSourcingPersonaCycleStageLookups(
        ids.cycle,
        "everyone" as never,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });
});

describe("moving a round", () => {
  const command = {
    claimToken: ids.claim,
    cycleId: ids.cycle,
    toStatus: "judging",
  } as const;

  it("reads a move and an unchanged round with the planned searches it settled", async () => {
    const execute = executorReturning([
      { notReachedCount: 3, outcome: "moved", status: "judging" },
    ]);
    expect(
      await doors(execute).moveAutonomousSourcingPersonaCycleStage(command),
    ).toEqual({
      notReachedCount: 3,
      outcome: "moved",
      status: "judging",
    });
    expect(valuesOf(execute)).toEqual([ids.cycle, ids.claim, "judging"]);
    expect(
      await doors(
        executorReturning([
          { notReachedCount: 0, outcome: "unchanged", status: "searching" },
        ]),
      ).moveAutonomousSourcingPersonaCycleStage({
        ...command,
        toStatus: "searching",
      }),
    ).toEqual({
      notReachedCount: 0,
      outcome: "unchanged",
      status: "searching",
    });
  });

  it("reads every refusal", async () => {
    for (const outcome of autonomousSourcingPersonaCycleMoveOutcomes) {
      if (outcome === "moved" || outcome === "unchanged") continue;
      const withStatus =
        outcome === "not_planned" || outcome === "invalid_state";
      expect(
        await doors(
          executorReturning([
            {
              notReachedCount: null,
              outcome,
              status: withStatus ? "planning" : null,
            },
          ]),
        ).moveAutonomousSourcingPersonaCycleStage(command),
      ).toEqual({ outcome });
    }
  });

  it("refuses an unknown outcome or status, a count on a refusal, a missing count and a bad target", async () => {
    for (const rows of [
      [{ notReachedCount: 0, outcome: "shifted", status: "judging" }],
      [{ notReachedCount: 0, outcome: "moved", status: "dreaming" }],
      [{ notReachedCount: null, outcome: "moved", status: "judging" }],
      [{ notReachedCount: -1, outcome: "moved", status: "judging" }],
      [{ notReachedCount: 1, outcome: "stale", status: null }],
      [{ notReachedCount: null, outcome: "stale", status: "judging" }],
      [{ notReachedCount: null, outcome: "invalid_state", status: null }],
    ]) {
      await expect(
        doors(executorReturning(rows)).moveAutonomousSourcingPersonaCycleStage(
          command,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    const execute = executorReturning([]);
    for (const bad of [
      { ...command, toStatus: "planning" as never },
      { ...command, claimToken: "nope" },
      { ...command, cycleId: "nope" },
    ]) {
      await expect(
        doors(execute).moveAutonomousSourcingPersonaCycleStage(bad),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("closing and dead-lettering a round", () => {
  const command = {
    claimToken: ids.claim,
    cycleId: ids.cycle,
    stopReason: "search_budget_exhausted",
  } as const;

  it("sends the stop reason and reads the counts of the round", async () => {
    const execute = executorReturning([
      { countsJson: countsJson(), outcome: "completed" },
    ]);
    const result =
      await doors(execute).finalizeAutonomousSourcingPersonaCycle(command);
    expect(result).toEqual({
      counts: {
        dropped,
        personaRun: { failureReason: null, status: "completed" },
        personasUsed: 2,
        profilesFound: 120,
        searchesNotSent: 2,
        searchesPlanned: 9,
        searchesSent: 7,
        searchesSkipped: 3,
        stored: 40,
      },
      outcome: "completed",
    });
    expect(valuesOf(execute)).toEqual([
      ids.cycle,
      ids.claim,
      "search_budget_exhausted",
    ]);
    const none = executorReturning([
      { countsJson: countsJson({ personaRun: null }), outcome: "replayed" },
    ]);
    expect(
      await doors(none).finalizeAutonomousSourcingPersonaCycle({
        ...command,
        stopReason: null,
      }),
    ).toMatchObject({ counts: { personaRun: null }, outcome: "replayed" });
    expect(valuesOf(none)[2]).toBeNull();
  });

  it("reads every refusal without counts", async () => {
    for (const outcome of autonomousSourcingPersonaCycleFinalizeOutcomes) {
      if (outcome === "completed" || outcome === "replayed") continue;
      expect(
        await doors(
          executorReturning([{ countsJson: null, outcome }]),
        ).finalizeAutonomousSourcingPersonaCycle(command),
      ).toEqual({ outcome });
    }
  });

  it("refuses counts that are not the documented ones", async () => {
    const dropWithout = { ...dropped } as Record<string, number>;
    delete dropWithout.title;
    for (const counts of [
      countsJson({ extra: 1 }),
      countsJson({ dropped: dropWithout }),
      countsJson({ dropped: { ...dropped, surprise: 1 } }),
      countsJson({ dropped: { ...dropped, title: -1 } }),
      countsJson({ searchesSent: 8, searchesNotSent: 2 }),
      countsJson({ stored: 121 }),
      countsJson({ personasUsed: 31 }),
      countsJson({ personaRun: { failureReason: null, status: "failed" } }),
      countsJson({
        personaRun: { failureReason: "output_invalid", status: "completed" },
      }),
      countsJson({ personaRun: { failureReason: null, status: "dreaming" } }),
      countsJson({ personaRun: { failureReason: null } }),
      countsJson({ searchesPlanned: 1.5 }),
      "not an object",
    ]) {
      await expect(
        doors(
          executorReturning([{ countsJson: counts, outcome: "completed" }]),
        ).finalizeAutonomousSourcingPersonaCycle(command),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    await expect(
      doors(
        executorReturning([
          { countsJson: countsJson(), outcome: "invalid_state" },
        ]),
      ).finalizeAutonomousSourcingPersonaCycle(command),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      doors(executorReturning([])).finalizeAutonomousSourcingPersonaCycle({
        ...command,
        stopReason: "made_up" as never,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("reads the dead letter", async () => {
    const execute = executorReturning([
      { outcome: "dead_lettered", retryAt: null },
    ]);
    expect(
      await doors(execute).deadLetterAutonomousSourcingPersonaCycle(ids.cycle),
    ).toEqual({ outcome: "dead_lettered" });
    expect(valuesOf(execute)).toEqual([ids.cycle]);
    expect(
      await doors(
        executorReturning([{ outcome: "busy", retryAt: new Date(leaseEnd) }]),
      ).deadLetterAutonomousSourcingPersonaCycle(ids.cycle),
    ).toEqual({ outcome: "busy", retryAt: leaseEnd });
    for (const outcome of ["replayed", "not_found"]) {
      expect(
        await doors(
          executorReturning([{ outcome, retryAt: null }]),
        ).deadLetterAutonomousSourcingPersonaCycle(ids.cycle),
      ).toEqual({ outcome });
    }
    await expect(
      doors(
        executorReturning([
          { outcome: "dead_lettered", retryAt: new Date(leaseEnd) },
        ]),
      ).deadLetterAutonomousSourcingPersonaCycle(ids.cycle),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      doors(
        executorReturning([{ outcome: "buried", retryAt: null }]),
      ).deadLetterAutonomousSourcingPersonaCycle(ids.cycle),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      doors(executorReturning([])).deadLetterAutonomousSourcingPersonaCycle(
        "nope",
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });
});

describe("reading where the writer stands", () => {
  const loaded = (overrides: Record<string, unknown> = {}) => [
    {
      activePersonaCount: 3,
      failureReason: null,
      outcome: "loaded",
      runId: ids.run,
      state: "writing",
      ...overrides,
    },
  ];

  it("reads every state with the active personas", async () => {
    const execute = executorReturning(loaded());
    expect(
      await doors(execute).loadAutonomousSourcingPersonaCycleWriter(ids.cycle),
    ).toEqual({
      activePersonaCount: 3,
      failureReason: null,
      outcome: "loaded",
      runId: ids.run,
      state: "writing",
    });
    expect(valuesOf(execute)).toEqual([ids.cycle]);
    expect(
      await doors(
        executorReturning(loaded({ runId: null, state: "none" })),
      ).loadAutonomousSourcingPersonaCycleWriter(ids.cycle),
    ).toMatchObject({ runId: null, state: "none" });
    expect(
      await doors(
        executorReturning(
          loaded({ failureReason: "output_invalid", state: "failed" }),
        ),
      ).loadAutonomousSourcingPersonaCycleWriter(ids.cycle),
    ).toMatchObject({ failureReason: "output_invalid", state: "failed" });
    expect(
      await doors(
        executorReturning(loaded({ state: "completed" })),
      ).loadAutonomousSourcingPersonaCycleWriter(ids.cycle),
    ).toMatchObject({ failureReason: null, state: "completed" });
  });

  it("reads the refusals and refuses an answer that disagrees with itself", async () => {
    for (const outcome of ["not_found", "invalid_request"]) {
      expect(
        await doors(
          executorReturning([
            {
              activePersonaCount: null,
              failureReason: null,
              outcome,
              runId: null,
              state: null,
            },
          ]),
        ).loadAutonomousSourcingPersonaCycleWriter(ids.cycle),
      ).toEqual({ outcome });
    }
    for (const rows of [
      loaded({ state: "none" }),
      loaded({ runId: null }),
      loaded({ failureReason: "output_invalid" }),
      loaded({ state: "failed" }),
      loaded({ failureReason: "made_up", state: "failed" }),
      loaded({ state: "stalled" }),
      loaded({ activePersonaCount: -1 }),
      loaded({ activePersonaCount: 31 }),
      loaded({ outcome: "missing" }),
      [
        {
          activePersonaCount: 1,
          failureReason: null,
          outcome: "not_found",
          runId: null,
          state: null,
        },
      ],
    ]) {
      await expect(
        doors(executorReturning(rows)).loadAutonomousSourcingPersonaCycleWriter(
          ids.cycle,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });
});

function panelJson(overrides: Record<string, unknown> = {}) {
  return {
    completedAt: "2026-11-29T10:00:00.123456+00:00",
    costMicroUsd: 123456,
    counts: { mode: "role_personas", ...countsJson() },
    createdAt: "2026-11-29T09:00:00.123456+00:00",
    cycleId: ids.cycle,
    cycleNumber: 4,
    failureReason: null,
    personaMode: "role_personas",
    pins: {
      briefId: ids.brief,
      learningsVersionId: null,
      policyVersionId: id(50),
      roleBrainVersionId: id(51),
    },
    startedAt: "2026-11-29T09:01:00.123456+00:00",
    status: "completed",
    stopReason: "search_budget_exhausted",
    trigger: "auto_start",
    ...overrides,
  };
}
const perCompanyCounts = {
  companiesPlanned: 12,
  judgedCount: 30,
  mode: "per_company",
  profilesFound: 44,
  queuedCount: 9,
  searchesCount: 15,
};

describe("the cycle panel", () => {
  it("sends the actor and the Role normalized and reads a persona round's panel", async () => {
    const execute = executorReturning([
      { outcome: "loaded", panelJson: panelJson() },
    ]);
    const result = await panelDoor(execute).loadAutonomousSourcingCyclePanel(
      { actorAuthUserId: ids.auth.toUpperCase(), actorMemberId: ids.actor },
      ids.role,
    );
    expect(valuesOf(execute)).toEqual([ids.actor, ids.auth, ids.role]);
    expect(result).toMatchObject({
      outcome: "loaded",
      panel: {
        completedAt: "2026-11-29T10:00:00.123456+00:00",
        counts: { mode: "role_personas", personasUsed: 2, stored: 40 },
        cycleId: ids.cycle,
        personaMode: "role_personas",
        pins: { briefId: ids.brief, learningsVersionId: null },
        status: "completed",
        stopReason: "search_budget_exhausted",
      },
    });
  });

  it("reads a per-company round's panel in the same shape and a Role with no cycle as null", async () => {
    const result = await panelDoor(
      executorReturning([
        {
          outcome: "loaded",
          panelJson: panelJson({
            counts: perCompanyCounts,
            personaMode: "per_company",
            pins: {
              briefId: null,
              learningsVersionId: id(52),
              policyVersionId: id(50),
              roleBrainVersionId: id(51),
            },
            status: "searching",
            completedAt: null,
            stopReason: null,
          }),
        },
      ]),
    ).loadAutonomousSourcingCyclePanel(actor, ids.role);
    expect(result).toMatchObject({
      outcome: "loaded",
      panel: { counts: perCompanyCounts, personaMode: "per_company" },
    });
    expect(
      await panelDoor(
        executorReturning([{ outcome: "loaded", panelJson: null }]),
      ).loadAutonomousSourcingCyclePanel(actor, ids.role),
    ).toEqual({ outcome: "loaded", panel: null });
  });

  it("reads the refusals", async () => {
    for (const outcome of ["actor_forbidden", "role_not_found"]) {
      expect(
        await panelDoor(
          executorReturning([{ outcome, panelJson: null }]),
        ).loadAutonomousSourcingCyclePanel(actor, ids.role),
      ).toEqual({ outcome });
    }
    expect([...autonomousSourcingCyclePanelOutcomes]).toContain(
      "invalid_request",
    );
    await expect(
      panelDoor(
        executorReturning([{ outcome: "invalid_request", panelJson: null }]),
      ).loadAutonomousSourcingCyclePanel(actor, ids.role),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a panel with a missing or extra key, an unknown code or a mode that disagrees with its counts", async () => {
    const withoutKey = panelJson() as Record<string, unknown>;
    delete withoutKey.pins;
    for (const panel of [
      withoutKey,
      panelJson({ extra: 1 }),
      panelJson({ status: "dreaming" }),
      panelJson({ stopReason: "made_up" }),
      panelJson({ trigger: "nightly" }),
      panelJson({ personaMode: "per_company" }),
      panelJson({ counts: perCompanyCounts }),
      panelJson({
        pins: {
          briefId: null,
          learningsVersionId: null,
          policyVersionId: id(50),
          roleBrainVersionId: id(51),
        },
      }),
      panelJson({
        pins: {
          briefId: ids.brief,
          learningsVersionId: null,
          policyVersionId: "nope",
          roleBrainVersionId: id(51),
        },
      }),
      panelJson({
        counts: { mode: "role_personas", ...countsJson(), extra: 1 },
      }),
      panelJson({ completedAt: null }),
      panelJson({ status: "searching" }),
      panelJson({ failureReason: "workflow_retries_exhausted" }),
      panelJson({ createdAt: "yesterday" }),
      panelJson({ cycleNumber: 0 }),
      panelJson({ costMicroUsd: -1 }),
      "not an object",
    ]) {
      await expect(
        panelDoor(
          executorReturning([{ outcome: "loaded", panelJson: panel }]),
        ).loadAutonomousSourcingCyclePanel(actor, ids.role),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    await expect(
      panelDoor(
        executorReturning([
          { outcome: "role_not_found", panelJson: panelJson() },
        ]),
      ).loadAutonomousSourcingCyclePanel(actor, ids.role),
    ).rejects.toBeInstanceOf(RepositoryError);
    const execute = executorReturning([]);
    await expect(
      panelDoor(execute).loadAutonomousSourcingCyclePanel(
        { actorAuthUserId: "nope", actorMemberId: ids.actor },
        ids.role,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      panelDoor(execute).loadAutonomousSourcingCyclePanel(actor, "nope"),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("turns a failing query into the repository's error and says nothing else", async () => {
    await expect(
      doors(
        vi.fn(async () => {
          throw new Error("select ... a persona text");
        }),
      ).claimAutonomousSourcingPersonaCycle(ids.cycle),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof RepositoryError && error.message === "refused",
    );
  });
});

describe("the persona round doors in the database client", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("serves the seven worker doors to the worker runtime only", async () => {
    const calls = (database: ReturnType<typeof createDatabase>) => [
      () =>
        database.openAutonomousSourcingPersonaCycle({
          briefId: ids.brief,
          correlationId: ids.correlation,
          requestKey: ids.key,
          requestedByMemberId: null,
          roleId: ids.role,
          trigger: "switch_on",
        }),
      () => database.claimAutonomousSourcingPersonaCycle(ids.cycle),
      () =>
        database.claimAutonomousSourcingPersonaCycleStageLookups(
          ids.cycle,
          "targets",
        ),
      () =>
        database.moveAutonomousSourcingPersonaCycleStage({
          claimToken: ids.claim,
          cycleId: ids.cycle,
          toStatus: "searching",
        }),
      () =>
        database.finalizeAutonomousSourcingPersonaCycle({
          claimToken: ids.claim,
          cycleId: ids.cycle,
          stopReason: null,
        }),
      () => database.deadLetterAutonomousSourcingPersonaCycle(ids.cycle),
      () => database.loadAutonomousSourcingPersonaCycleWriter(ids.cycle),
    ];
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    for (const call of calls(web)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
    await web.close();

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockResolvedValue([
      { cycleId: null, outcome: "role_not_found" },
    ]);
    await expect(calls(worker)[0]!()).resolves.toEqual({
      outcome: "role_not_found",
    });
    prisma.query.mockResolvedValue([
      {
        activePersonaCount: null,
        failureReason: null,
        outcome: "not_found",
        runId: null,
        state: null,
      },
    ]);
    await expect(calls(worker)[6]!()).resolves.toEqual({
      outcome: "not_found",
    });
    await expect(
      worker.loadAutonomousSourcingCyclePanel(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
    await expect(calls(worker)[1]!()).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
  });

  it("serves the cycle panel to the web runtime only", async () => {
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    prisma.query.mockResolvedValue([{ outcome: "loaded", panelJson: null }]);
    await expect(
      web.loadAutonomousSourcingCyclePanel(actor, ids.role),
    ).resolves.toEqual({ outcome: "loaded", panel: null });
    await web.close();
    await expect(
      web.loadAutonomousSourcingCyclePanel(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });
});
