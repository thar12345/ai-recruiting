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
const contentChecksum = "a".repeat(64);
const safeDatabaseError = "The runtime database is unavailable.";

const baseCommand = Object.freeze({
  actorAuthUserId,
  actorMemberId,
  company: Object.freeze({ companyId, kind: "existing" as const }),
  correlationId,
  hiringManagerEmail: "manager@example.com",
  hiringManagerName: "Ari Manager",
  idempotencyKey,
  schedulingUrl: "https://cal.com/ari/interview",
  title: "Founding Account Executive",
  weeklyApprovalTarget: 3,
});

const pastedCommand = Object.freeze({
  ...baseCommand,
  jobDescription: Object.freeze({
    kind: "pasted_text" as const,
    text: "Build the first sales team.",
  }),
});

const createdRow = Object.freeze({
  companyId,
  jobDescriptionVersionId,
  outcome: "created",
  roleBrainId,
  roleId,
  wasReplayed: false,
});

const emptyResult = Object.freeze({
  companyId: null,
  jobDescriptionVersionId: null,
  roleBrainId: null,
  roleId: null,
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

  it("calls only the new protected atomic command for a prepared pasted JD", async () => {
    execute.mockResolvedValue([createdRow]);

    await expect(repository().createDraftRole(pastedCommand)).resolves.toEqual({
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
    expect(sql).toContain(
      "private.create_role_draft_with_company_and_suppressions(",
    );
    expect(sql).toContain("?::pg_catalog.int2");
    expect(sql).not.toContain("insert into");
    expect(values).toEqual([
      actorMemberId,
      actorAuthUserId,
      "existing",
      companyId,
      null,
      null,
      null,
      baseCommand.title,
      baseCommand.hiringManagerName,
      baseCommand.hiringManagerEmail,
      "pasted_text",
      pastedCommand.jobDescription.text,
      null,
      null,
      baseCommand.schedulingUrl,
      3,
      idempotencyKey,
      correlationId,
      "[]",
    ]);
  });

  it("passes only original URL intent, extracted text, and checksum to the atomic command", async () => {
    const command = Object.freeze({
      ...baseCommand,
      jobDescription: Object.freeze({
        contentChecksum,
        extractedText: "Build a durable recruiting system.",
        kind: "url" as const,
        sourceUrl: "https://jobs.example.com/role",
      }),
    });
    execute.mockResolvedValue([createdRow]);

    await repository().createDraftRole(command);

    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      actorMemberId,
      actorAuthUserId,
      "existing",
      companyId,
      null,
      null,
      null,
      baseCommand.title,
      baseCommand.hiringManagerName,
      baseCommand.hiringManagerEmail,
      "url",
      "https://jobs.example.com/role",
      "Build a durable recruiting system.",
      contentChecksum,
      baseCommand.schedulingUrl,
      3,
      idempotencyKey,
      correlationId,
      "[]",
    ]);
  });

  it("preserves null optional values and requires a null JD result for none", async () => {
    const minimal = Object.freeze({
      ...baseCommand,
      hiringManagerEmail: null,
      hiringManagerName: null,
      jobDescription: Object.freeze({ kind: "none" as const }),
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
      "existing",
      companyId,
      null,
      null,
      null,
      baseCommand.title,
      null,
      null,
      "none",
      null,
      null,
      null,
      null,
      3,
      idempotencyKey,
      correlationId,
      "[]",
    ]);
  });

  it("maps a create-time replay only when marker and persisted IDs agree", async () => {
    execute.mockResolvedValue([
      { ...createdRow, outcome: "replayed", wasReplayed: true },
    ]);

    await expect(repository().createDraftRole(pastedCommand)).resolves.toEqual({
      outcome: "replayed",
      role: {
        companyId,
        jobDescriptionVersionId,
        roleBrainId,
        roleId,
      },
    });
  });

  it("preflights normalized user intent through the read-only protected function", async () => {
    execute.mockResolvedValue([{ ...emptyResult, outcome: "ready" }]);

    await expect(
      repository().preflightDraftRole(pastedCommand),
    ).resolves.toEqual({ outcome: "ready" });

    const [query, ...values] = execute.mock.calls[0] ?? [];
    const sql = query?.join("?");
    expect(sql).toContain(
      "private.preflight_create_role_draft_with_company_suppressions(",
    );
    expect(sql).not.toContain(
      "create_role_draft_with_company_and_job_description",
    );
    expect(sql).not.toContain("insert into");
    expect(values).toEqual([
      actorMemberId,
      actorAuthUserId,
      "existing",
      companyId,
      null,
      null,
      null,
      baseCommand.title,
      baseCommand.hiringManagerName,
      baseCommand.hiringManagerEmail,
      "pasted_text",
      pastedCommand.jobDescription.text,
      baseCommand.schedulingUrl,
      3,
      idempotencyKey,
      correlationId,
      "[]",
    ]);
  });

  it("maps a completed preflight replay without another write", async () => {
    execute.mockResolvedValue([
      { ...createdRow, outcome: "replayed", wasReplayed: true },
    ]);

    await expect(
      repository().preflightDraftRole(pastedCommand),
    ).resolves.toEqual({
      outcome: "replayed",
      role: {
        companyId,
        jobDescriptionVersionId,
        roleBrainId,
        roleId,
      },
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it.each([
    "actor_forbidden",
    "company_already_exists",
    "company_inactive",
    "company_not_found",
    "idempotency_conflict",
    "invalid_request",
  ] as const)("maps the %s sentinel without leaking IDs", async (outcome) => {
    execute.mockResolvedValue([{ ...emptyResult, outcome }]);

    await expect(repository().createDraftRole(pastedCommand)).resolves.toEqual({
      outcome,
    });
    execute.mockClear();
    execute.mockResolvedValue([{ ...emptyResult, outcome }]);
    await expect(
      repository().preflightDraftRole(pastedCommand),
    ).resolves.toEqual({ outcome });
  });

  it("passes canonical new Company intent without inventing an identifier", async () => {
    const command = Object.freeze({
      ...pastedCommand,
      company: Object.freeze({
        kind: "new" as const,
        name: "Acme Labs",
        primaryDomain: "acme.example",
        trainingUse: "allowed" as const,
      }),
    });
    execute.mockResolvedValue([createdRow]);

    await repository().createDraftRole(command);

    expect(execute.mock.calls[0]?.slice(1, 8)).toEqual([
      actorMemberId,
      actorAuthUserId,
      "new",
      null,
      "Acme Labs",
      "acme.example",
      "allowed",
    ]);
  });

  it("preserves the inline Company opt-in in CSV preflight and creation", async () => {
    const command = {
      ...pastedCommand,
      company: {
        kind: "new" as const,
        name: "Synthetic CSV Company",
        primaryDomain: null,
        trainingUse: "denied" as const,
      },
      suppressions: [
        {
          displayName: "Synthetic Person",
          identifiers: [
            {
              kind: "email" as const,
              rawValue: "person@example.test",
              normalizedValue: "person@example.test",
            },
          ],
        },
      ],
    };
    execute
      .mockResolvedValueOnce([{ ...emptyResult, outcome: "ready" }])
      .mockResolvedValueOnce([createdRow]);
    await repository().preflightDraftRole(command);
    await repository().createDraftRole(command);
    for (const call of execute.mock.calls) {
      expect(call[7]).toBe("denied");
      expect(call.at(-1)).toBe(JSON.stringify(command.suppressions));
    }
  });

  it("refuses a new Company without an explicit training choice before querying", async () => {
    await expect(
      repository().createDraftRole({
        ...pastedCommand,
        company: {
          kind: "new",
          name: "Acme Labs",
          primaryDomain: null,
          trainingUse: "unknown",
        } as never,
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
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
      roleId,
      wasReplayed: false,
    },
  ])("fails closed on malformed atomic-command output", async (row) => {
    execute.mockResolvedValue([row]);

    await expect(repository().createDraftRole(pastedCommand)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it.each([
    { ...emptyResult, outcome: "created" },
    { ...emptyResult, outcome: "ready", roleId },
    { ...createdRow, outcome: "replayed", wasReplayed: false },
    { ...emptyResult, outcome: "unknown" },
  ])("fails closed on malformed preflight output", async (row) => {
    execute.mockResolvedValue([row]);

    await expect(
      repository().preflightDraftRole(pastedCommand),
    ).rejects.toThrow(safeDatabaseError);
  });

  it.each([
    { ...pastedCommand, actorMemberId: "NOT-A-UUID" },
    {
      ...pastedCommand,
      company: {
        kind: "new",
        name: "  Not canonical  ",
        primaryDomain: null,
        trainingUse: "denied",
      },
    },
    { ...pastedCommand, title: "  Not canonical  " },
    { ...pastedCommand, hiringManagerEmail: "MANAGER@example.com" },
    { ...pastedCommand, schedulingUrl: "https://cal.com" },
    { ...pastedCommand, weeklyApprovalTarget: 51 },
    {
      ...pastedCommand,
      jobDescription: { kind: "url", sourceUrl: "https://127.0.0.1/role" },
    },
  ])("rejects non-canonical intent before querying", async (invalid) => {
    await expect(
      repository().preflightDraftRole(invalid as never),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    {
      ...baseCommand,
      jobDescription: {
        contentChecksum,
        extractedText: " \n\t ",
        kind: "url",
        sourceUrl: "https://jobs.example.com/role",
      },
    },
    {
      ...baseCommand,
      jobDescription: {
        contentChecksum: "invalid",
        extractedText: "Valid text",
        kind: "url",
        sourceUrl: "https://jobs.example.com/role",
      },
    },
    {
      ...baseCommand,
      jobDescription: {
        contentChecksum,
        extractedText: "Invalid\u0000text",
        kind: "url",
        sourceUrl: "https://jobs.example.com/role",
      },
    },
    {
      ...baseCommand,
      jobDescription: {
        contentChecksum,
        extractedText: "Invalid\u0085text",
        kind: "url",
        sourceUrl: "https://jobs.example.com/role",
      },
    },
  ])(
    "rejects malformed prepared URL content before querying",
    async (invalid) => {
      await expect(
        repository().createDraftRole(invalid as never),
      ).rejects.toThrow(safeDatabaseError);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("passes the same canonical DNC payload to preflight and creation", async () => {
    execute
      .mockResolvedValueOnce([{ ...emptyResult, outcome: "ready" }])
      .mockResolvedValueOnce([createdRow]);
    const suppressions = [
      {
        displayName: "Synthetic Person",
        identifiers: [
          {
            kind: "email" as const,
            rawValue: "person@example.test",
            normalizedValue: "person@example.test",
          },
        ],
      },
    ];
    await repository().preflightDraftRole({ ...pastedCommand, suppressions });
    await repository().createDraftRole({ ...pastedCommand, suppressions });
    for (const call of execute.mock.calls)
      expect(call.at(-1)).toBe(JSON.stringify(suppressions));
  });
  it("rejects forged normalized DNC values before querying", async () => {
    const suppressions = [
      {
        displayName: "Synthetic Person",
        identifiers: [
          {
            kind: "email" as const,
            rawValue: "person@example.test",
            normalizedValue: "different@example.test",
          },
        ],
      },
    ];
    await expect(
      repository().preflightDraftRole({ ...pastedCommand, suppressions }),
    ).rejects.toThrow(safeDatabaseError);
    await expect(
      repository().createDraftRole({ ...pastedCommand, suppressions }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("sanitizes driver failures for both operations", async () => {
    execute.mockRejectedValue(new Error("driver leaked manager@example.com"));

    await expect(repository().createDraftRole(pastedCommand)).rejects.toThrow(
      safeDatabaseError,
    );
    await expect(
      repository().preflightDraftRole(pastedCommand),
    ).rejects.toThrow(safeDatabaseError);
  });
});
