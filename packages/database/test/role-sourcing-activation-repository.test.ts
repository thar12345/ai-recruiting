import { describe, expect, it, vi } from "vitest";

import type { ActivateRoleForSourcingCommand } from "@provena/application";
import {
  createRoleSourcingActivationRepository,
  type RoleSourcingActivationQueryExecutor,
} from "../src/role-sourcing-activation-repository.js";

const ids = {
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  company: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  brain: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  companyBrain: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  strategy: "11111111-1111-4111-8111-111111111111",
  version: "22222222-2222-4222-8222-222222222222",
  key: "33333333-3333-4333-8333-333333333333",
  correlation: "44444444-4444-4444-8444-444444444444",
};

const loaded = {
  outcome: "loaded",
  roleStatus: "draft",
  roleLockVersion: 7n,
  timeZone: "America/Toronto",
  companyId: ids.company,
  roleBrainVersionId: ids.brain,
  companyBrainVersionId: null,
  strategyId: ids.strategy,
  strategyVersionId: ids.version,
  strategyLockVersion: 9n,
  readiness: "ready",
};

const command: ActivateRoleForSourcingCommand = {
  actorAuthUserId: ids.user,
  actorMemberId: ids.member,
  roleId: ids.role,
  expectedRoleLockVersion: 7n,
  reviewedTimeZone: "America/Toronto",
  expectedCompanyId: ids.company,
  expectedRoleBrainVersionId: ids.brain,
  expectedCompanyBrainVersionId: null,
  expectedStrategyId: ids.strategy,
  expectedStrategyVersionId: ids.version,
  expectedStrategyLockVersion: 9n,
  idempotencyKey: ids.key,
  correlationId: ids.correlation,
};

function repository(rows: unknown) {
  const execute = vi
    .fn<RoleSourcingActivationQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createRoleSourcingActivationRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

describe("Role sourcing activation repository", () => {
  it("reads exact operands and permits a nullable Company Brain pointer", async () => {
    const { port, execute } = repository([loaded]);
    const result = await port.loadRoleSourcingActivation(
      {
        actorAuthUserId: ids.user,
        actorMemberId: ids.member,
      },
      ids.role,
      null,
    );
    expect(result).toMatchObject({
      outcome: "loaded",
      snapshot: {
        roleId: ids.role,
        roleLockVersion: 7n,
        companyBrainVersionId: null,
        readiness: "ready",
      },
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      null,
    ]);
  });

  it("passes every viewed fence in order without reloading it", async () => {
    const at = new Date("2026-09-23T12:00:00Z");
    const { port, execute } = repository([
      {
        outcome: "activated",
        roleId: ids.role,
        roleLockVersion: 8n,
        activatedAt: at,
      },
    ]);
    expect(await port.activateRoleForSourcing(command)).toEqual({
      outcome: "activated",
      roleId: ids.role,
      roleLockVersion: 8n,
      activatedAt: at,
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      7n,
      "America/Toronto",
      ids.company,
      ids.brain,
      null,
      ids.strategy,
      ids.version,
      9n,
      ids.key,
      ids.correlation,
    ]);
  });

  it("rejects extra or missing fields and unknown outcomes", async () => {
    for (const row of [
      { ...loaded, extra: true },
      Object.fromEntries(
        Object.entries(loaded).filter(([key]) => key !== "readiness"),
      ),
      { ...loaded, readiness: "surprise" },
    ]) {
      await expect(
        repository([row]).port.loadRoleSourcingActivation(
          {
            actorAuthUserId: ids.user,
            actorMemberId: ids.member,
          },
          ids.role,
          null,
        ),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("reads the named thread and refuses one that is not a UUID or not the Role's", async () => {
    const named = repository([loaded]);
    await named.port.loadRoleSourcingActivation(
      { actorAuthUserId: ids.user, actorMemberId: ids.member },
      ids.role,
      ids.strategy,
    );
    const [, ...values] = named.execute.mock.calls[0]!;
    expect(values[values.length - 1]).toBe(ids.strategy);

    const malformed = repository([]);
    expect(
      await malformed.port.loadRoleSourcingActivation(
        { actorAuthUserId: ids.user, actorMemberId: ids.member },
        ids.role,
        "nope",
      ),
    ).toEqual({ outcome: "thread_not_found" });
    expect(malformed.execute).not.toHaveBeenCalled();

    const foreign = repository([{ ...loaded, outcome: "thread_not_found" }]);
    expect(
      await foreign.port.loadRoleSourcingActivation(
        { actorAuthUserId: ids.user, actorMemberId: ids.member },
        ids.role,
        ids.strategy,
      ),
    ).toEqual({ outcome: "thread_not_found" });
  });

  it("rejects false success and malformed refusal rows", async () => {
    await expect(
      repository([
        {
          outcome: "activated",
          roleId: null,
          roleLockVersion: null,
          activatedAt: null,
        },
      ]).port.activateRoleForSourcing(command),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([
        {
          outcome: "unknown",
          roleId: null,
          roleLockVersion: null,
          activatedAt: null,
        },
      ]).port.activateRoleForSourcing(command),
    ).rejects.toThrow("database unavailable");
  });

  it("keeps nullable and non-null Company Brain operands distinct", async () => {
    const { port, execute } = repository([
      {
        outcome: "conflict",
        roleId: null,
        roleLockVersion: null,
        activatedAt: null,
      },
    ]);
    await port.activateRoleForSourcing({
      ...command,
      expectedCompanyBrainVersionId: ids.companyBrain,
    });
    expect(execute.mock.calls[0]![8]).toBe(ids.companyBrain);
  });
});
