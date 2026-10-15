import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createDraftRole,
  type CreateDraftRoleCommand,
  type CreateDraftRolePortResult,
  type DraftRoleCreation,
  type PublicJobDescriptionResolverPort,
  type RoleIntakePort,
} from "../src/index.js";

const actorAuthUserId = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
const actorMemberId = "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB";
const companyId = "CCCCCCCC-CCCC-4CCC-8CCC-CCCCCCCCCCCC";
const correlationId = "DDDDDDDD-DDDD-4DDD-8DDD-DDDDDDDDDDDD";
const idempotencyKey = "EEEEEEEE-EEEE-4EEE-8EEE-EEEEEEEEEEEE";
const contentChecksum = "a".repeat(64);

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
    company: { companyId, kind: "existing" },
    correlationId,
    hiringManagerEmail: " Sarah.Chen@Example.COM ",
    hiringManagerName: " Sarah  Chen ",
    idempotencyKey,
    jobDescriptionMode: "pasted_text",
    jobDescriptionValue: " Build the team.\r\n\r\nOwn pipeline. ",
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
  let preflightDraftRolePort: ReturnType<
    typeof vi.fn<RoleIntakePort["preflightDraftRole"]>
  >;
  let resolveJobDescription: ReturnType<
    typeof vi.fn<PublicJobDescriptionResolverPort["resolve"]>
  >;
  let port: RoleIntakePort;
  let resolver: PublicJobDescriptionResolverPort;

  beforeEach(() => {
    createDraftRolePort = vi
      .fn<RoleIntakePort["createDraftRole"]>()
      .mockResolvedValue({ outcome: "created", role });
    preflightDraftRolePort = vi
      .fn<RoleIntakePort["preflightDraftRole"]>()
      .mockResolvedValue({ outcome: "ready" });
    resolveJobDescription = vi
      .fn<PublicJobDescriptionResolverPort["resolve"]>()
      .mockResolvedValue({
        ok: true,
        value: {
          canonicalSourceUrl: "https://jobs.example.com/role",
          contentChecksum,
          contentClassification: "untrusted_public_job_description",
          extractorVersion: "jd-extraction-v1",
          retrievedAt: "2026-09-01T12:00:00.000Z",
          sourceFamily: "generic",
          sourceKind: "visible_html",
          text: "Build the first sales team.",
        },
      });
    port = Object.freeze({
      createDraftRole: createDraftRolePort,
      preflightDraftRole: preflightDraftRolePort,
    });
    resolver = Object.freeze({ resolve: resolveJobDescription });
  });

  async function run(overrides: Partial<CreateDraftRoleCommand> = {}) {
    return createDraftRole(port, resolver, command(overrides));
  }

  it("preflights normalized intent before atomically creating the prepared pasted JD", async () => {
    const result = await run();

    const normalizedIntent = {
      suppressions: [],
      actorAuthUserId: actorAuthUserId.toLowerCase(),
      actorMemberId: actorMemberId.toLowerCase(),
      company: {
        companyId: companyId.toLowerCase(),
        kind: "existing",
      },
      correlationId: correlationId.toLowerCase(),
      hiringManagerEmail: "sarah.chen@example.com",
      hiringManagerName: "Sarah Chen",
      idempotencyKey: idempotencyKey.toLowerCase(),
      jobDescription: {
        kind: "pasted_text",
        text: "Build the team.\n\nOwn pipeline.",
      },
      schedulingUrl: "https://cal.com/sarah/intro",
      title: "Senior SDR",
      weeklyApprovalTarget: 3,
    } as const;
    expect(preflightDraftRolePort).toHaveBeenCalledWith(normalizedIntent);
    expect(createDraftRolePort).toHaveBeenCalledWith(normalizedIntent);
    expect(preflightDraftRolePort.mock.invocationCallOrder[0]).toBeLessThan(
      createDraftRolePort.mock.invocationCallOrder[0] ?? 0,
    );
    expect(resolveJobDescription).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: true, outcome: "created", role });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it.each(["pasted_text", "url"] as const)(
    "normalizes a blank %s JD to none without calling the resolver",
    async (jobDescriptionMode) => {
      await run({
        hiringManagerEmail: " ",
        hiringManagerName: undefined,
        jobDescriptionMode,
        jobDescriptionValue: "\n",
        schedulingUrl: null,
      });

      expect(preflightDraftRolePort).toHaveBeenCalledWith(
        expect.objectContaining({
          hiringManagerEmail: null,
          hiringManagerName: null,
          jobDescription: { kind: "none" },
          schedulingUrl: null,
        }),
      );
      expect(createDraftRolePort).toHaveBeenCalledWith(
        expect.objectContaining({ jobDescription: { kind: "none" } }),
      );
      expect(resolveJobDescription).not.toHaveBeenCalled();
    },
  );

  it("resolves a URL only after preflight and persists original canonical intent plus server text/checksum", async () => {
    resolveJobDescription.mockResolvedValue({
      ok: true,
      value: {
        canonicalSourceUrl:
          "https://docs.google.com/document/d/synthetic-document/edit",
        contentChecksum,
        contentClassification: "untrusted_public_job_description",
        extractorVersion: "jd-extraction-v1",
        retrievedAt: "2026-09-01T12:00:00.000Z",
        sourceFamily: "google_docs",
        sourceKind: "plain_text",
        text: "Normalized server-owned JD text.",
      },
    });

    await run({
      jobDescriptionMode: "url",
      jobDescriptionValue:
        "HTTPS://DOCS.GOOGLE.COM:443/document/d/synthetic-document/view?usp=sharing",
    });

    const sourceUrl =
      "https://docs.google.com/document/d/synthetic-document/view?usp=sharing";
    expect(preflightDraftRolePort).toHaveBeenCalledWith(
      expect.objectContaining({ jobDescription: { kind: "url", sourceUrl } }),
    );
    expect(resolveJobDescription).toHaveBeenCalledWith({
      correlationId: correlationId.toLowerCase(),
      sourceUrl,
    });
    expect(createDraftRolePort).toHaveBeenCalledWith(
      expect.objectContaining({
        jobDescription: {
          contentChecksum,
          extractedText: "Normalized server-owned JD text.",
          kind: "url",
          sourceUrl,
        },
      }),
    );
  });

  it("replays a committed result at preflight without resolving or writing", async () => {
    preflightDraftRolePort.mockResolvedValue({ outcome: "replayed", role });

    await expect(
      run({
        jobDescriptionMode: "url",
        jobDescriptionValue: "https://jobs.example.com/role",
      }),
    ).resolves.toEqual({ ok: true, outcome: "replayed", role });
    expect(resolveJobDescription).not.toHaveBeenCalled();
    expect(createDraftRolePort).not.toHaveBeenCalled();
  });

  it.each([
    ["missing command", undefined],
    ["malformed command", "request"],
    ["invalid Auth user", command({ actorAuthUserId: "not-a-uuid" })],
    ["invalid Member", command({ actorMemberId: "not-a-uuid" })],
  ])(
    "fails %s closed as forbidden without touching dependencies",
    async (_label, value) => {
      const result = await createDraftRole(port, resolver, value as never);

      expect(result).toEqual({
        error: { code: "role_intake_forbidden", kind: "forbidden" },
        ok: false,
      });
      expect(preflightDraftRolePort).not.toHaveBeenCalled();
      expect(createDraftRolePort).not.toHaveBeenCalled();
      expect(resolveJobDescription).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["correlation", { correlationId: "not-a-uuid" }],
    ["idempotency", { idempotencyKey: "not-a-uuid" }],
  ])(
    "rejects an invalid %s UUID before touching dependencies",
    async (_label, override) => {
      const result = await run(override);

      expect(result).toEqual({
        error: { code: "role_intake_invalid_request", kind: "validation" },
        ok: false,
      });
      expect(preflightDraftRolePort).not.toHaveBeenCalled();
      expect(createDraftRolePort).not.toHaveBeenCalled();
      expect(resolveJobDescription).not.toHaveBeenCalled();
    },
  );

  it("validates and normalizes DNC entries before preflight and persistence", async () => {
    await run({
      suppressions: [
        {
          displayName: " Synthetic Person ",
          email: "Person+client@Example.test",
          linkedInUrl: "",
        },
      ],
    });
    const expected = {
      suppressions: [
        {
          displayName: "Synthetic Person",
          identifiers: [
            {
              kind: "email",
              rawValue: "Person+client@Example.test",
              normalizedValue: "person@example.test",
            },
          ],
        },
      ],
    };
    expect(preflightDraftRolePort).toHaveBeenCalledWith(
      expect.objectContaining(expected),
    );
    expect(createDraftRolePort).toHaveBeenCalledWith(
      expect.objectContaining(expected),
    );
  });
  it("refuses invalid DNC entries before resolving a JD or touching the database", async () => {
    expect(
      await run({
        suppressions: [
          {
            displayName: "Synthetic Person",
            email: "invalid",
            linkedInUrl: "",
          },
        ],
        jobDescriptionMode: "url",
        jobDescriptionValue: "https://jobs.example.test/role",
      }),
    ).toMatchObject({
      ok: false,
      error: { code: "role_intake_invalid_request" },
    });
    expect(preflightDraftRolePort).not.toHaveBeenCalled();
    expect(createDraftRolePort).not.toHaveBeenCalled();
    expect(resolveJobDescription).not.toHaveBeenCalled();
  });

  it("normalizes new Company intent before preflight and persistence", async () => {
    await run({
      company: {
        kind: "new",
        name: "  Ａcme\n Labs ",
        primaryDomain: " ACME.Example ",
        trainingUse: "allowed",
      },
    });

    const expected = {
      kind: "new",
      name: "Acme Labs",
      primaryDomain: "acme.example",
      trainingUse: "allowed",
    } as const;
    expect(preflightDraftRolePort).toHaveBeenCalledWith(
      expect.objectContaining({ company: expected }),
    );
    expect(createDraftRolePort).toHaveBeenCalledWith(
      expect.objectContaining({ company: expected }),
    );
  });

  it.each([
    [
      "Company selection",
      { company: { companyId: "not-a-uuid", kind: "existing" } },
      { code: "invalid_role_company_selection", field: "company" },
    ],
    [
      "new Company name",
      {
        company: {
          kind: "new",
          name: " ",
          primaryDomain: null,
          trainingUse: "denied",
        },
      },
      { code: "role_company_name_required", field: "company_name" },
    ],
    [
      "new Company domain",
      {
        company: {
          kind: "new",
          name: "Acme",
          primaryDomain: "https://acme.example",
          trainingUse: "denied",
        },
      },
      {
        code: "invalid_role_company_primary_domain",
        field: "company_primary_domain",
      },
    ],
    [
      "new Company training choice",
      {
        company: {
          kind: "new",
          name: "Acme",
          primaryDomain: null,
          trainingUse: "unknown",
        },
      },
      {
        code: "invalid_role_company_training_use",
        field: "company_training_use",
      },
    ],
  ] as const)(
    "returns a typed %s validation error before preflight",
    async (_label, override, error) => {
      await expect(run(override)).resolves.toEqual({
        error: { ...error, kind: "validation" },
        ok: false,
      });
      expect(preflightDraftRolePort).not.toHaveBeenCalled();
      expect(createDraftRolePort).not.toHaveBeenCalled();
      expect(resolveJobDescription).not.toHaveBeenCalled();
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
      { jobDescriptionValue: "private\u0000content" },
      {
        code: "invalid_role_pasted_job_description",
        field: "job_description",
      },
    ],
    [
      "JD URL",
      {
        jobDescriptionMode: "url",
        jobDescriptionValue: "https://127.0.0.1/private",
      },
      {
        code: "invalid_role_job_description_url",
        field: "job_description",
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
    "returns a typed %s validation error without echoing or calling dependencies",
    async (_label, override, expected) => {
      const result = await run(override);

      expect(result).toEqual({
        error: { ...expected, kind: "validation" },
        ok: false,
      });
      expect(preflightDraftRolePort).not.toHaveBeenCalled();
      expect(createDraftRolePort).not.toHaveBeenCalled();
      expect(resolveJobDescription).not.toHaveBeenCalled();
      for (const value of Object.values(override).filter(
        (candidate) => candidate !== "url",
      )) {
        expect(JSON.stringify(result)).not.toContain(String(value));
      }
    },
  );

  it.each([
    ["actor_forbidden", { code: "role_intake_forbidden", kind: "forbidden" }],
    [
      "company_already_exists",
      { code: "role_intake_company_already_exists", kind: "conflict" },
    ],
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
  ] as const)(
    "maps a preflight %s before URL resolution",
    async (outcome, error) => {
      preflightDraftRolePort.mockResolvedValue({ outcome });

      await expect(
        run({
          jobDescriptionMode: "url",
          jobDescriptionValue: "https://jobs.example.com/private-role",
        }),
      ).resolves.toEqual({ error, ok: false });
      expect(resolveJobDescription).not.toHaveBeenCalled();
      expect(createDraftRolePort).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["actor_forbidden", { code: "role_intake_forbidden", kind: "forbidden" }],
    [
      "company_already_exists",
      { code: "role_intake_company_already_exists", kind: "conflict" },
    ],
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
  ] as const)("maps the atomic-create %s outcome", async (outcome, error) => {
    createDraftRolePort.mockResolvedValue({ outcome });

    await expect(run()).resolves.toEqual({ error, ok: false });
  });

  it("returns a typed resolver failure without writing or trusting its correlation value", async () => {
    resolveJobDescription.mockResolvedValue({
      error: {
        code: "blocked_destination",
        correlationId: "99999999-9999-4999-8999-999999999999",
        kind: "job_description_resolution_failed",
      },
      ok: false,
    });

    const result = await run({
      jobDescriptionMode: "url",
      jobDescriptionValue: "https://jobs.example.com/private-role",
    });

    expect(result).toEqual({
      error: {
        code: "blocked_destination",
        correlationId: correlationId.toLowerCase(),
        kind: "job_description_resolution_failed",
      },
      ok: false,
    });
    expect(createDraftRolePort).not.toHaveBeenCalled();
  });

  it("maps an unexpected resolver exception to a safe extraction failure", async () => {
    resolveJobDescription.mockRejectedValue(
      new Error("driver leaked https://jobs.example.com/private-role"),
    );

    await expect(
      run({
        jobDescriptionMode: "url",
        jobDescriptionValue: "https://jobs.example.com/private-role",
      }),
    ).resolves.toEqual({
      error: {
        code: "extraction_failed",
        correlationId: correlationId.toLowerCase(),
        kind: "job_description_resolution_failed",
      },
      ok: false,
    });
    expect(createDraftRolePort).not.toHaveBeenCalled();
  });

  it.each([
    { contentChecksum: "not-a-checksum" },
    { text: " \n\t " },
    { text: "Role\u0000description" },
    { text: "Role\u0085description" },
    { text: "x".repeat(250_001) },
  ])(
    "rejects malformed resolved content before persistence",
    async (override) => {
      const success = await resolveJobDescription({
        correlationId: correlationId.toLowerCase(),
        sourceUrl: "https://jobs.example.com/role",
      });
      if (!success.ok) throw new Error("Invalid synthetic resolver fixture.");
      resolveJobDescription.mockResolvedValue({
        ok: true,
        value: { ...success.value, ...override },
      });

      await expect(
        run({
          jobDescriptionMode: "url",
          jobDescriptionValue: "https://jobs.example.com/role",
        }),
      ).resolves.toMatchObject({
        error: { code: "extraction_failed" },
        ok: false,
      });
      expect(createDraftRolePort).not.toHaveBeenCalled();
    },
  );

  it("does not relabel an unexpected database dependency failure", async () => {
    const dependencyFailure = new Error("sanitized dependency failure");
    createDraftRolePort.mockRejectedValue(dependencyFailure);

    await expect(run()).rejects.toBe(dependencyFailure);
  });

  it("exhaustively accepts only the declared success result shape", async () => {
    const success: CreateDraftRolePortResult = {
      outcome: "created",
      role,
    };
    createDraftRolePort.mockResolvedValue(success);

    await expect(run()).resolves.toMatchObject({
      ok: true,
      role: { roleId: role.roleId },
    });
  });
});
