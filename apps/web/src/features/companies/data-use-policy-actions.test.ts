// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  recordCompanyDataUsePolicy: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  recordCompanyDataUsePolicy: mocks.recordCompanyDataUsePolicy,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { idleCompanyDataUsePolicyActionState } from "./data-use-policy-action-state";
import { recordCompanyDataUsePolicyAction } from "./data-use-policy-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const fields = {
  basisCode: "contract_amendment",
  companyId: "00000000-0000-4000-8000-000000000201",
  companySlug: "acme-labs",
  documentReference: "MSA section 9",
  effectiveFrom: "2026-10-01",
  expectedLockVersion: "3",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
  note: "",
  trainingUse: "allowed",
};
const idle = idleCompanyDataUsePolicyActionState;
const database = Object.freeze({ close: mocks.close });

function form(overrides: Readonly<Record<string, string>> = {}): FormData {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides }))
    submitted.set(key, value);
  return submitted;
}

describe("recordCompanyDataUsePolicyAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue(database);
    mocks.close.mockResolvedValue(undefined);
    mocks.recordCompanyDataUsePolicy.mockResolvedValue({
      lockVersion: "4",
      outcome: "recorded",
      policyId: "00000000-0000-4000-8000-000000000401",
      wasReplayed: false,
    });
  });

  it("sends the posted policy with the authenticated Member pair and a fresh correlation id", async () => {
    await recordCompanyDataUsePolicyAction(idle, form());

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.recordCompanyDataUsePolicy).toHaveBeenCalledExactlyOnceWith(
      database,
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        basisCode: "contract_amendment",
        companyId: fields.companyId,
        correlationId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
        ),
        documentReference: "MSA section 9",
        effectiveFrom: "2026-10-01",
        expectedLockVersion: "3",
        idempotencyKey: fields.idempotencyKey,
        note: "",
        now: expect.any(Date),
        trainingUse: "allowed",
      },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("returns success and revalidates the Company page", async () => {
    await expect(
      recordCompanyDataUsePolicyAction(idle, form()),
    ).resolves.toEqual({ status: "success", wasReplayed: false });
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
      "/companies/acme-labs",
    );
  });

  it("reports a replay as success", async () => {
    mocks.recordCompanyDataUsePolicy.mockResolvedValueOnce({
      lockVersion: "4",
      outcome: "recorded",
      policyId: "00000000-0000-4000-8000-000000000401",
      wasReplayed: true,
    });
    await expect(
      recordCompanyDataUsePolicyAction(idle, form()),
    ).resolves.toEqual({ status: "success", wasReplayed: true });
  });

  it.each([
    [{ companyId: "invalid" }],
    [{ expectedLockVersion: "01" }],
    [{ expectedLockVersion: "-1" }],
    [{ idempotencyKey: "invalid" }],
    [{ companySlug: "" }],
    [{ note: "n".repeat(4_001) }],
    [{ documentReference: "d".repeat(1_001) }],
  ])(
    "rejects invalid form values %j without opening a database",
    async (overrides) => {
      await expect(
        recordCompanyDataUsePolicyAction(idle, form(overrides)),
      ).resolves.toEqual({ code: "invalid", field: null, status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.recordCompanyDataUsePolicy).not.toHaveBeenCalled();
    },
  );

  it.each(["duplicate", "missing", "actor", "unknown"])(
    "rejects a %s field attack",
    async (kind) => {
      const submitted = form();
      if (kind === "duplicate") submitted.append("trainingUse", "denied");
      if (kind === "missing") submitted.delete("effectiveFrom");
      if (kind === "actor") submitted.set("actorMemberId", actor.id);
      if (kind === "unknown") submitted.set("recordedAt", "2020-01-01");
      await expect(
        recordCompanyDataUsePolicyAction(idle, submitted),
      ).resolves.toEqual({ code: "invalid", field: null, status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.recordCompanyDataUsePolicy).not.toHaveBeenCalled();
    },
  );

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(
      recordCompanyDataUsePolicyAction(idle, form()),
    ).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid_training_use", "trainingUse"],
    ["invalid_basis_code", "basisCode"],
    ["invalid_document_reference", "documentReference"],
    ["invalid_effective_from", "effectiveFrom"],
    ["invalid_note", "note"],
  ])("names the %s field", async (code, field) => {
    mocks.recordCompanyDataUsePolicy.mockResolvedValueOnce({
      code,
      outcome: "invalid_input",
    });
    await expect(
      recordCompanyDataUsePolicyAction(idle, form()),
    ).resolves.toEqual({ code: "invalid", field, status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid_request", "invalid"],
    ["actor_forbidden", "forbidden"],
    ["not_found", "not-found"],
    ["company_inactive", "company-inactive"],
    ["lock_conflict", "conflict"],
    ["idempotency_conflict", "conflict"],
    ["an_outcome_nobody_mapped", "unavailable"],
  ])("maps %s to %s without revalidating", async (outcome, code) => {
    mocks.recordCompanyDataUsePolicy.mockResolvedValueOnce({ outcome });
    await expect(
      recordCompanyDataUsePolicyAction(idle, form()),
    ).resolves.toEqual({ code, field: null, status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports an uncertain command exception as unavailable", async () => {
    mocks.recordCompanyDataUsePolicy.mockRejectedValueOnce(
      new Error("synthetic lost response"),
    );
    await expect(
      recordCompanyDataUsePolicyAction(idle, form()),
    ).resolves.toEqual({ code: "unavailable", field: null, status: "error" });
  });

  it("keeps confirmed truth when revalidation throws or close fails", async () => {
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("revalidation unavailable");
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(
      recordCompanyDataUsePolicyAction(idle, form()),
    ).resolves.toMatchObject({ status: "success" });
  });

  it.each(["configuration", "connection"])(
    "reports an unavailable %s without throwing raw errors",
    async (failure) => {
      const failing =
        failure === "configuration"
          ? mocks.loadWebServerConfig
          : mocks.createDatabase;
      failing.mockImplementationOnce(() => {
        throw new Error("synthetic private configuration");
      });
      await expect(
        recordCompanyDataUsePolicyAction(idle, form()),
      ).resolves.toEqual({ code: "unavailable", field: null, status: "error" });
      expect(mocks.recordCompanyDataUsePolicy).not.toHaveBeenCalled();
    },
  );
});
