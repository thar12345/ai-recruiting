import { describe, expect, it, vi } from "vitest";

import type { ActivateRoleCommand } from "@provena/application";
import {
  createRoleActivationRepository,
  type RoleActivationQueryExecutor,
} from "../src/role-activation-repository.js";

const ids = {
  brain: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  company: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  correlation: "44444444-4444-4444-8444-444444444444",
  key: "33333333-3333-4333-8333-333333333333",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };

const loaded = {
  companyId: ids.company,
  outcome: "loaded",
  readiness: "ready",
  roleBrainVersionId: ids.brain,
  roleLockVersion: 7n,
  roleStatus: "draft",
  timeZone: null,
};

const command: ActivateRoleCommand = {
  ...actor,
  correlationId: ids.correlation,
  expectedRoleBrainVersionId: ids.brain,
  expectedRoleLockVersion: 7n,
  idempotencyKey: ids.key,
  reviewedTimeZone: "America/Toronto",
  roleId: ids.role,
};

const refusal = {
  activatedAt: null,
  outcome: "conflict",
  roleId: null,
  roleLockVersion: null,
};

function repository(rows: unknown) {
  const execute = vi.fn<RoleActivationQueryExecutor>().mockResolvedValue(rows);
  return {
    execute,
    port: createRoleActivationRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

describe("Role activation repository", () => {
  it("reads the Role's readiness, lock and nullable time zone", async () => {
    const { execute, port } = repository([loaded]);

    expect(await port.loadRoleActivation(actor, ids.role)).toEqual({
      outcome: "loaded",
      snapshot: {
        companyId: ids.company,
        readiness: "ready",
        roleBrainVersionId: ids.brain,
        roleId: ids.role,
        roleLockVersion: 7n,
        roleStatus: "draft",
        timeZone: null,
      },
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
    ]);
  });

  it("reads a Role with no Role Brain and a stored zone", async () => {
    const { port } = repository([
      {
        ...loaded,
        readiness: "role_brain_not_approved",
        roleBrainVersionId: null,
        timeZone: "America/Toronto",
      },
    ]);

    expect(await port.loadRoleActivation(actor, ids.role)).toMatchObject({
      snapshot: { roleBrainVersionId: null, timeZone: "America/Toronto" },
    });
  });

  it.each(["actor_forbidden", "role_not_found"])(
    "returns the %s refusal without a snapshot",
    async (outcome) => {
      const { port } = repository([
        {
          companyId: null,
          outcome,
          readiness: null,
          roleBrainVersionId: null,
          roleLockVersion: null,
          roleStatus: null,
          timeZone: null,
        },
      ]);

      expect(await port.loadRoleActivation(actor, ids.role)).toEqual({
        outcome,
      });
    },
  );

  it("rejects extra or missing keys, unknown values and several rows", async () => {
    const withoutReadiness = Object.fromEntries(
      Object.entries(loaded).filter(([key]) => key !== "readiness"),
    );
    for (const rows of [
      [{ ...loaded, extra: true }],
      [withoutReadiness],
      [{ ...loaded, readiness: "surprise" }],
      [{ ...loaded, roleStatus: "surprise" }],
      [{ ...loaded, roleLockVersion: -1n }],
      [{ ...loaded, timeZone: "" }],
      [{ ...loaded, outcome: "surprise" }],
      [loaded, loaded],
      [],
    ]) {
      await expect(
        repository(rows).port.loadRoleActivation(actor, ids.role),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses an identifier that is not a UUID before it reaches the database", async () => {
    const { execute, port } = repository([loaded]);

    await expect(port.loadRoleActivation(actor, "nope")).rejects.toThrow(
      "database unavailable",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("passes every viewed operand in order", async () => {
    const at = new Date("2026-11-16T12:00:00Z");
    const { execute, port } = repository([
      {
        activatedAt: at,
        outcome: "activated",
        roleId: ids.role,
        roleLockVersion: 8n,
      },
    ]);

    expect(await port.activateRole(command)).toEqual({
      activatedAt: at,
      outcome: "activated",
      roleId: ids.role,
      roleLockVersion: 8n,
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      7n,
      "America/Toronto",
      ids.brain,
      ids.key,
      ids.correlation,
    ]);
  });

  it("returns a replay with the recorded activation", async () => {
    const at = new Date("2026-11-16T12:00:00Z");
    const { port } = repository([
      {
        activatedAt: at,
        outcome: "replayed",
        roleId: ids.role,
        roleLockVersion: 8n,
      },
    ]);

    expect(await port.activateRole(command)).toMatchObject({
      outcome: "replayed",
      roleLockVersion: 8n,
    });
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "role_not_found",
    "conflict",
    "role_inactive",
    "company_inactive",
    "time_zone_missing",
    "role_brain_not_approved",
  ])("returns the %s refusal with no activation", async (outcome) => {
    const { port } = repository([{ ...refusal, outcome }]);

    expect(await port.activateRole(command)).toEqual({ ...refusal, outcome });
  });

  it("rejects false success, a refusal that carries a result and unknown outcomes", async () => {
    for (const row of [
      { ...refusal, outcome: "activated" },
      { ...refusal, outcome: "replayed" },
      { ...refusal, outcome: "unknown" },
      { ...refusal, roleId: ids.role },
      { ...refusal, outcome: "activated", activatedAt: "yesterday" },
      { ...refusal, extra: true },
    ]) {
      await expect(
        repository([row]).port.activateRole(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a malformed command before it reaches the database", async () => {
    for (const bad of [
      { ...command, roleId: "nope" },
      { ...command, idempotencyKey: "nope" },
      { ...command, correlationId: "nope" },
      { ...command, expectedRoleBrainVersionId: "nope" },
      { ...command, reviewedTimeZone: "" },
      { ...command, reviewedTimeZone: "x".repeat(256) },
      { ...command, expectedRoleLockVersion: -1n },
    ]) {
      const { execute, port } = repository([refusal]);

      await expect(port.activateRole(bad)).rejects.toThrow(
        "database unavailable",
      );
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("reports a database fault as the adapter's error", async () => {
    const execute = vi
      .fn<RoleActivationQueryExecutor>()
      .mockRejectedValue(new Error("connection lost"));
    const port = createRoleActivationRepository(
      execute,
      () => new Error("database unavailable"),
    );

    await expect(port.activateRole(command)).rejects.toThrow(
      "database unavailable",
    );
  });
});
