// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  createDraftRole: vi.fn(),
  publicJobDescriptionResolver: Object.freeze({ resolve: vi.fn() }),
  redirect: vi.fn(),
  revalidatePath: vi.fn(),
  requireActiveMember: vi.fn(),
  searchActiveRoleCompanies: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@provena/application")>()),
  createDraftRole: mocks.createDraftRole,
  searchActiveRoleCompanies: mocks.searchActiveRoleCompanies,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({
      databaseUrl: "postgresql://test-only",
      internalServiceToken: "test-only-internal-service-token-long-enough",
      workflowsInternalBaseUrl: "https://workflows-staging.provena.example",
    }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/server/job-description-resolver", () => ({
  publicJobDescriptionResolver: mocks.publicJobDescriptionResolver,
}));

import { idleRoleIntakeActionState } from "./role-intake-action-state";
import {
  createRoleDraftAction,
  searchRoleCompaniesAction,
} from "./role-intake-actions";

const actor = Object.freeze({
  authUserId: "11111111-1111-4111-8111-111111111111",
  id: "22222222-2222-4222-8222-222222222222",
});
const companyId = "33333333-3333-4333-8333-333333333333";
const roleId = "44444444-4444-4444-8444-444444444444";
const idempotencyKey = "55555555-5555-4555-8555-555555555555";
const database = Object.freeze({ close: mocks.close });

function form(overrides: Readonly<Record<string, string>> = {}): FormData {
  const values = {
    companyId,
    companyKind: "existing",
    hiringManagerEmail: "manager@example.com",
    hiringManagerName: "Ari Manager",
    idempotencyKey,
    jobDescriptionMode: "pasted_text",
    jobDescriptionValue: "Build the first sales team.",
    newCompanyDomain: "",
    newCompanyName: "",
    newCompanyTrainingUse: "",
    roleTitle: "Founding Account Executive",
    schedulingUrl: "https://cal.com/ari/interview",
    weeklyApprovalTarget: "3",
    ...overrides,
  };
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("createRoleDraftAction", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.createDraftRole.mockReset();
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.revalidatePath.mockReset();
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
    mocks.searchActiveRoleCompanies.mockReset();
  });

  it("rechecks the active Member, creates once, revalidates, and redirects", async () => {
    mocks.createDraftRole.mockResolvedValue({
      ok: true,
      outcome: "created",
      role: {
        companyId,
        jobDescriptionVersionId: null,
        roleBrainId: "66666666-6666-4666-8666-666666666666",
        roleId,
      },
    });

    await expect(
      createRoleDraftAction(idleRoleIntakeActionState, form()),
    ).rejects.toThrow(`redirect:/roles/${roleId}`);

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.createDraftRole).toHaveBeenCalledWith(
      database,
      mocks.publicJobDescriptionResolver,
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        company: {
          companyId,
          kind: "existing",
        },
        correlationId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
        ),
        hiringManagerEmail: "manager@example.com",
        hiringManagerName: "Ari Manager",
        idempotencyKey,
        jobDescriptionMode: "pasted_text",
        jobDescriptionValue: "Build the first sales team.",
        suppressions: [],
        schedulingUrl: "https://cal.com/ari/interview",
        title: "Founding Account Executive",
        weeklyApprovalTarget: 3,
      },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).toHaveBeenNthCalledWith(1, "/companies");
    expect(mocks.revalidatePath).toHaveBeenNthCalledWith(
      2,
      "/companies/[companyId]",
      "page",
    );
    expect(mocks.revalidatePath).toHaveBeenNthCalledWith(3, "/roles");
    expect(mocks.revalidatePath).toHaveBeenNthCalledWith(4, `/roles/${roleId}`);
  });

  it("searches active Companies through an authorized bounded read", async () => {
    const company = Object.freeze({
      companyId,
      name: "Gamma Systems",
      primaryDomain: "gamma.example",
      slug: "gamma-systems",
    });
    mocks.searchActiveRoleCompanies.mockResolvedValue({
      companies: [company],
      ok: true,
    });

    await expect(searchRoleCompaniesAction("  Gamma  ")).resolves.toEqual({
      companies: [company],
      status: "loaded",
    });
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.searchActiveRoleCompanies).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      limit: 50,
      query: "Gamma",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("rejects an oversized Company query before opening the database", async () => {
    await expect(searchRoleCompaniesAction("x".repeat(201))).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.searchActiveRoleCompanies).not.toHaveBeenCalled();
  });

  it.each([
    { companyId: "" },
    { jobDescriptionMode: "other" },
    { weeklyApprovalTarget: "0" },
  ] as const)("returns a transport validation failure", async (overrides) => {
    await expect(
      createRoleDraftAction(idleRoleIntakeActionState, form(overrides)),
    ).resolves.toEqual({
      code: "invalid-input",
      field: null,
      status: "error",
    });
    expect(mocks.createDraftRole).not.toHaveBeenCalled();
  });

  it("passes a mutually exclusive inline Company intent to the command", async () => {
    mocks.createDraftRole.mockResolvedValue({
      ok: true,
      outcome: "created",
      role: {
        companyId,
        jobDescriptionVersionId: null,
        roleBrainId: "66666666-6666-4666-8666-666666666666",
        roleId,
      },
    });

    await expect(
      createRoleDraftAction(
        idleRoleIntakeActionState,
        form({
          companyId: "",
          companyKind: "new",
          newCompanyDomain: "example.com",
          newCompanyName: "Example Company",
          newCompanyTrainingUse: "allowed",
        }),
      ),
    ).rejects.toThrow(`redirect:/roles/${roleId}`);

    expect(mocks.createDraftRole).toHaveBeenCalledWith(
      database,
      mocks.publicJobDescriptionResolver,
      expect.objectContaining({
        company: {
          kind: "new",
          name: "Example Company",
          primaryDomain: "example.com",
          trainingUse: "allowed",
        },
      }),
    );
  });

  it("passes an unchecked opt-in as denied", async () => {
    mocks.createDraftRole.mockResolvedValue({
      ok: true,
      outcome: "created",
      role: {
        companyId,
        jobDescriptionVersionId: null,
        roleBrainId: "66666666-6666-4666-8666-666666666666",
        roleId,
      },
    });

    await expect(
      createRoleDraftAction(
        idleRoleIntakeActionState,
        form({
          companyId: "",
          companyKind: "new",
          newCompanyName: "Example Company",
          newCompanyTrainingUse: "denied",
        }),
      ),
    ).rejects.toThrow(`redirect:/roles/${roleId}`);

    expect(mocks.createDraftRole).toHaveBeenCalledWith(
      database,
      mocks.publicJobDescriptionResolver,
      expect.objectContaining({
        company: expect.objectContaining({ trainingUse: "denied" }),
      }),
    );
  });

  it.each(["", "unknown", "ALLOWED", "yes"])(
    "refuses a new Company whose training choice is %j before any database use",
    async (newCompanyTrainingUse) => {
      await expect(
        createRoleDraftAction(
          idleRoleIntakeActionState,
          form({
            companyId: "",
            companyKind: "new",
            newCompanyName: "Example Company",
            newCompanyTrainingUse,
          }),
        ),
      ).resolves.toEqual({
        code: "invalid-input",
        field: null,
        status: "error",
      });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.createDraftRole).not.toHaveBeenCalled();
    },
  );

  it("refuses a training choice posted for an existing Company", async () => {
    await expect(
      createRoleDraftAction(
        idleRoleIntakeActionState,
        form({ newCompanyTrainingUse: "allowed" }),
      ),
    ).resolves.toMatchObject({ code: "invalid-input", status: "error" });
    expect(mocks.createDraftRole).not.toHaveBeenCalled();
  });

  it("refuses a form that omits or repeats the training choice", async () => {
    const missing = form();
    missing.delete("newCompanyTrainingUse");
    const repeated = form({
      companyId: "",
      companyKind: "new",
      newCompanyName: "Example Company",
      newCompanyTrainingUse: "allowed",
    });
    repeated.append("newCompanyTrainingUse", "denied");
    for (const data of [missing, repeated]) {
      await expect(
        createRoleDraftAction(idleRoleIntakeActionState, data),
      ).resolves.toMatchObject({ code: "invalid-input", status: "error" });
    }
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("rejects mixed existing and new Company transport values", async () => {
    await expect(
      createRoleDraftAction(
        idleRoleIntakeActionState,
        form({ newCompanyName: "Unexpected Company" }),
      ),
    ).resolves.toMatchObject({ code: "invalid-input", status: "error" });
    await expect(
      createRoleDraftAction(
        idleRoleIntakeActionState,
        form({
          companyKind: "new",
          newCompanyName: "Missing blank existing id",
        }),
      ),
    ).resolves.toMatchObject({ code: "invalid-input", status: "error" });
    expect(mocks.createDraftRole).not.toHaveBeenCalled();
  });

  it("refuses invalid CSV before opening a database and reports no contact values", async () => {
    const data = form();
    data.set(
      "doNotContactCsv",
      new File(["name,email,linkedin\nPerson,bad,"], "suppression.csv", {
        type: "text/csv",
      }),
    );
    const result = await createRoleDraftAction(idleRoleIntakeActionState, data);
    expect(result).toEqual({
      code: "csv-invalid-email",
      field: "doNotContactCsv",
      row: 2,
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.createDraftRole).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain("Person");
  });

  it("passes a validated candidate-report CSV to the atomic role command", async () => {
    mocks.createDraftRole.mockResolvedValue({
      ok: true,
      outcome: "created",
      role: { roleId, companyId },
    });
    const data = form();
    data.set(
      "doNotContactCsv",
      new File(
        [
          "Name,Email Address,LinkedIn URL\nSynthetic Person,person@example.test,",
        ],
        "dnc.csv",
        { type: "text/csv" },
      ),
    );
    await expect(
      createRoleDraftAction(idleRoleIntakeActionState, data),
    ).rejects.toThrow(`redirect:/roles/${roleId}`);
    expect(mocks.createDraftRole).toHaveBeenCalledWith(
      database,
      mocks.publicJobDescriptionResolver,
      expect.objectContaining({
        suppressions: [
          {
            displayName: "Synthetic Person",
            email: "person@example.test",
            linkedInUrl: "",
          },
        ],
      }),
    );
  });

  it.each(["duplicate", "text", "oversized", "invalid-utf8", "empty-selected"])(
    "refuses %s uploads before persistence",
    async (attack) => {
      const data = form();
      const valid = new File(
        ["name,email,linkedin\nPerson,person@example.test,"],
        "dnc.csv",
      );
      data.set("doNotContactCsv", valid);
      if (attack === "duplicate") data.append("doNotContactCsv", valid);
      if (attack === "text") data.set("doNotContactCsv", "file");
      if (attack === "oversized")
        data.set("doNotContactCsv", new File(["x".repeat(500001)], "dnc.csv"));
      if (attack === "invalid-utf8")
        data.set(
          "doNotContactCsv",
          new File([new Uint8Array([255])], "dnc.csv"),
        );
      if (attack === "empty-selected")
        data.set("doNotContactCsv", new File([], "dnc.csv"));
      expect(
        await createRoleDraftAction(idleRoleIntakeActionState, data),
      ).toMatchObject({ status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("uses the explicit fallback submitter to create without a JD", async () => {
    mocks.createDraftRole.mockResolvedValue({
      ok: true,
      outcome: "created",
      role: {
        companyId,
        jobDescriptionVersionId: null,
        roleBrainId: "66666666-6666-4666-8666-666666666666",
        roleId,
      },
    });
    const data = form({
      jobDescriptionMode: "url",
      jobDescriptionValue: "https://localhost/private-job",
    });
    data.set("jobDescriptionFallback", "omit");

    await expect(
      createRoleDraftAction(idleRoleIntakeActionState, data),
    ).rejects.toThrow(`redirect:/roles/${roleId}`);

    expect(mocks.createDraftRole).toHaveBeenCalledWith(
      database,
      mocks.publicJobDescriptionResolver,
      expect.objectContaining({
        jobDescriptionMode: "pasted_text",
        jobDescriptionValue: "",
      }),
    );
  });

  it("rejects unknown or duplicate form fields", async () => {
    const unknown = form();
    unknown.set("unknown", "value");
    const duplicate = form();
    duplicate.append("roleTitle", "Second title");

    await expect(
      createRoleDraftAction(idleRoleIntakeActionState, unknown),
    ).resolves.toMatchObject({ code: "invalid-input", status: "error" });
    await expect(
      createRoleDraftAction(idleRoleIntakeActionState, duplicate),
    ).resolves.toMatchObject({ code: "invalid-input", status: "error" });
    expect(mocks.createDraftRole).not.toHaveBeenCalled();
  });

  it.each([
    [
      "role_intake_company_already_exists",
      "company-already-exists",
      "newCompanyName",
    ],
    ["role_intake_company_not_found", "company-not-found", "companyId"],
    ["role_intake_company_inactive", "company-inactive", "companyId"],
    ["role_intake_idempotency_conflict", "idempotency-conflict", null],
    ["role_intake_invalid_request", "invalid-input", null],
  ] as const)(
    "maps %s without losing the form",
    async (code, actionCode, field) => {
      mocks.createDraftRole.mockResolvedValue({
        error: { code, kind: "validation" },
        ok: false,
      });

      await expect(
        createRoleDraftAction(idleRoleIntakeActionState, form()),
      ).resolves.toEqual({ code: actionCode, field, status: "error" });
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("targets the visible Company name for an archived inline-Company collision", async () => {
    mocks.createDraftRole.mockResolvedValue({
      error: { code: "role_intake_company_inactive", kind: "conflict" },
      ok: false,
    });

    await expect(
      createRoleDraftAction(
        idleRoleIntakeActionState,
        form({
          companyId: "",
          companyKind: "new",
          newCompanyName: "Archived Company",
          newCompanyTrainingUse: "denied",
        }),
      ),
    ).resolves.toEqual({
      code: "company-inactive",
      field: "newCompanyName",
      status: "error",
    });
  });

  it.each([
    ["company_name", "newCompanyName"],
    ["company_primary_domain", "newCompanyDomain"],
    ["company_training_use", "newCompanyTrainingUse"],
    ["scheduling_url", "schedulingUrl"],
  ] as const)(
    "maps field-specific domain validation for %s",
    async (domainField, actionField) => {
      mocks.createDraftRole.mockResolvedValue({
        error: {
          code: "invalid_role_intake_field",
          field: domainField,
          kind: "validation",
        },
        ok: false,
      });

      await expect(
        createRoleDraftAction(idleRoleIntakeActionState, form()),
      ).resolves.toEqual({
        code: "invalid-input",
        field: actionField,
        status: "error",
      });
    },
  );

  it.each([
    ["invalid_url", "jd-invalid-url"],
    ["blocked_destination", "jd-blocked-destination"],
    ["redirect_limit", "jd-redirect-limit"],
    ["timeout", "jd-timeout"],
    ["http_status", "jd-http-status"],
    ["too_large", "jd-too-large"],
    ["unsupported_mime", "jd-unsupported-mime"],
    ["login_required", "jd-login-required"],
    ["empty", "jd-empty"],
    ["extraction_failed", "jd-extraction-failed"],
  ] as const)(
    "maps sanitized JD resolution code %s",
    async (code, actionCode) => {
      mocks.createDraftRole.mockResolvedValue({
        error: {
          code,
          correlationId: "77777777-7777-4777-8777-777777777777",
          kind: "job_description_resolution_failed",
        },
        ok: false,
      });

      await expect(
        createRoleDraftAction(
          idleRoleIntakeActionState,
          form({
            jobDescriptionMode: "url",
            jobDescriptionValue: "https://jobs.example.test/role",
          }),
        ),
      ).resolves.toEqual({
        code: actionCode,
        field: "jobDescription",
        status: "error",
      });
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    },
  );

  it("redirects a forbidden actor and exposes no command detail", async () => {
    mocks.createDraftRole.mockResolvedValue({
      error: { code: "role_intake_forbidden", kind: "forbidden" },
      ok: false,
    });

    await expect(
      createRoleDraftAction(idleRoleIntakeActionState, form()),
    ).rejects.toThrow("redirect:/not-authorized");
  });

  it.each(["create", "command"] as const)(
    "returns unavailable and closes safely after a %s failure",
    async (failure) => {
      mocks.createDraftRole.mockResolvedValue({
        ok: true,
        outcome: "created",
        role: {
          companyId,
          jobDescriptionVersionId: null,
          roleBrainId: "66666666-6666-4666-8666-666666666666",
          roleId,
        },
      });
      if (failure === "create") {
        mocks.createDatabase.mockImplementation(() => {
          throw new Error("private create detail");
        });
      } else {
        mocks.createDraftRole.mockRejectedValue(
          new Error("private command detail"),
        );
      }

      await expect(
        createRoleDraftAction(idleRoleIntakeActionState, form()),
      ).resolves.toEqual({
        code: "unavailable",
        field: null,
        status: "error",
      });
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    },
  );

  it("preserves a committed result when cache refresh fails", async () => {
    mocks.createDraftRole.mockResolvedValue({
      ok: true,
      outcome: "created",
      role: { roleId, companyId },
    });
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("Cache unavailable");
    });
    await expect(
      createRoleDraftAction(idleRoleIntakeActionState, form()),
    ).rejects.toThrow(`redirect:/roles/${roleId}`);
    expect(mocks.createDraftRole).toHaveBeenCalledOnce();
  });

  it("preserves a committed result when connection cleanup fails", async () => {
    mocks.createDraftRole.mockResolvedValue({
      ok: true,
      outcome: "created",
      role: {
        companyId,
        jobDescriptionVersionId: null,
        roleBrainId: "66666666-6666-4666-8666-666666666666",
        roleId,
      },
    });
    mocks.close.mockRejectedValue(new Error("private close detail"));

    await expect(
      createRoleDraftAction(idleRoleIntakeActionState, form()),
    ).rejects.toThrow(`redirect:/roles/${roleId}`);

    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(4);
  });
});
