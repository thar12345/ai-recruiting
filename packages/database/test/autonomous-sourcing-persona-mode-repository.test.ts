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
  MoveAutonomousSourcingToRolePersonasCommand,
  MoveAutonomousSourcingToRolePersonasOutcome,
} from "@provena/application";
import { autonomousSourcingPersonaModeMoveOutcomes } from "@provena/domain";

import {
  createAutonomousSourcingPersonaModeRepository,
  type AutonomousSourcingPersonaModeQueryExecutor,
} from "../src/autonomous-sourcing/persona-mode-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  other: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  key: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  correlation: "ffffffff-ffff-4fff-8fff-ffffffffffff",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const command: MoveAutonomousSourcingToRolePersonasCommand = {
  ...actor,
  correlationId: ids.correlation,
  expectedLockVersion: BigInt(0),
  idempotencyKey: ids.key,
  roleId: ids.role,
};

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingPersonaModeQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingPersonaModeRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

const moveRow = (overrides: Record<string, unknown> = {}) => ({
  lockVersion: BigInt(1),
  outcome: "moved",
  personaMode: "role_personas",
  wasReplayed: false,
  ...overrides,
});
const moveRefused = (rows: unknown, given = command) =>
  expect(
    repository(rows).port.moveAutonomousSourcingToRolePersonas(given),
  ).rejects.toThrow("database unavailable");
const readRefused = (rows: unknown, roleIds: readonly string[] = [ids.role]) =>
  expect(
    repository(rows).port.loadAutonomousSourcingPersonaModes(actor, roleIds),
  ).rejects.toThrow("database unavailable");

describe("moveAutonomousSourcingToRolePersonas", () => {
  it("sends the command in lowercase as the door's six arguments and reads a move", async () => {
    const { execute, port } = repository([moveRow()]);
    const result = await port.moveAutonomousSourcingToRolePersonas({
      actorAuthUserId: ids.user.toUpperCase(),
      actorMemberId: ids.member.toUpperCase(),
      correlationId: ids.correlation.toUpperCase(),
      expectedLockVersion: BigInt(3),
      idempotencyKey: ids.key.toUpperCase(),
      roleId: ids.role.toUpperCase(),
    });

    expect(result).toEqual({
      lockVersion: BigInt(1),
      outcome: "moved",
      personaMode: "role_personas",
      wasReplayed: false,
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      BigInt(3),
      ids.key,
      ids.correlation,
    ]);
  });

  it("reads every outcome the domain names, each with the state it must carry", async () => {
    const carried: Record<string, Record<string, unknown>> = {
      actor_forbidden: { lockVersion: null, personaMode: null },
      cycle_active: { personaMode: "per_company" },
      idempotency_conflict: { personaMode: "role_personas" },
      invalid_request: { lockVersion: null, personaMode: null },
      moved: {},
      replayed: { wasReplayed: true },
      role_not_found: { lockVersion: null, personaMode: null },
      state_conflict: { personaMode: "per_company" },
      target_list_build_active: { personaMode: "per_company" },
      unchanged: {},
    };
    expect(Object.keys(carried).sort()).toEqual(
      [...autonomousSourcingPersonaModeMoveOutcomes].sort(),
    );
    for (const outcome of autonomousSourcingPersonaModeMoveOutcomes) {
      const result = await repository([
        moveRow({ ...carried[outcome], outcome }),
      ]).port.moveAutonomousSourcingToRolePersonas(command);
      expect(result.outcome).toBe(outcome);
    }
  });

  it("refuses an outcome outside the list and a result that is not one row of four columns", async () => {
    await moveRefused([moveRow({ outcome: "feature_disabled" })]);
    await moveRefused([moveRow({ outcome: "done" })]);
    await moveRefused([]);
    await moveRefused([moveRow(), moveRow()]);
    await moveRefused([{ ...moveRow(), extra: 1 }]);
    await moveRefused([{ outcome: "moved" }]);
    await moveRefused(null);
  });

  it("refuses a state that does not fit the outcome", async () => {
    // A refusal decided before the Role is read carries no state.
    await moveRefused([moveRow({ outcome: "actor_forbidden" })]);
    await moveRefused([
      moveRow({ outcome: "role_not_found", personaMode: null }),
    ]);
    // Every other outcome carries both.
    await moveRefused([moveRow({ personaMode: null })]);
    await moveRefused([moveRow({ lockVersion: null })]);
    // A move reports the mode it wrote, at a lock version above 0.
    await moveRefused([moveRow({ personaMode: "per_company" })]);
    await moveRefused([moveRow({ lockVersion: BigInt(0) })]);
    await moveRefused([
      moveRow({ outcome: "unchanged", personaMode: "per_company" }),
    ]);
    await moveRefused([
      moveRow({
        outcome: "replayed",
        personaMode: "per_company",
        wasReplayed: true,
      }),
    ]);
    // A refusal reports the Role as it still is.
    for (const outcome of [
      "cycle_active",
      "target_list_build_active",
      "state_conflict",
    ]) {
      await moveRefused([moveRow({ outcome, personaMode: "role_personas" })]);
    }
    // A replay says so, and nothing else does.
    await moveRefused([moveRow({ outcome: "replayed" })]);
    await moveRefused([moveRow({ wasReplayed: true })]);
    await moveRefused([moveRow({ personaMode: "both" })]);
  });

  it("reads a lock version sent as a number and refuses a negative or fractional one", async () => {
    expect(
      await repository([
        moveRow({ lockVersion: 4 }),
      ]).port.moveAutonomousSourcingToRolePersonas(command),
    ).toMatchObject({ lockVersion: BigInt(4) });
    await moveRefused([moveRow({ lockVersion: -1 })]);
    await moveRefused([moveRow({ lockVersion: 1.5 })]);
    await moveRefused([moveRow({ lockVersion: "1" })]);
  });

  it("refuses a malformed command before any query", async () => {
    const { execute, port } = repository([moveRow()]);
    for (const bad of [
      { ...command, roleId: "not-a-uuid" },
      { ...command, actorMemberId: "" },
      { ...command, actorAuthUserId: "x" },
      { ...command, idempotencyKey: "x" },
      { ...command, correlationId: "x" },
      { ...command, expectedLockVersion: BigInt(-1) },
      { ...command, expectedLockVersion: 0 as unknown as bigint },
    ]) {
      await expect(
        port.moveAutonomousSourcingToRolePersonas(bad),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("turns a failed query into the runtime error and leaks nothing", async () => {
    const execute = vi
      .fn<AutonomousSourcingPersonaModeQueryExecutor>()
      .mockRejectedValue(new Error("connection to 10.0.0.1 refused"));
    const port = createAutonomousSourcingPersonaModeRepository(
      execute,
      () => new RuntimeDatabaseError(),
    );
    await expect(
      port.moveAutonomousSourcingToRolePersonas(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      port.moveAutonomousSourcingToRolePersonas(command),
    ).rejects.not.toThrow(/10\.0\.0\.1/u);
  });

  it("names no outcome the application does not", () => {
    const outcomes: readonly MoveAutonomousSourcingToRolePersonasOutcome[] = [
      ...autonomousSourcingPersonaModeMoveOutcomes,
      "feature_disabled",
    ];
    expect(outcomes).toHaveLength(11);
  });
});

describe("loadAutonomousSourcingPersonaModes", () => {
  it("sends the actor and the Roles in lowercase and reads each mode into a map", async () => {
    const { execute, port } = repository([
      {
        modesJson: [
          { personaMode: "role_personas", roleId: ids.role },
          { personaMode: "per_company", roleId: ids.other },
        ],
        outcome: "loaded",
      },
    ]);
    const result = await port.loadAutonomousSourcingPersonaModes(
      {
        actorAuthUserId: ids.user.toUpperCase(),
        actorMemberId: ids.member.toUpperCase(),
      },
      [ids.role.toUpperCase(), ids.other],
    );

    expect(result).toEqual({
      modes: new Map([
        [ids.role, "role_personas"],
        [ids.other, "per_company"],
      ]),
      outcome: "loaded",
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      [ids.role, ids.other],
    ]);
  });

  it("reads an empty list as an empty map", async () => {
    expect(
      await repository([
        { modesJson: [], outcome: "loaded" },
      ]).port.loadAutonomousSourcingPersonaModes(actor, []),
    ).toEqual({ modes: new Map(), outcome: "loaded" });
  });

  it("answers a refused actor or request without modes and refuses one that carries them", async () => {
    for (const outcome of ["actor_forbidden", "invalid_request"] as const) {
      expect(
        await repository([
          { modesJson: null, outcome },
        ]).port.loadAutonomousSourcingPersonaModes(actor, [ids.role]),
      ).toEqual({ outcome });
      await readRefused([{ modesJson: [], outcome }]);
    }
  });

  it("refuses a result that is not exactly what was asked for", async () => {
    await readRefused([]);
    await readRefused([{ modesJson: [], outcome: "loaded" }, {}]);
    await readRefused([{ modesJson: [], outcome: "other" }]);
    await readRefused([{ modesJson: null, outcome: "loaded" }]);
    await readRefused([{ extra: 1, modesJson: [], outcome: "loaded" }]);
    await readRefused([
      {
        modesJson: [{ extra: 1, personaMode: "per_company", roleId: ids.role }],
        outcome: "loaded",
      },
    ]);
    await readRefused([
      {
        modesJson: [{ personaMode: "both", roleId: ids.role }],
        outcome: "loaded",
      },
    ]);
    await readRefused([
      {
        modesJson: [{ personaMode: "per_company", roleId: "not-a-uuid" }],
        outcome: "loaded",
      },
    ]);
    // A Role that was not listed, and one listed twice in the answer.
    await readRefused([
      {
        modesJson: [{ personaMode: "per_company", roleId: ids.other }],
        outcome: "loaded",
      },
    ]);
    await readRefused([
      {
        modesJson: [
          { personaMode: "per_company", roleId: ids.role },
          { personaMode: "per_company", roleId: ids.role },
        ],
        outcome: "loaded",
      },
    ]);
  });

  it("refuses a malformed actor or Role id before any query", async () => {
    const { execute, port } = repository([]);
    await expect(
      port.loadAutonomousSourcingPersonaModes(
        { ...actor, actorMemberId: "x" },
        [ids.role],
      ),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.loadAutonomousSourcingPersonaModes(actor, [ids.role, "x"]),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("persona mode runtime guard", () => {
  beforeEach(() => {
    prisma.disconnect.mockClear();
    prisma.query.mockReset();
  });

  it("serves the web runtime only and not a closed database", async () => {
    prisma.query.mockResolvedValue([moveRow()]);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.moveAutonomousSourcingToRolePersonas(command),
    ).resolves.toMatchObject({ outcome: "moved" });
    prisma.query.mockResolvedValue([{ modesJson: [], outcome: "loaded" }]);
    await expect(
      web.loadAutonomousSourcingPersonaModes(actor, []),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await web.close();
    await expect(
      web.moveAutonomousSourcingToRolePersonas(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.loadAutonomousSourcingPersonaModes(actor, []),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockClear();
    await expect(
      worker.moveAutonomousSourcingToRolePersonas(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.loadAutonomousSourcingPersonaModes(actor, [ids.role]),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    await worker.close();
  });
});
