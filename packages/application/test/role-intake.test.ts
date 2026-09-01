import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createDraftRole,
  type CreateDraftRoleCommand,
  type CreateDraftRolePortResult,
  type DraftRoleCreation,
  type RoleIntakePort,
} from "../src/index.js";

const actorAuthUserId = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
const actorMemberId = "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB";
const companyId = "CCCCCCCC-CCCC-4CCC-8CCC-CCCCCCCCCCCC";
const correlationId = "DDDDDDDD-DDDD-4DDD-8DDD-DDDDDDDDDDDD";
const idempotencyKey = "EEEEEEEE-EEEE-4EEE-8EEE-EEEEEEEEEEEE";

const role: DraftRoleCreation = Object.freeze({
  companyId: companyId.toLowerCase(),
  jobDescriptionVersionId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  roleBrainId: "11111111-1111-4111-8111-111111111111",
  roleId: "22222222-2222-4222-8222-222222222222",
});

function command(
  overrides: Partial<CreateDraftRoleCommand> = {},
): CreateDraftRoleCommand {
  return Object.freeze({
    actorAuthUserId,
    actorMemberId,
    companyId,
    correlationId,
    hiringManagerEmail: " Sarah.Chen@Example.COM ",
    hiringManagerName: " Sarah  Chen ",
    idempotencyKey,
    pastedJobDescription: " Build the team.\r\n\r\nOwn pipeline. ",
    schedulingUrl: " HTTPS://CAL.COM/sarah/intro ",
    title: "  Senior\nSDR  ",
    weeklyApprovalTarget: 3,
    ...overrides,
  });
}

describe("Create Draft Role application command", () => {
  let createDraftRolePort: ReturnType<
    typeof vi.fn<RoleIntakePort["createDraftRole"]>
  >;
  let port: RoleIntakePort;

  beforeEach(() => {
    createDraftRolePort = vi
      .fn<RoleIntakePort["createDraftRole"]>()
      .mockResolvedValue({ outcome: "created", role });
    port = Object.freeze({ createDraftRole: createDraftRolePort });
  });

  it("normalizes every value before asking the protected port to create the Draft", async () => {
    const result = await createDraftRole(port, command());

    expect(createDraftRolePort).toHaveBeenCalledWith({
      actorAuthUserId: actorAuthUserId.toLowerCase(),
      actorMemberId: actorMemberId.toLowerCase(),
      companyId: companyId.toLowerCase(),
      correlationId: correlationId.toLowerCase(),
      hiringManagerEmail: "sarah.chen@example.com",
      hiringManagerName: "Sarah Chen",
      idempotencyKey: idempotencyKey.toLowerCase(),
      pastedJobDescription: "Build the team.\n\nOwn pipeline.",
      schedulingUrl: "https://cal.com/sarah/intro",
      title: "Senior SDR",
      weeklyApprovalTarget: 3,
    });
    expect(result).toEqual({ ok: true, outcome: "created", role });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("passes blank optional fields as explicit nulls", async () => {
    await createDraftRole(
      port,
      command({
        hiringManagerEmail: " ",
        hiringManagerName: undefined,
        pastedJobDescription: "\n",
        schedulingUrl: null,
      }),
    );

    expect(createDraftRolePort).toHaveBeenCalledWith(
      expect.objectContaining({
        hiringManagerEmail: null,
        hiringManagerName: null,
        pastedJobDescription: null,
        schedulingUrl: null,
      }),
    );
  });

  it("preserves a same-payload idempotency replay as success", async () => {
    createDraftRolePort.mockResolvedValue({ outcome: "replayed", role });

    await expect(createDraftRole(port, command())).resolves.toEqual({
      ok: true,
      outcome: "replayed",
      role,
    });
  });

  it.each([
    ["missing command", undefined],
    ["malformed command", "request"],
    ["invalid Auth user", command({ actorAuthUserId: "not-a-uuid" })],
    ["invalid Member", command({ actorMemberId: "not-a-uuid" })],
  ])(
    "fails %s closed as forbidden without touching the port",
    async (_label, value) => {
      const result = await createDraftRole(port, value as never);

      expect(result).toEqual({
        error: { code: "role_intake_forbidden", kind: "forbidden" },
        ok: false,
      });
      expect(createDraftRolePort).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["Company", { companyId: "not-a-uuid" }],
    ["correlation", { correlationId: "not-a-uuid" }],
    ["idempotency", { idempotencyKey: "not-a-uuid" }],
  ])(
    "rejects an invalid %s UUID before touching the port",
    async (_label, override) => {
      const result = await createDraftRole(port, command(override));

      expect(result).toEqual({
        error: { code: "role_intake_invalid_request", kind: "validation" },
        ok: false,
      });
      expect(createDraftRolePort).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["title", { title: " " }, { code: "role_title_required", field: "title" }],
    [
      "hiring-manager name",
      { hiringManagerName: 42 },
      {
        code: "invalid_role_hiring_manager_name",
        field: "hiring_manager_name",
      },
    ],
    [
      "hiring-manager email",
      { hiringManagerEmail: "Private Person <private@example.com>" },
      {
        code: "invalid_role_hiring_manager_email",
        field: "hiring_manager_email",
      },
    ],
    [
      "pasted JD",
      { pastedJobDescription: "private\u0000content" },
      {
        code: "invalid_role_pasted_job_description",
        field: "pasted_job_description",
      },
    ],
    [
      "scheduling URL",
      { schedulingUrl: "https://calendar.example.com/private-person" },
      {
        code: "invalid_role_scheduling_url",
        field: "scheduling_url",
      },
    ],
    [
      "weekly target",
      { weeklyApprovalTarget: undefined },
      {
        code: "invalid_role_weekly_approval_target",
        field: "weekly_approval_target",
      },
    ],
  ] as const)(
    "returns a typed %s validation error without writing or echoing the value",
    async (_label, override, expected) => {
      const result = await createDraftRole(port, command(override));

      expect(result).toEqual({
        error: { ...expected, kind: "validation" },
        ok: false,
      });
      expect(createDraftRolePort).not.toHaveBeenCalled();
      for (const value of Object.values(override)) {
        expect(JSON.stringify(result)).not.toContain(String(value));
      }
    },
  );

  it.each([
    ["actor_forbidden", { code: "role_intake_forbidden", kind: "forbidden" }],
    [
      "company_not_found",
      { code: "role_intake_company_not_found", kind: "not_found" },
    ],
    [
      "company_inactive",
      { code: "role_intake_company_inactive", kind: "conflict" },
    ],
    [
      "idempotency_conflict",
      { code: "role_intake_idempotency_conflict", kind: "conflict" },
    ],
    [
      "invalid_request",
      { code: "role_intake_invalid_request", kind: "validation" },
    ],
  ] as const)("maps the safe %s port outcome", async (outcome, error) => {
    createDraftRolePort.mockResolvedValue({ outcome });

    await expect(createDraftRole(port, command())).resolves.toEqual({
      error,
      ok: false,
    });
  });

  it("does not put intake PII into a protected-port failure", async () => {
    const privateValues = [
      "Sarah Chen",
      "sarah.chen@example.com",
      "Own pipeline",
      "cal.com/sarah",
    ];
    createDraftRolePort.mockResolvedValue({ outcome: "invalid_request" });

    const result = await createDraftRole(port, command());
    for (const value of privateValues) {
      expect(JSON.stringify(result)).not.toContain(value);
    }
  });

  it("does not relabel an unexpected dependency failure", async () => {
    const dependencyFailure = new Error("sanitized dependency failure");
    createDraftRolePort.mockRejectedValue(dependencyFailure);

    await expect(createDraftRole(port, command())).rejects.toBe(
      dependencyFailure,
    );
  });

  it("exhaustively accepts only the declared success result shape", async () => {
    const success: CreateDraftRolePortResult = {
      outcome: "created",
      role,
    };
    createDraftRolePort.mockResolvedValue(success);

    await expect(createDraftRole(port, command())).resolves.toMatchObject({
      ok: true,
      role: { roleId: role.roleId },
    });
  });
});
