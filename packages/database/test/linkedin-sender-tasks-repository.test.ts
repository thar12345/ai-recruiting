import { describe, expect, it, vi } from "vitest";
import { createLinkedInSenderTasksRepository } from "../src/linkedin-sender-tasks-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorMemberId: id(1), actorAuthUserId: id(2) };
const safe = () => new Error("safe LinkedIn task database failure");

function setup(result: unknown) {
  const execute = vi.fn<
    (
      query: TemplateStringsArray,
      ...values: readonly unknown[]
    ) => Promise<unknown>
  >(async () => [{ result }]);
  return {
    execute,
    port: createLinkedInSenderTasksRepository(execute, safe),
    sql: () => execute.mock.calls[0]?.[0].join("?") ?? "",
    values: () => execute.mock.calls[0]?.slice(1),
  };
}
const command = {
  ...actor,
  taskId: id(3),
  idempotencyKey: id(4),
  correlationId: id(5),
};
const ownerCommand = {
  incidentId: id(6),
  targetMemberId: id(7),
  expectedOwnerLockVersion: 2,
  idempotencyKey: id(4),
  correlationId: id(5),
};

describe("LinkedIn sender tasks repository", () => {
  it("reads tasks and counts through their own doors with the Member pair", async () => {
    const list = setup({
      outcome: "loaded",
      generatedAt: "2026-11-22T12:00:00Z",
      rows: [],
      truncated: false,
    });
    await expect(
      list.port.loadLinkedInSenderTasks({ ...actor, limit: 100 }),
    ).resolves.toMatchObject({ outcome: "loaded", rows: [] });
    expect(list.sql()).toContain("private.load_linkedin_sender_tasks(");
    expect(list.sql()).not.toContain("load_operator_tasks");
    expect(list.values()).toEqual([id(1), id(2), 100]);

    const count = setup({ outcome: "loaded", count: 3 });
    await expect(
      count.port.countOpenLinkedInSenderTasks(actor),
    ).resolves.toEqual({ outcome: "loaded", count: 3 });
    expect(count.sql()).toContain("private.count_open_linkedin_sender_tasks(");
    expect(count.values()).toEqual([id(1), id(2)]);
  });

  it("refuses malformed input before SQL, since the doors raise on it", async () => {
    const { execute, port } = setup({ outcome: "loaded", count: 0 });
    await expect(
      port.loadLinkedInSenderTasks({ ...actor, limit: 101 }),
    ).rejects.toThrow("safe LinkedIn task database failure");
    await expect(
      port.dismissLinkedInSenderTask({ ...command, taskId: "nope" }),
    ).rejects.toThrow("safe LinkedIn task database failure");
    await expect(
      port.loadCompanyLinkedInSenderIncidents(actor, {
        companyId: id(8),
        roleId: id(9),
      } as unknown as { companyId: string }),
    ).rejects.toThrow("safe LinkedIn task database failure");
    await expect(
      port.changeLinkedInSenderIncidentOwner(actor, {
        ...ownerCommand,
        expectedOwnerLockVersion: -1,
      }),
    ).rejects.toThrow("safe LinkedIn task database failure");
    expect(execute).not.toHaveBeenCalled();
  });

  it("dismisses and restores the exact task and fails on a different answer", async () => {
    const dismiss = setup({ outcome: "dismissed", taskId: id(3) });
    await expect(
      dismiss.port.dismissLinkedInSenderTask(command),
    ).resolves.toEqual({ outcome: "dismissed", taskId: id(3) });
    expect(dismiss.sql()).toContain("private.dismiss_linkedin_sender_task(");
    expect(dismiss.values()).toEqual([id(1), id(2), id(3), id(4), id(5)]);

    const restore = setup({ outcome: "restored", taskId: id(9) });
    await expect(
      restore.port.restoreLinkedInSenderTask(command),
    ).rejects.toThrow("safe LinkedIn task database failure");
    expect(restore.sql()).toContain("private.restore_linkedin_sender_task(");

    const completed = setup({ outcome: "work_completed" });
    await expect(
      completed.port.restoreLinkedInSenderTask(command),
    ).resolves.toEqual({ outcome: "work_completed" });
  });

  it("loads Company and Role incidents for the scope asked for", async () => {
    const company = setup({
      outcome: "loaded",
      companyId: id(8),
      incidents: [],
      incidentsTruncated: false,
      eligibleMembers: [],
      eligibleMembersTruncated: false,
    });
    await expect(
      company.port.loadCompanyLinkedInSenderIncidents(actor, {
        companyId: id(8),
      }),
    ).resolves.toMatchObject({ outcome: "loaded", companyId: id(8) });
    expect(company.sql()).toContain(
      "private.load_company_linkedin_sender_incidents(",
    );
    expect(company.values()).toEqual([id(1), id(2), id(8)]);
    await expect(
      company.port.loadCompanyLinkedInSenderIncidents(actor, {
        companyId: id(9),
      }),
    ).rejects.toThrow("safe LinkedIn task database failure");

    const role = setup({
      outcome: "loaded",
      roleId: id(9),
      incident: null,
      incidentCount: 0,
    });
    await expect(
      role.port.loadRoleLinkedInSenderIncident(actor, { roleId: id(9) }),
    ).resolves.toEqual({
      outcome: "loaded",
      roleId: id(9),
      incident: null,
      incidentCount: 0,
    });
    expect(role.sql()).toContain("private.load_role_linkedin_sender_incident(");
    expect(role.values()).toEqual([id(1), id(2), id(9)]);
  });

  it("changes the owner of the exact incident with the lock version as bigint", async () => {
    const change = setup({
      outcome: "claimed",
      incidentId: id(6),
      ownerMemberId: id(7),
      ownerLockVersion: 3,
    });
    await expect(
      change.port.changeLinkedInSenderIncidentOwner(actor, ownerCommand),
    ).resolves.toEqual({
      outcome: "claimed",
      incidentId: id(6),
      ownerMemberId: id(7),
      ownerLockVersion: 3,
    });
    expect(change.sql()).toContain(
      "private.change_linkedin_sender_incident_owner(",
    );
    expect(change.sql()).toContain("::bigint");
    expect(change.values()).toEqual([
      id(1),
      id(2),
      id(6),
      id(7),
      2,
      id(4),
      id(5),
    ]);

    const other = setup({
      outcome: "reassigned",
      incidentId: id(9),
      ownerMemberId: id(7),
      ownerLockVersion: 3,
    });
    await expect(
      other.port.changeLinkedInSenderIncidentOwner(actor, ownerCommand),
    ).rejects.toThrow("safe LinkedIn task database failure");

    const unchanged = setup({
      outcome: "unchanged",
      incidentId: id(6),
      ownerMemberId: id(7),
      ownerLockVersion: 2,
    });
    await expect(
      unchanged.port.changeLinkedInSenderIncidentOwner(actor, ownerCommand),
    ).resolves.toEqual({
      outcome: "unchanged",
      incidentId: id(6),
      ownerMemberId: id(7),
      ownerLockVersion: 2,
    });
    const unchangedElsewhere = setup({
      outcome: "unchanged",
      incidentId: id(9),
      ownerMemberId: id(7),
      ownerLockVersion: 2,
    });
    await expect(
      unchangedElsewhere.port.changeLinkedInSenderIncidentOwner(
        actor,
        ownerCommand,
      ),
    ).rejects.toThrow("safe LinkedIn task database failure");

    const conflict = setup({
      outcome: "state_conflict",
      ownerMemberId: id(10),
      ownerLockVersion: 4,
    });
    await expect(
      conflict.port.changeLinkedInSenderIncidentOwner(actor, ownerCommand),
    ).resolves.toEqual({
      outcome: "state_conflict",
      ownerMemberId: id(10),
      ownerLockVersion: 4,
    });
  });

  it("hides a SQL failure or a drifted document behind the safe error", async () => {
    const drift = setup({ outcome: "loaded", count: 1, schemaVersion: 1 });
    await expect(
      drift.port.countOpenLinkedInSenderTasks(actor),
    ).rejects.toThrow("safe LinkedIn task database failure");
    const execute = vi.fn(async () => {
      throw new Error("relation secret detail");
    });
    const port = createLinkedInSenderTasksRepository(execute, safe);
    await expect(port.countOpenLinkedInSenderTasks(actor)).rejects.toThrow(
      "safe LinkedIn task database failure",
    );
  });
});
