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
  autonomousSourcingExtraRoundOutcomes,
  autonomousSourcingMemberPauseOutcomes,
  autonomousSourcingNextPersonaCycleExtraOutcomes,
  autonomousSourcingPersonaCycleOpenOutcomes,
  autonomousSourcingPersonaVisitOutcomes,
  autonomousSourcingResumeV2Outcomes,
  autonomousSourcingWeeklyTargetOutcomes,
} from "@provena/domain";

import {
  createAutonomousSourcingNextRoundRepository,
  createAutonomousSourcingPersonaAdvanceRepository,
} from "../src/autonomous-sourcing/next-round-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ids = {
  actor: id(1),
  auth: id(2),
  brief: id(3),
  correlation: id(5),
  cycle: id(6),
  key: id(7),
  member: id(8),
  role: id(10),
  role2: id(11),
};
const actor = { actorAuthUserId: ids.auth, actorMemberId: ids.actor };
const memberCommand = {
  ...actor,
  correlationId: ids.correlation,
  expectedLockVersion: 4,
  idempotencyKey: ids.key,
  roleId: ids.role,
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
  const arguments_ = execute.mock.calls[0] as unknown as [
    readonly string[],
    ...unknown[],
  ];
  return arguments_[0].join("?");
}
const web = (execute: Executor) =>
  createAutonomousSourcingNextRoundRepository(execute, createError);
const worker = (execute: Executor) =>
  createAutonomousSourcingPersonaAdvanceRepository(execute, createError);

beforeEach(() => {
  prisma.query.mockReset();
});

describe("a Member's pause, Resume and extra round", () => {
  const doors = [
    {
      call: (execute: Executor) =>
        web(execute).pauseAutonomousSourcingByMember(memberCommand),
      name: "private.pause_autonomous_sourcing_by_member(",
      outcomes: autonomousSourcingMemberPauseOutcomes,
    },
    {
      call: (execute: Executor) =>
        web(execute).requestAutonomousSourcingExtraRound(memberCommand),
      name: "private.request_autonomous_sourcing_extra_round(",
      outcomes: autonomousSourcingExtraRoundOutcomes,
    },
  ] as const;

  it("sends the normalized identifiers and lock version in order", async () => {
    for (const door of doors) {
      const execute = executorReturning([
        { lockVersion: 5, outcome: door.outcomes[0], wasReplayed: false },
      ]);
      await door.call(execute);
      expect(textOf(execute)).toContain(door.name);
      expect(valuesOf(execute)).toEqual([
        ids.actor,
        ids.auth,
        ids.role,
        4,
        ids.key,
        ids.correlation,
      ]);
    }
    const resume = executorReturning([
      {
        lifted: "member_paused",
        lockVersion: 5,
        outcome: "resumed",
        wasReplayed: false,
      },
    ]);
    await web(resume).resumeAutonomousSourcingV2(memberCommand);
    expect(textOf(resume)).toContain("private.resume_autonomous_sourcing_v2(");
    expect(valuesOf(resume)).toEqual([
      ids.actor,
      ids.auth,
      ids.role,
      4,
      ids.key,
      ids.correlation,
    ]);
  });

  it("reads every outcome of the pause and extra round doors", async () => {
    for (const door of doors) {
      for (const outcome of door.outcomes) {
        const stateFree = [
          "actor_forbidden",
          "invalid_request",
          "role_not_found",
        ].includes(outcome);
        const replayed = outcome === "replayed";
        const result = await door.call(
          executorReturning([
            {
              lockVersion: stateFree ? null : 5,
              outcome,
              wasReplayed: replayed,
            },
          ]),
        );
        expect(result).toEqual({
          lockVersion: stateFree ? null : 5,
          outcome,
          wasReplayed: replayed,
        });
      }
    }
  });

  it("reads a Role with no settings as not_enabled with no lock version, and no other answer without one", async () => {
    for (const door of doors) {
      await expect(
        door.call(
          executorReturning([
            { lockVersion: null, outcome: "not_enabled", wasReplayed: false },
          ]),
        ),
      ).resolves.toEqual({
        lockVersion: null,
        outcome: "not_enabled",
        wasReplayed: false,
      });
      for (const rows of [
        [{ lockVersion: null, outcome: door.outcomes[0], wasReplayed: false }],
        [{ lockVersion: 3, outcome: "actor_forbidden", wasReplayed: false }],
        [{ lockVersion: 5, outcome: door.outcomes[0], wasReplayed: true }],
        [{ lockVersion: 5, outcome: "replayed", wasReplayed: false }],
        [{ lockVersion: 5, outcome: "mystery", wasReplayed: false }],
        [{ lockVersion: -1, outcome: door.outcomes[0], wasReplayed: false }],
        [{ lockVersion: 5, outcome: door.outcomes[0] }],
        [
          {
            extra: 1,
            lockVersion: 5,
            outcome: door.outcomes[0],
            wasReplayed: false,
          },
        ],
        [],
      ]) {
        await expect(door.call(executorReturning(rows))).rejects.toBeInstanceOf(
          RepositoryError,
        );
      }
    }
  });

  it("reads every outcome of Resume and what it lifted", async () => {
    for (const outcome of autonomousSourcingResumeV2Outcomes) {
      const stateFree = [
        "actor_forbidden",
        "invalid_request",
        "role_not_found",
      ].includes(outcome);
      const lifted =
        outcome === "resumed" ? ("queue_full" as const) : (null as null);
      const result = await web(
        executorReturning([
          {
            lifted,
            lockVersion: stateFree ? null : 5,
            outcome,
            wasReplayed: outcome === "replayed",
          },
        ]),
      ).resumeAutonomousSourcingV2(memberCommand);
      expect(result).toEqual({
        lifted,
        lockVersion: stateFree ? null : 5,
        outcome,
        wasReplayed: outcome === "replayed",
      });
    }
    // A repeat of a Member's pause Resume may say what it lifted.
    await expect(
      web(
        executorReturning([
          {
            lifted: "member_paused",
            lockVersion: 5,
            outcome: "replayed",
            wasReplayed: true,
          },
        ]),
      ).resumeAutonomousSourcingV2(memberCommand),
    ).resolves.toMatchObject({ lifted: "member_paused", outcome: "replayed" });
    for (const rows of [
      [
        {
          lifted: null,
          lockVersion: 5,
          outcome: "resumed",
          wasReplayed: false,
        },
      ],
      [
        {
          lifted: "member_paused",
          lockVersion: 5,
          outcome: "not_paused",
          wasReplayed: false,
        },
      ],
      [
        {
          lifted: "weekly_target_met",
          lockVersion: 5,
          outcome: "resumed",
          wasReplayed: false,
        },
      ],
      [
        {
          lifted: "monthly_cap_reached",
          lockVersion: 5,
          outcome: "resumed",
          wasReplayed: false,
        },
      ],
      [{ lockVersion: 5, outcome: "resumed", wasReplayed: false }],
      [
        {
          lifted: "queue_full",
          lockVersion: null,
          outcome: "resumed",
          wasReplayed: false,
        },
      ],
    ]) {
      await expect(
        web(executorReturning(rows)).resumeAutonomousSourcingV2(memberCommand),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  it("refuses a bad identifier or lock version before it reaches the database", async () => {
    for (const broken of [
      { actorMemberId: "nope" },
      { actorAuthUserId: "nope" },
      { roleId: "nope" },
      { idempotencyKey: "nope" },
      { correlationId: "nope" },
      { expectedLockVersion: -1 },
      { expectedLockVersion: 1.5 },
      { expectedLockVersion: Number.NaN },
    ]) {
      for (const call of [
        (execute: Executor) =>
          web(execute).pauseAutonomousSourcingByMember({
            ...memberCommand,
            ...broken,
          }),
        (execute: Executor) =>
          web(execute).resumeAutonomousSourcingV2({
            ...memberCommand,
            ...broken,
          }),
        (execute: Executor) =>
          web(execute).requestAutonomousSourcingExtraRound({
            ...memberCommand,
            ...broken,
          }),
      ]) {
        const execute = executorReturning([]);
        await expect(call(execute)).rejects.toBeInstanceOf(RepositoryError);
        expect(execute).not.toHaveBeenCalled();
      }
    }
  });

  it("reports a database fault as the adapter's error", async () => {
    const execute = vi.fn(async () => {
      throw new Error("connection lost with a person's name");
    });
    await expect(
      web(execute).pauseAutonomousSourcingByMember(memberCommand),
    ).rejects.toBeInstanceOf(RepositoryError);
  });
});

describe("the weekly approval target", () => {
  const command = {
    ...actor,
    correlationId: ids.correlation,
    expectedTarget: 3,
    roleId: ids.role,
    target: 5,
  };

  it("sends the numbers as smallints and reads every outcome", async () => {
    for (const outcome of autonomousSourcingWeeklyTargetOutcomes) {
      const execute = executorReturning([{ outcome }]);
      await expect(
        web(execute).updateRoleWeeklyApprovalTarget(command),
      ).resolves.toEqual({ outcome });
      expect(textOf(execute)).toContain(
        "private.update_role_weekly_approval_target(",
      );
      expect(textOf(execute)).toContain("?::pg_catalog.int2");
      expect(valuesOf(execute)).toEqual([
        ids.actor,
        ids.auth,
        ids.role,
        3,
        5,
        ids.correlation,
      ]);
    }
  });

  it("refuses an unknown answer, an extra key, a number outside 1 to 50 and a bad id", async () => {
    for (const rows of [
      [{ outcome: "mystery" }],
      [{ extra: 1, outcome: "updated" }],
      [],
    ]) {
      await expect(
        web(executorReturning(rows)).updateRoleWeeklyApprovalTarget(command),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    for (const broken of [
      { target: 0 },
      { target: 51 },
      { target: 2.5 },
      { expectedTarget: 0 },
      { expectedTarget: 51 },
      { roleId: "nope" },
      { correlationId: "nope" },
      { actorMemberId: "nope" },
    ]) {
      const execute = executorReturning([{ outcome: "updated" }]);
      await expect(
        web(execute).updateRoleWeeklyApprovalTarget({ ...command, ...broken }),
      ).rejects.toBeInstanceOf(RepositoryError);
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

const summaryJson = {
  awaitingReview: 4,
  cycle: {
    completedAt: "2026-11-29T05:00:00+00:00",
    cycleNumber: 2,
    startedAt: "2026-11-28T05:00:00.5+00:00",
    status: "completed",
    stopReason: null,
    trigger: "threshold",
  },
  enabled: true,
  lockVersion: 6,
  next: "held_until_next_week",
  pause: {
    reason: "weekly_target_met",
    resumable: false,
    since: "2026-11-30T03:00:00+00:00",
  },
  personaMode: "role_personas",
  roleId: ids.role,
  spend: {
    capIsPolicyDefault: true,
    capMicroUsd: 500_000_000,
    monthMicroUsd: 12_000,
    monthResetsAt: "2026-12-01T00:00:00+00:00",
  },
  state: "starting",
  week: {
    approved: 3,
    extraRound: {
      open: false,
      requestedAt: "2026-11-30T01:00:00+00:00",
      requestedByMemberId: ids.member,
    },
    resetsAt: "2026-12-07T00:00:00+00:00",
    startsOn: "2026-11-30",
    target: 3,
    timeZone: "America/Chicago",
  },
};

describe("the summary read", () => {
  it("reads the whole summary with exact keys", async () => {
    const execute = executorReturning([{ outcome: "loaded", summaryJson }]);
    const result = await web(execute).loadAutonomousSourcingRoleSummary(
      actor,
      ids.role,
    );
    expect(textOf(execute)).toContain(
      "private.load_autonomous_sourcing_role_summary(",
    );
    expect(valuesOf(execute)).toEqual([ids.actor, ids.auth, ids.role]);
    expect(result).toEqual({
      outcome: "loaded",
      summary: {
        awaitingReview: 4,
        cycle: {
          completedAt: new Date("2026-11-29T05:00:00.000Z"),
          cycleNumber: 2,
          startedAt: new Date("2026-11-28T05:00:00.500Z"),
          status: "completed",
          stopReason: null,
          trigger: "threshold",
        },
        enabled: true,
        lockVersion: 6,
        next: "held_until_next_week",
        pause: {
          reason: "weekly_target_met",
          resumable: false,
          since: new Date("2026-11-30T03:00:00.000Z"),
        },
        personaMode: "role_personas",
        roleId: ids.role,
        spend: {
          capIsPolicyDefault: true,
          capMicroUsd: 500_000_000,
          monthMicroUsd: 12_000,
          monthResetsAt: new Date("2026-12-01T00:00:00.000Z"),
        },
        state: "starting",
        week: {
          approved: 3,
          extraRound: {
            open: false,
            requestedAt: new Date("2026-11-30T01:00:00.000Z"),
            requestedByMemberId: ids.member,
          },
          resetsAt: new Date("2026-12-07T00:00:00.000Z"),
          startsOn: "2026-11-30",
          target: 3,
          timeZone: "America/Chicago",
        },
      },
    });
  });

  it("reads a Role that is off, with no cycle, no pause and no extra round", async () => {
    const result = await web(
      executorReturning([
        {
          outcome: "loaded",
          summaryJson: {
            ...summaryJson,
            cycle: null,
            enabled: false,
            next: "not_scheduled",
            pause: null,
            state: "not_enabled",
            week: { ...summaryJson.week, extraRound: null },
          },
        },
      ]),
    ).loadAutonomousSourcingRoleSummary(actor, ids.role);
    expect(result).toMatchObject({
      outcome: "loaded",
      summary: { cycle: null, enabled: false, pause: null },
    });
  });

  it("passes the refusals through with no document", async () => {
    for (const outcome of [
      "actor_forbidden",
      "role_not_found",
      "invalid_request",
    ] as const) {
      await expect(
        web(
          executorReturning([{ outcome, summaryJson: null }]),
        ).loadAutonomousSourcingRoleSummary(actor, ids.role),
      ).resolves.toEqual({ outcome });
      await expect(
        web(
          executorReturning([{ outcome, summaryJson }]),
        ).loadAutonomousSourcingRoleSummary(actor, ids.role),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  it("refuses a summary that breaks its own rules", async () => {
    const cases: readonly Record<string, unknown>[] = [
      { extra: 1 },
      { personaMode: "mixed" },
      { state: "sleeping" },
      { next: "tomorrow" },
      // What happens next is the domain's rule on the same three facts.
      { next: "paused" },
      { enabled: false },
      { enabled: true, state: "not_enabled" },
      { lockVersion: -1 },
      { awaitingReview: -1 },
      { awaitingReview: 1.5 },
      { roleId: "nope" },
      { pause: { ...summaryJson.pause, extra: 1 } },
      { pause: { ...summaryJson.pause, reason: "tired" } },
      // Resume lifts a Member's pause and the two overridable pauses and no other.
      { pause: { ...summaryJson.pause, resumable: true } },
      { pause: { ...summaryJson.pause, since: null } },
      { pause: { ...summaryJson.pause, since: "soon" } },
      {
        cycle: { ...summaryJson.cycle, status: "running" },
      },
      { cycle: { ...summaryJson.cycle, trigger: "whim" } },
      { cycle: { ...summaryJson.cycle, stopReason: "bored" } },
      { cycle: { ...summaryJson.cycle, completedAt: null } },
      {
        cycle: {
          ...summaryJson.cycle,
          completedAt: null,
          status: "planning",
          stopReason: "role_inactive",
        },
      },
      { cycle: { ...summaryJson.cycle, cycleNumber: 0 } },
      { week: { ...summaryJson.week, startsOn: "soon" } },
      { week: { ...summaryJson.week, target: 0 } },
      { week: { ...summaryJson.week, target: 51 } },
      { week: { ...summaryJson.week, approved: -1 } },
      { week: { ...summaryJson.week, timeZone: "" } },
      { week: { ...summaryJson.week, resetsAt: "never" } },
      { week: { ...summaryJson.week, extraRound: { open: true } } },
      {
        week: {
          ...summaryJson.week,
          extraRound: {
            ...summaryJson.week.extraRound,
            requestedByMemberId: "x",
          },
        },
      },
      { spend: { ...summaryJson.spend, capMicroUsd: 0 } },
      { spend: { ...summaryJson.spend, monthMicroUsd: -1 } },
      { spend: { ...summaryJson.spend, extra: 1 } },
      { spend: { ...summaryJson.spend, capIsPolicyDefault: "yes" } },
    ];
    for (const change of cases) {
      await expect(
        web(
          executorReturning([
            { outcome: "loaded", summaryJson: { ...summaryJson, ...change } },
          ]),
        ).loadAutonomousSourcingRoleSummary(actor, ids.role),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  it("refuses a bad actor or Role id before it reaches the database", async () => {
    for (const [who, role] of [
      [{ ...actor, actorMemberId: "nope" }, ids.role],
      [{ ...actor, actorAuthUserId: "nope" }, ids.role],
      [actor, "nope"],
    ] as const) {
      const execute = executorReturning([]);
      await expect(
        web(execute).loadAutonomousSourcingRoleSummary(who, role),
      ).rejects.toBeInstanceOf(RepositoryError);
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("the week rule read", () => {
  it("reads the time zone and the refusal", async () => {
    const execute = executorReturning([
      { outcome: "loaded", timeZone: "America/Chicago" },
    ]);
    await expect(
      web(execute).loadAutonomousSourcingWeekRule(actor),
    ).resolves.toEqual({ outcome: "loaded", timeZone: "America/Chicago" });
    expect(textOf(execute)).toContain(
      "private.load_autonomous_sourcing_week_rule(",
    );
    expect(valuesOf(execute)).toEqual([ids.actor, ids.auth]);
    await expect(
      web(
        executorReturning([{ outcome: "actor_forbidden", timeZone: null }]),
      ).loadAutonomousSourcingWeekRule(actor),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    for (const rows of [
      [{ outcome: "loaded", timeZone: null }],
      [{ outcome: "loaded", timeZone: "" }],
      [{ outcome: "loaded", timeZone: "x".repeat(65) }],
      [{ outcome: "loaded", timeZone: "Nowhere/Land" }],
      [{ outcome: "actor_forbidden", timeZone: "UTC" }],
      [{ outcome: "role_not_found", timeZone: null }],
      [{ outcome: "loaded" }],
    ]) {
      await expect(
        web(executorReturning(rows)).loadAutonomousSourcingWeekRule(actor),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    const execute2 = executorReturning([]);
    await expect(
      web(execute2).loadAutonomousSourcingWeekRule({
        ...actor,
        actorMemberId: "nope",
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute2).not.toHaveBeenCalled();
  });
});

describe("the persona sweep's list", () => {
  it("sends the limit and reads the Role ids in id order", async () => {
    const execute = executorReturning([
      { roleId: ids.role },
      { roleId: ids.role2 },
    ]);
    await expect(
      worker(execute).listAutonomousSourcingPersonaRolesToAdvance(500),
    ).resolves.toEqual([ids.role, ids.role2]);
    expect(textOf(execute)).toContain(
      "private.list_autonomous_sourcing_persona_roles_to_advance(",
    );
    expect(valuesOf(execute)).toEqual([500]);
    await expect(
      worker(executorReturning([])).listAutonomousSourcingPersonaRolesToAdvance(
        1,
      ),
    ).resolves.toEqual([]);
  });

  it("refuses a list out of order, repeated, over the limit, or with an extra key, and a bad limit", async () => {
    for (const rows of [
      [{ roleId: ids.role2 }, { roleId: ids.role }],
      [{ roleId: ids.role }, { roleId: ids.role }],
      [{ roleId: ids.role }, { roleId: ids.role2 }],
      [{ roleId: "nope" }],
      [{ extra: 1, roleId: ids.role }],
    ]) {
      await expect(
        worker(
          executorReturning(rows),
        ).listAutonomousSourcingPersonaRolesToAdvance(1),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    for (const limit of [0, 501, 1.5, Number.NaN]) {
      const execute = executorReturning([]);
      await expect(
        worker(execute).listAutonomousSourcingPersonaRolesToAdvance(limit),
      ).rejects.toBeInstanceOf(RepositoryError);
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("the persona visit", () => {
  const command = { correlationId: ids.correlation, roleId: ids.role };

  it("sends the Role and the correlation id and reads every outcome", async () => {
    const answers: Record<string, Record<string, unknown>> = {
      busy: { hold: null, startTrigger: null, state: null },
      held: {
        hold: "weekly_target_met",
        startTrigger: "threshold",
        state: "starting",
      },
      not_enabled: { hold: null, startTrigger: null, state: "not_enabled" },
      not_found: { hold: null, startTrigger: null, state: null },
      not_role_personas: { hold: null, startTrigger: null, state: null },
      paused: { hold: null, startTrigger: null, state: "paused" },
      ready: { hold: null, startTrigger: "threshold", state: "starting" },
      waiting: { hold: null, startTrigger: null, state: "waiting_for_cycle" },
    };
    expect(Object.keys(answers).sort()).toEqual(
      [...autonomousSourcingPersonaVisitOutcomes].sort(),
    );
    for (const outcome of autonomousSourcingPersonaVisitOutcomes) {
      const execute = executorReturning([{ outcome, ...answers[outcome] }]);
      await expect(
        worker(execute).advanceAutonomousSourcingPersonaRole(command),
      ).resolves.toEqual({ outcome, ...answers[outcome] });
      expect(textOf(execute)).toContain(
        "private.advance_autonomous_sourcing_persona_role(",
      );
      expect(valuesOf(execute)).toEqual([ids.role, ids.correlation]);
    }
    // A Role waiting for its start says which round it waits for.
    await expect(
      worker(
        executorReturning([
          {
            hold: null,
            outcome: "waiting",
            startTrigger: "switch_on",
            state: "starting",
          },
        ]),
      ).advanceAutonomousSourcingPersonaRole(command),
    ).resolves.toMatchObject({ startTrigger: "switch_on", state: "starting" });
  });

  it("refuses an answer whose parts disagree", async () => {
    const base = { hold: null, startTrigger: null, state: null };
    for (const row of [
      { ...base, outcome: "mystery" },
      { ...base, outcome: "ready" },
      {
        ...base,
        outcome: "ready",
        state: "starting",
        startTrigger: "switch_on",
      },
      {
        ...base,
        outcome: "ready",
        state: "starting",
        startTrigger: "threshold",
        hold: "member_paused",
      },
      {
        ...base,
        outcome: "held",
        state: "starting",
        startTrigger: "threshold",
      },
      {
        ...base,
        outcome: "held",
        state: "paused",
        startTrigger: "threshold",
        hold: "member_paused",
      },
      {
        ...base,
        outcome: "held",
        state: "starting",
        startTrigger: "threshold",
        hold: "queue_full",
      },
      { ...base, outcome: "waiting" },
      { ...base, outcome: "waiting", state: "paused" },
      { ...base, outcome: "waiting", state: "not_enabled" },
      { ...base, outcome: "waiting", state: "starting" },
      {
        ...base,
        outcome: "waiting",
        state: "waiting_for_cycle",
        startTrigger: "threshold",
      },
      {
        ...base,
        outcome: "waiting",
        state: "waiting_for_cycle",
        hold: "member_paused",
      },
      { ...base, outcome: "paused", state: "waiting_for_cycle" },
      {
        ...base,
        outcome: "paused",
        state: "paused",
        startTrigger: "threshold",
      },
      { ...base, outcome: "not_enabled", state: "paused" },
      { ...base, outcome: "busy", state: "starting" },
      { ...base, outcome: "not_found", hold: "member_paused" },
      { ...base, outcome: "not_role_personas", startTrigger: "threshold" },
      { ...base, outcome: "ready", state: "sleeping" },
    ]) {
      await expect(
        worker(executorReturning([row])).advanceAutonomousSourcingPersonaRole(
          command,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    for (const rows of [[], [{ outcome: "busy" }]]) {
      await expect(
        worker(executorReturning(rows)).advanceAutonomousSourcingPersonaRole(
          command,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  it("refuses a bad Role or correlation id before it reaches the database", async () => {
    for (const broken of [{ roleId: "nope" }, { correlationId: "nope" }]) {
      const execute = executorReturning([]);
      await expect(
        worker(execute).advanceAutonomousSourcingPersonaRole({
          ...command,
          ...broken,
        }),
      ).rejects.toBeInstanceOf(RepositoryError);
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("the next-round door", () => {
  const command = {
    briefId: ids.brief,
    correlationId: ids.correlation,
    requestKey: ids.key,
    requestedByMemberId: null,
    roleId: ids.role,
    trigger: "threshold",
  } as const;

  it("sends the Role, the brief, the trigger, the request key and the correlation id", async () => {
    const execute = executorReturning([
      { cycleId: ids.cycle, outcome: "opened" },
    ]);
    await expect(
      worker(execute).openNextAutonomousSourcingPersonaCycle(command),
    ).resolves.toEqual({ cycleId: ids.cycle, outcome: "opened" });
    expect(textOf(execute)).toContain(
      "private.open_autonomous_sourcing_next_persona_cycle(",
    );
    expect(valuesOf(execute)).toEqual([
      ids.role,
      ids.brief,
      "threshold",
      ids.key,
      ids.correlation,
    ]);
  });

  it("reads every outcome of the open door and the door's own two", async () => {
    for (const outcome of [
      ...autonomousSourcingPersonaCycleOpenOutcomes,
      ...autonomousSourcingNextPersonaCycleExtraOutcomes,
    ]) {
      const carriesCycle = outcome === "opened" || outcome === "replayed";
      const result = await worker(
        executorReturning([
          { cycleId: carriesCycle ? ids.cycle : null, outcome },
        ]),
      ).openNextAutonomousSourcingPersonaCycle(command);
      expect(result).toEqual(
        carriesCycle ? { cycleId: ids.cycle, outcome } : { outcome },
      );
    }
  });

  it("refuses an answer whose parts disagree, and a command that is not a threshold start", async () => {
    for (const rows of [
      [{ cycleId: null, outcome: "opened" }],
      [{ cycleId: ids.cycle, outcome: "held" }],
      [{ cycleId: ids.cycle, outcome: "mystery" }],
      [{ cycleId: "nope", outcome: "opened" }],
      [{ extra: 1, cycleId: ids.cycle, outcome: "opened" }],
      [],
    ]) {
      await expect(
        worker(executorReturning(rows)).openNextAutonomousSourcingPersonaCycle(
          command,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    for (const broken of [
      { trigger: "manual" as const },
      { trigger: "switch_on" as const },
      { requestedByMemberId: ids.member },
      { roleId: "nope" },
      { briefId: "nope" },
      { requestKey: "nope" },
      { correlationId: "nope" },
    ]) {
      const execute = executorReturning([]);
      await expect(
        worker(execute).openNextAutonomousSourcingPersonaCycle({
          ...command,
          ...broken,
        }),
      ).rejects.toBeInstanceOf(RepositoryError);
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("the runtime guard", () => {
  it("serves the six web doors to the web runtime only", async () => {
    const calls = (database: ReturnType<typeof createDatabase>) => [
      () => database.pauseAutonomousSourcingByMember(memberCommand),
      () => database.resumeAutonomousSourcingV2(memberCommand),
      () => database.requestAutonomousSourcingExtraRound(memberCommand),
      () =>
        database.updateRoleWeeklyApprovalTarget({
          ...actor,
          correlationId: ids.correlation,
          expectedTarget: 3,
          roleId: ids.role,
          target: 4,
        }),
      () => database.loadAutonomousSourcingRoleSummary(actor, ids.role),
      () => database.loadAutonomousSourcingWeekRule(actor),
    ];
    const workerDatabase = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    for (const call of calls(workerDatabase)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
    await workerDatabase.close();

    const webDatabase = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    prisma.query.mockResolvedValue([
      { lockVersion: 5, outcome: "paused", wasReplayed: false },
    ]);
    await expect(calls(webDatabase)[0]!()).resolves.toEqual({
      lockVersion: 5,
      outcome: "paused",
      wasReplayed: false,
    });
    prisma.query.mockResolvedValue([{ outcome: "updated" }]);
    await expect(calls(webDatabase)[3]!()).resolves.toEqual({
      outcome: "updated",
    });
    prisma.query.mockResolvedValue([{ outcome: "loaded", timeZone: "UTC" }]);
    await expect(calls(webDatabase)[5]!()).resolves.toEqual({
      outcome: "loaded",
      timeZone: "UTC",
    });
    await expect(
      webDatabase.listAutonomousSourcingPersonaRolesToAdvance(10),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await webDatabase.close();
    await expect(calls(webDatabase)[0]!()).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
  });

  it("serves the three worker doors to the worker runtime only", async () => {
    const calls = (database: ReturnType<typeof createDatabase>) => [
      () => database.listAutonomousSourcingPersonaRolesToAdvance(10),
      () =>
        database.advanceAutonomousSourcingPersonaRole({
          correlationId: ids.correlation,
          roleId: ids.role,
        }),
      () =>
        database.openNextAutonomousSourcingPersonaCycle({
          briefId: ids.brief,
          correlationId: ids.correlation,
          requestKey: ids.key,
          requestedByMemberId: null,
          roleId: ids.role,
          trigger: "threshold",
        }),
    ];
    const webDatabase = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    for (const call of calls(webDatabase)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
    await webDatabase.close();

    const workerDatabase = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockResolvedValue([{ roleId: ids.role }]);
    await expect(calls(workerDatabase)[0]!()).resolves.toEqual([ids.role]);
    prisma.query.mockResolvedValue([
      { hold: null, outcome: "busy", startTrigger: null, state: null },
    ]);
    await expect(calls(workerDatabase)[1]!()).resolves.toEqual({
      hold: null,
      outcome: "busy",
      startTrigger: null,
      state: null,
    });
    prisma.query.mockResolvedValue([{ cycleId: null, outcome: "held" }]);
    await expect(calls(workerDatabase)[2]!()).resolves.toEqual({
      outcome: "held",
    });
    await expect(
      workerDatabase.loadAutonomousSourcingWeekRule(actor),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await workerDatabase.close();
    await expect(calls(workerDatabase)[1]!()).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
  });
});
