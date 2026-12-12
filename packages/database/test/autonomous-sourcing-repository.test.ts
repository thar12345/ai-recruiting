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

import type { SetAutonomousSourcingCommand } from "@provena/application";
import {
  createAutonomousSourcingRepository,
  type AutonomousSourcingQueryExecutor,
} from "../src/autonomous-sourcing-repository.js";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  company: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  correlation: "44444444-4444-4444-8444-444444444444",
  key: "33333333-3333-4333-8333-333333333333",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  policy: "a5000000-0000-4000-8000-000000000001",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  secondRole: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };

const policyJson = {
  companiesPerCycle: 15,
  cycleCapMicroUsd: 75_000_000,
  monthlyRoleCapMicroUsd: 500_000_000,
  policyVersionId: ids.policy,
  profilesPerCompany: 50,
  versionNumber: 1,
};
const idleRole = {
  companyId: ids.company,
  companyName: "Alpha Co",
  enabled: false,
  enabledChangedAt: null,
  lockVersion: 0,
  pauseReason: null,
  readiness: "ready",
  roleId: ids.role,
  roleTitle: "Staff Engineer",
};
const onRole = {
  ...idleRole,
  enabled: true,
  enabledChangedAt: "2026-11-19T17:00:00.123456+00:00",
  lockVersion: 3,
  roleId: ids.secondRole,
  roleTitle: "Designer",
};
const loaded = {
  outcome: "loaded",
  policyJson,
  rolesJson: [idleRole, onRole],
  truncated: false,
};
const forbidden = {
  outcome: "actor_forbidden",
  policyJson: null,
  rolesJson: null,
  truncated: null,
};

const command: SetAutonomousSourcingCommand = {
  ...actor,
  correlationId: ids.correlation,
  enabled: true,
  expectedLockVersion: 0n,
  idempotencyKey: ids.key,
  roleId: ids.role,
};
const enabledRow = {
  enabled: true,
  lockVersion: 1n,
  outcome: "enabled",
  wasReplayed: false,
};

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

describe("autonomous sourcing home", () => {
  it("reads the policy and the Roles with their switch and readiness", async () => {
    const { execute, port } = repository([loaded]);

    expect(await port.loadAutonomousSourcingHome(actor)).toEqual({
      home: {
        policy: policyJson,
        roles: [
          { ...idleRole, lockVersion: 0n },
          {
            ...onRole,
            enabledChangedAt: new Date("2026-11-19T17:00:00.123Z"),
            lockVersion: 3n,
          },
        ],
        truncated: false,
      },
      outcome: "loaded",
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.member, ids.user]);
    expect(
      (execute.mock.calls[0]![0] as readonly string[]).join("?"),
    ).toContain("private.load_autonomous_sourcing_home_v2(");
  });

  it("reads an empty list and a truncated one", async () => {
    expect(
      await repository([
        { ...loaded, rolesJson: [], truncated: true },
      ]).port.loadAutonomousSourcingHome(actor),
    ).toMatchObject({ home: { roles: [], truncated: true } });
  });

  it("reads every closed pause reason and readiness", async () => {
    const roles = [
      "queue_full",
      "targets_exhausted",
      "low_approval",
      "monthly_cap_reached",
      "role_inactive",
      "role_brain_not_approved",
    ].map((pauseReason, index) => ({
      ...onRole,
      pauseReason,
      roleId: `00000000-0000-4000-8000-00000000000${index}`,
    }));
    const { port } = repository([{ ...loaded, rolesJson: roles }]);

    const result = await port.loadAutonomousSourcingHome(actor);

    expect(result.outcome === "loaded" && result.home.roles).toHaveLength(6);
    for (const readiness of [
      "role_brain_not_approved",
      "company_brain_missing",
      "seniority_band_missing",
    ]) {
      await expect(
        repository([
          { ...loaded, rolesJson: [{ ...idleRole, readiness }] },
        ]).port.loadAutonomousSourcingHome(actor),
      ).resolves.toMatchObject({ outcome: "loaded" });
    }
  });

  it("returns the actor_forbidden refusal without a home", async () => {
    expect(
      await repository([forbidden]).port.loadAutonomousSourcingHome(actor),
    ).toEqual({ outcome: "actor_forbidden" });
  });

  it("rejects extra or missing keys, unknown values and shapes the door cannot produce", async () => {
    const withoutPolicy = Object.fromEntries(
      Object.entries(loaded).filter(([key]) => key !== "policyJson"),
    );
    const withoutReadiness = Object.fromEntries(
      Object.entries(idleRole).filter(([key]) => key !== "readiness"),
    );
    const rolesWith = (role: unknown) => ({ ...loaded, rolesJson: [role] });
    for (const rows of [
      [{ ...loaded, extra: true }],
      [withoutPolicy],
      [{ ...loaded, outcome: "surprise" }],
      [{ ...loaded, policyJson: { ...policyJson, extra: true } }],
      [{ ...loaded, policyJson: { ...policyJson, versionNumber: 0 } }],
      [{ ...loaded, policyJson: { ...policyJson, cycleCapMicroUsd: "75" } }],
      [{ ...loaded, policyJson: { ...policyJson, policyVersionId: "nope" } }],
      [{ ...loaded, policyJson: null }],
      [{ ...loaded, rolesJson: null }],
      [{ ...loaded, rolesJson: "[]" }],
      [{ ...loaded, truncated: null }],
      [{ ...loaded, truncated: "false" }],
      [rolesWith({ ...idleRole, extra: true })],
      [rolesWith(withoutReadiness)],
      [rolesWith({ ...idleRole, readiness: "surprise" })],
      [rolesWith({ ...idleRole, pauseReason: "surprise" })],
      [rolesWith({ ...idleRole, lockVersion: -1 })],
      [rolesWith({ ...idleRole, lockVersion: 1.5 })],
      [rolesWith({ ...idleRole, lockVersion: "0" })],
      [rolesWith({ ...idleRole, enabled: "no" })],
      [rolesWith({ ...idleRole, roleTitle: "" })],
      [rolesWith({ ...idleRole, companyName: 3 })],
      [rolesWith({ ...idleRole, roleId: "nope" })],
      [
        rolesWith({
          ...idleRole,
          enabledChangedAt: "yesterday",
          lockVersion: 1,
        }),
      ],
      [rolesWith({ ...idleRole, enabledChangedAt: "2026-11-19T17:00:00Z" })],
      [rolesWith({ ...onRole, enabledChangedAt: null })],
      [rolesWith({ ...idleRole, pauseReason: "queue_full" })],
      [{ ...loaded, rolesJson: [idleRole, idleRole] }],
      [
        {
          ...loaded,
          rolesJson: Array.from({ length: 501 }, (_, index) => ({
            ...idleRole,
            roleId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          })),
        },
      ],
      [{ ...forbidden, policyJson }],
      [{ ...forbidden, truncated: false }],
      [loaded, loaded],
      [],
    ]) {
      await expect(
        repository(rows).port.loadAutonomousSourcingHome(actor),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses an actor that is not a UUID before it reaches the database", async () => {
    const { execute, port } = repository([loaded]);

    await expect(
      port.loadAutonomousSourcingHome({ ...actor, actorMemberId: "nope" }),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.loadAutonomousSourcingHome({ ...actor, actorAuthUserId: "nope" }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("reports a database fault as the adapter's error", async () => {
    const execute = vi
      .fn<AutonomousSourcingQueryExecutor>()
      .mockRejectedValue(new Error("connection lost"));
    const port = createAutonomousSourcingRepository(
      execute,
      () => new Error("database unavailable"),
    );

    await expect(port.loadAutonomousSourcingHome(actor)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("autonomous sourcing switch", () => {
  it("passes every operand in order and returns the written state", async () => {
    const { execute, port } = repository([enabledRow]);

    expect(await port.setAutonomousSourcing(command)).toEqual({
      enabled: true,
      lockVersion: 1n,
      outcome: "enabled",
      wasReplayed: false,
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      true,
      0n,
      ids.key,
      ids.correlation,
    ]);
  });

  it("sends identifiers in lowercase and accepts a numeric lock version", async () => {
    const { execute, port } = repository([{ ...enabledRow, lockVersion: 1 }]);

    expect(
      await port.setAutonomousSourcing({
        ...command,
        roleId: ids.role.toUpperCase(),
      }),
    ).toMatchObject({ lockVersion: 1n });
    expect(execute.mock.calls[0]!.slice(1)[2]).toBe(ids.role);
  });

  it("returns switching off, an unchanged repeat and a replay", async () => {
    expect(
      await repository([
        {
          enabled: false,
          lockVersion: 2n,
          outcome: "disabled",
          wasReplayed: false,
        },
      ]).port.setAutonomousSourcing({ ...command, enabled: false }),
    ).toEqual({
      enabled: false,
      lockVersion: 2n,
      outcome: "disabled",
      wasReplayed: false,
    });
    expect(
      await repository([
        {
          enabled: true,
          lockVersion: 1n,
          outcome: "unchanged",
          wasReplayed: false,
        },
      ]).port.setAutonomousSourcing(command),
    ).toMatchObject({ outcome: "unchanged", wasReplayed: false });
    expect(
      await repository([
        {
          enabled: true,
          lockVersion: 1n,
          outcome: "replayed",
          wasReplayed: true,
        },
      ]).port.setAutonomousSourcing(command),
    ).toMatchObject({ outcome: "replayed", wasReplayed: true });
  });

  it.each([
    "role_inactive",
    "role_brain_not_approved",
    "company_brain_missing",
    "seniority_band_missing",
    "state_conflict",
    "idempotency_conflict",
  ])(
    "returns the %s refusal with the Role's current state",
    async (outcome) => {
      expect(
        await repository([
          { enabled: false, lockVersion: 0n, outcome, wasReplayed: false },
        ]).port.setAutonomousSourcing(command),
      ).toEqual({
        enabled: false,
        lockVersion: 0n,
        outcome,
        wasReplayed: false,
      });
    },
  );

  it.each(["actor_forbidden", "invalid_request", "role_not_found"])(
    "returns the %s refusal with no Role state",
    async (outcome) => {
      expect(
        await repository([
          { enabled: null, lockVersion: null, outcome, wasReplayed: false },
        ]).port.setAutonomousSourcing(command),
      ).toEqual({
        enabled: null,
        lockVersion: null,
        outcome,
        wasReplayed: false,
      });
    },
  );

  it("rejects extra or missing keys, unknown outcomes and contradictory rows", async () => {
    const withoutReplay = Object.fromEntries(
      Object.entries(enabledRow).filter(([key]) => key !== "wasReplayed"),
    );
    for (const row of [
      { ...enabledRow, extra: true },
      withoutReplay,
      { ...enabledRow, outcome: "surprise" },
      { ...enabledRow, outcome: "disabled" },
      { ...enabledRow, enabled: false },
      { ...enabledRow, enabled: null },
      { ...enabledRow, lockVersion: null },
      { ...enabledRow, lockVersion: -1n },
      { ...enabledRow, lockVersion: "1" },
      { ...enabledRow, wasReplayed: true },
      { ...enabledRow, outcome: "replayed", wasReplayed: false },
      { ...enabledRow, outcome: "actor_forbidden" },
      { ...enabledRow, outcome: "role_not_found", enabled: null },
      {
        enabled: null,
        lockVersion: null,
        outcome: "actor_forbidden",
        wasReplayed: true,
      },
    ]) {
      await expect(
        repository([row]).port.setAutonomousSourcing(command),
      ).rejects.toThrow("database unavailable");
    }
    for (const rows of [[enabledRow, enabledRow], []]) {
      await expect(
        repository(rows).port.setAutonomousSourcing(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a malformed command before it reaches the database", async () => {
    for (const bad of [
      { ...command, actorMemberId: "nope" },
      { ...command, actorAuthUserId: "nope" },
      { ...command, roleId: "nope" },
      { ...command, idempotencyKey: "nope" },
      { ...command, correlationId: "nope" },
      { ...command, expectedLockVersion: -1n },
      { ...command, expectedLockVersion: 1 as unknown as bigint },
      { ...command, enabled: "true" as unknown as boolean },
    ]) {
      const { execute, port } = repository([enabledRow]);

      await expect(port.setAutonomousSourcing(bad)).rejects.toThrow(
        "database unavailable",
      );
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("reports a database fault as the adapter's error", async () => {
    const execute = vi
      .fn<AutonomousSourcingQueryExecutor>()
      .mockRejectedValue(new Error("connection lost"));
    const port = createAutonomousSourcingRepository(
      execute,
      () => new Error("database unavailable"),
    );

    await expect(port.setAutonomousSourcing(command)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("autonomous sourcing runtime authority", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps both doors unavailable to workers, readiness handles and closed handles", async () => {
    const url =
      "postgresql://provena_web_login:synthetic@127.0.0.1:55922/postgres?sslmode=disable";
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.loadAutonomousSourcingHome(actor),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.setAutonomousSourcing(command),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    const web = createDatabase(url, { runtime: "web" });
    await web.close();
    await expect(web.loadAutonomousSourcingHome(actor)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await expect(web.setAutonomousSourcing(command)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
