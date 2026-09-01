import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createRoleIntakeRepository,
  type RoleIntakeQueryExecutor,
} from "../src/role-intake-repository.js";

const actorMemberId = "11111111-1111-4111-8111-111111111111";
const actorAuthUserId = "22222222-2222-4222-8222-222222222222";
const companyId = "33333333-3333-4333-8333-333333333333";
const roleId = "44444444-4444-4444-8444-444444444444";
const roleBrainId = "55555555-5555-4555-8555-555555555555";
const jobDescriptionVersionId = "66666666-6666-4666-8666-666666666666";
const idempotencyKey = "77777777-7777-4777-8777-777777777777";
const correlationId = "88888888-8888-4888-8888-888888888888";
const safeDatabaseError = "The runtime database is unavailable.";

const command = Object.freeze({
  actorAuthUserId,
  actorMemberId,
  companyId,
  correlationId,
  hiringManagerEmail: "manager@example.com",
  hiringManagerName: "Ari Manager",
  idempotencyKey,
  pastedJobDescription: "Build the first sales team.",
  schedulingUrl: "https://cal.com/ari/interview",
  title: "Founding Account Executive",
  weeklyApprovalTarget: 3,
});

const createdRow = Object.freeze({
  companyId,
  jobDescriptionVersionId,
  outcome: "created",
  roleBrainId,
  roleId,
  wasReplayed: false,
});

describe("Role intake database repository", () => {
  let execute: ReturnType<typeof vi.fn<RoleIntakeQueryExecutor>>;

  beforeEach(() => {
    execute = vi.fn<RoleIntakeQueryExecutor>();
  });

  function repository() {
    return createRoleIntakeRepository(
      execute,
      () => new Error(safeDatabaseError),
    );
  }

  it("calls only the protected command and maps a created Draft", async () => {
    execute.mockResolvedValue([createdRow]);

    await expect(repository().createDraftRole(command)).resolves.toEqual({
      outcome: "created",
      role: {
        companyId,
        jobDescriptionVersionId,
        roleBrainId,
        roleId,
      },
    });

    const [query, ...values] = execute.mock.calls[0] ?? [];
    const sql = query?.join("?");
    expect(sql).toContain("private.create_role_draft(");
    expect(sql).toContain("?::pg_catalog.int2");
    expect(sql).not.toContain("pg_catalog.smallint");
    expect(sql).not.toContain("insert into");
    expect(values).toEqual([
      actorMemberId,
      actorAuthUserId,
      companyId,
      command.title,
      command.hiringManagerName,
      command.hiringManagerEmail,
      command.pastedJobDescription,
      command.schedulingUrl,
      3,
      idempotencyKey,
      correlationId,
    ]);
  });

  it("preserves null optional values and requires a null JD result", async () => {
    const minimal = Object.freeze({
      ...command,
      hiringManagerEmail: null,
      hiringManagerName: null,
      pastedJobDescription: null,
      schedulingUrl: null,
    });
    execute.mockResolvedValue([
      { ...createdRow, jobDescriptionVersionId: null },
    ]);

    await expect(repository().createDraftRole(minimal)).resolves.toMatchObject({
      role: { jobDescriptionVersionId: null },
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      actorMemberId,
      actorAuthUserId,
      companyId,
      command.title,
      null,
      null,
      null,
      null,
      3,
      idempotencyKey,
      correlationId,
    ]);
  });

  it("maps a replay only when its replay marker and persisted IDs agree", async () => {
    execute.mockResolvedValue([
      { ...createdRow, outcome: "replayed", wasReplayed: true },
    ]);

    await expect(repository().createDraftRole(command)).resolves.toEqual({
      outcome: "replayed",
      role: {
        companyId,
        jobDescriptionVersionId,
        roleBrainId,
        roleId,
      },
    });
  });

  it.each([
    "actor_forbidden",
    "company_inactive",
    "company_not_found",
    "idempotency_conflict",
    "invalid_request",
  ] as const)("maps the %s sentinel without leaking IDs", async (outcome) => {
    execute.mockResolvedValue([
      {
        companyId: null,
        jobDescriptionVersionId: null,
        outcome,
        roleBrainId: null,
        roleId: null,
        wasReplayed: false,
      },
    ]);

    await expect(repository().createDraftRole(command)).resolves.toEqual({
      outcome,
    });
  });

  it.each([
    { ...createdRow, companyId: "99999999-9999-4999-8999-999999999999" },
    { ...createdRow, jobDescriptionVersionId: null },
    { ...createdRow, roleBrainId: "not-a-uuid" },
    { ...createdRow, wasReplayed: true },
    { ...createdRow, extra: "field" },
    { ...createdRow, outcome: "unknown" },
    {
      ...createdRow,
      companyId: null,
      jobDescriptionVersionId: null,
      outcome: "company_not_found",
      roleBrainId: null,
      roleId: roleId,
      wasReplayed: false,
    },
  ])("fails closed on malformed protected-command output", async (row) => {
    execute.mockResolvedValue([row]);

    await expect(repository().createDraftRole(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it.each([
    { ...command, actorMemberId: "NOT-A-UUID" },
    { ...command, title: "  Not canonical  " },
    { ...command, hiringManagerEmail: "MANAGER@example.com" },
    { ...command, schedulingUrl: "https://cal.com" },
    { ...command, weeklyApprovalTarget: 51 },
  ])("rejects a non-canonical command before querying", async (invalid) => {
    await expect(repository().createDraftRole(invalid)).rejects.toThrow(
      safeDatabaseError,
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("sanitizes driver failures", async () => {
    execute.mockRejectedValue(new Error("driver leaked manager@example.com"));

    await expect(repository().createDraftRole(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});
