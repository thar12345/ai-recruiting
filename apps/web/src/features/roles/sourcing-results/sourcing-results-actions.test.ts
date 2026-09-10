// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  confirm: vi.fn(),
  createDatabase: vi.fn(),
  revalidatePath: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  confirmRecentContactOverride: mocks.confirm,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test" }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({
  webLogger: { error: vi.fn() },
}));

import { confirmRecentContactOverrideAction } from "./sourcing-results-actions";
import { idleSourcingOverrideActionState } from "./sourcing-results-state";

const ids = {
  auth: "00000000-0000-4000-8000-000000000001",
  candidacy: "00000000-0000-4000-8000-000000000002",
  company: "00000000-0000-4000-8000-000000000003",
  contactSafety: "00000000-0000-4000-8000-000000000004",
  evaluation: "00000000-0000-4000-8000-000000000005",
  idempotency: "00000000-0000-4000-8000-000000000006",
  member: "00000000-0000-4000-8000-000000000007",
  message: "00000000-0000-4000-8000-000000000008",
  person: "00000000-0000-4000-8000-000000000009",
  result: "00000000-0000-4000-8000-000000000010",
  role: "00000000-0000-4000-8000-000000000011",
  run: "00000000-0000-4000-8000-000000000012",
  stateEvent: "00000000-0000-4000-8000-000000000013",
} as const;

function form() {
  const data = new FormData();
  data.set("companyId", ids.company);
  data.set("contactSafetyCheckId", ids.contactSafety);
  data.set("expectedStateToken", "a".repeat(64));
  data.set("idempotencyKey", ids.idempotency);
  data.set("personId", ids.person);
  data.set("reason", " Client approved this exact shared contact. ");
  data.set("recentMessageId", ids.message);
  data.set("resultId", ids.result);
  data.set("roleId", ids.role);
  data.set("runId", ids.run);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue({ close: mocks.close });
  mocks.requireActiveMember.mockResolvedValue({
    authUserId: ids.auth,
    id: ids.member,
  });
});

describe("confirmRecentContactOverrideAction", () => {
  it("supplies server actor/correlation and normalizes the exact proof-bound DTO", async () => {
    mocks.confirm.mockResolvedValue({
      ok: true,
      outcome: "confirmed",
      override: {
        candidacyId: ids.candidacy,
        companyId: ids.company,
        contactSafetyCheckId: ids.contactSafety,
        continued: true,
        evaluationWorkItemId: ids.evaluation,
        personId: ids.person,
        resultId: ids.result,
        roleId: ids.role,
        sourcingRunId: ids.run,
        stateEventId: ids.stateEvent,
      },
    });

    const outcome = await confirmRecentContactOverrideAction(
      idleSourcingOverrideActionState,
      form(),
    );

    expect(outcome).toEqual({
      outcome: "confirmed",
      resultId: ids.result,
      status: "success",
    });
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        companyId: ids.company,
        contactSafetyCheckId: ids.contactSafety,
        expectedStateToken: "a".repeat(64),
        reason: "Client approved this exact shared contact.",
        recentMessageId: ids.message,
        resultId: ids.result,
        roleId: ids.role,
        runId: ids.run,
      }),
    );
    expect(mocks.confirm.mock.calls[0]?.[1].correlationId).toMatch(
      /^[0-9a-f-]{36}$/u,
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${ids.role}/sourcing`,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("rejects extra browser authority before opening the database", async () => {
    const data = form();
    data.set("scoringAllowance", "unbounded");

    await expect(
      confirmRecentContactOverrideAction(idleSourcingOverrideActionState, data),
    ).resolves.toMatchObject({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it("requires a nonempty reason before opening the database", async () => {
    const data = form();
    data.set("reason", "   ");

    await expect(
      confirmRecentContactOverrideAction(idleSourcingOverrideActionState, data),
    ).resolves.toMatchObject({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("keeps a suppression race closed and does not revalidate", async () => {
    mocks.confirm.mockResolvedValue({
      error: {
        code: "sourcing_surface_override_suppressed",
        kind: "conflict",
      },
      ok: false,
    });

    await expect(
      confirmRecentContactOverrideAction(
        idleSourcingOverrideActionState,
        form(),
      ),
    ).resolves.toMatchObject({ code: "suppressed", status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
