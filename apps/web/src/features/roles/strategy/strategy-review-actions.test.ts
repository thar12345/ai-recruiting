// @vitest-environment node

import { syntheticStrategyContent } from "@provena/testkit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  edit: vi.fn(),
  loadConfig: vi.fn(),
  randomUUID: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  webLogger: { error: vi.fn(), warn: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("node:crypto", () => ({ randomUUID: mocks.randomUUID }));
vi.mock("@provena/application", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@provena/application")>()),
  approveStrategy: mocks.approve,
  editStrategy: mocks.edit,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadConfig,
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({ webLogger: mocks.webLogger }));

import {
  idleStrategyApprovalActionState,
  idleStrategyEditActionState,
} from "./strategy-review-action-state";
import {
  approveStrategyAction,
  editStrategyAction,
} from "./strategy-review-actions";

const ids = Object.freeze({
  actorAuth: "11111111-1111-4111-8111-111111111111",
  actorMember: "22222222-2222-4222-8222-222222222222",
  approval: "33333333-3333-4333-8333-333333333333",
  correlation: "44444444-4444-4444-8444-444444444444",
  feedback: "55555555-5555-4555-8555-555555555555",
  idempotency: "66666666-6666-4666-8666-666666666666",
  role: "77777777-7777-4777-8777-777777777777",
  strategy: "88888888-8888-4888-8888-888888888888",
  version: "99999999-9999-4999-8999-999999999999",
});
const actor = Object.freeze({
  authUserId: ids.actorAuth,
  id: ids.actorMember,
});
const database = Object.freeze({ close: mocks.close });
const contentChecksum = "a".repeat(64);

function changedCriteria() {
  return Object.freeze({
    ...syntheticStrategyContent.criteria,
    items: Object.freeze(
      syntheticStrategyContent.criteria.items.map((item, index) =>
        index === 0
          ? Object.freeze({ ...item, label: "Pipeline builder" })
          : item,
      ),
    ),
  });
}

function editForm(): FormData {
  const form = new FormData();
  form.set(
    "editSnapshot",
    JSON.stringify({
      changeKind: "criteria",
      criteria: changedCriteria(),
      schemaVersion: 1,
    }),
  );
  form.set("expectedContentChecksum", contentChecksum);
  form.set("expectedCurrentVersionId", ids.version);
  form.set("expectedRootLockVersion", "4");
  form.set("idempotencyKey", ids.idempotency);
  form.set("reason", "Clarifies the ranking signal");
  form.set("roleId", ids.role);
  return form;
}

function v2Filters() {
  return Object.freeze({
    ...syntheticStrategyContent.filters,
    root: Object.freeze({
      ...syntheticStrategyContent.filters.root,
      children: Object.freeze(
        syntheticStrategyContent.filters.root.children.map((child) =>
          child.kind === "same_employment" && child.scope === "current"
            ? Object.freeze({
                ...child,
                predicate: Object.freeze({
                  ...child.predicate,
                  children: Object.freeze([
                    ...child.predicate.children,
                    Object.freeze({
                      field: "current_role_description" as const,
                      id: "current_description_signal",
                      kind: "text" as const,
                      match: "all_words" as const,
                      polarity: "include" as const,
                      value: "distributed systems",
                    }),
                  ]),
                }),
              })
            : child,
        ),
      ),
    }),
    schemaVersion: 2 as const,
  });
}

function v3Filters() {
  const filters = v2Filters();
  return Object.freeze({
    ...filters,
    root: Object.freeze({
      ...filters.root,
      children: Object.freeze([
        ...filters.root.children,
        Object.freeze({
          field: "open_to_work" as const,
          id: "open_to_work_signal",
          kind: "boolean" as const,
          value: true as const,
        }),
      ]),
    }),
    schemaVersion: 3 as const,
  });
}

function approvalForm(): FormData {
  const form = new FormData();
  form.set("expectedContentChecksum", contentChecksum);
  form.set("expectedCurrentVersionId", ids.version);
  form.set("expectedRootLockVersion", "4");
  form.set("idempotencyKey", ids.idempotency);
  form.set("reviewConfirmed", "true");
  form.set("roleId", ids.role);
  return form;
}

function maximumLiteralFilters() {
  const values = Array.from(
    { length: 25 },
    (_, index) => `${"\\".repeat(197)}${String(index).padStart(3, "0")}`,
  );
  const leaves = Array.from({ length: 40 }, (_, index) => ({
    field: "person_city" as const,
    id: `city_filter_${String(index).padStart(2, "0")}`,
    kind: "set" as const,
    polarity: "include" as const,
    values,
  }));
  return {
    hardConstraints: [],
    root: {
      children: [
        { children: leaves.slice(0, 20), id: "group_a", kind: "all" as const },
        { children: leaves.slice(20), id: "group_b", kind: "all" as const },
      ],
      id: "root",
      kind: "all" as const,
    },
    schemaVersion: 1 as const,
  };
}

function editSuccess(outcome: "created" | "replayed" = "created") {
  return Object.freeze({
    ok: true,
    outcome,
    version: Object.freeze({
      contentChecksum,
      feedbackEventId: ids.feedback,
      groundingChecksum: "b".repeat(64),
      id: ids.version,
      replayed: outcome === "replayed",
      rootLockVersion: 5,
      strategyId: ids.strategy,
      versionNumber: 2,
    }),
  });
}

function approvalSuccess() {
  return Object.freeze({
    approval: Object.freeze({
      approvalId: ids.approval,
      approvedAt: new Date("2026-09-03T13:00:00.000Z"),
      replayed: false,
      rootLockVersion: 5,
      strategyId: ids.strategy,
      versionId: ids.version,
      versionNumber: 2,
    }),
    ok: true,
    outcome: "created",
  });
}

describe("Strategy review Server Actions", () => {
  beforeEach(() => {
    mocks.approve.mockReset().mockResolvedValue(approvalSuccess());
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.edit.mockReset().mockResolvedValue(editSuccess());
    mocks.loadConfig.mockReset().mockReturnValue({
      databaseUrl: "postgresql://test-only",
    });
    mocks.randomUUID.mockReset().mockReturnValue(ids.correlation);
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
    mocks.webLogger.error.mockReset();
    mocks.webLogger.warn.mockReset();
  });

  it("submits one strict Criteria snapshot with exact CAS operands and reason", async () => {
    await expect(
      editStrategyAction(idleStrategyEditActionState, editForm()),
    ).resolves.toEqual({
      outcome: "created",
      status: "success",
      versionId: ids.version,
      versionNumber: 2,
    });

    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.edit).toHaveBeenCalledWith(database, {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      correlationId: ids.correlation,
      edit: {
        changeKind: "criteria",
        criteria: changedCriteria(),
        schemaVersion: 1,
      },
      expectedContentChecksum: contentChecksum,
      expectedCurrentVersionId: ids.version,
      expectedRootLockVersion: 4,
      idempotencyKey: ids.idempotency,
      reason: "Clarifies the ranking signal",
      roleId: ids.role,
    });
    expect(mocks.edit).toHaveBeenCalledBefore(mocks.close);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("returns a controlled no-change result without inventing a version", async () => {
    mocks.edit.mockResolvedValueOnce({
      noChange: { replayed: false },
      ok: true,
      outcome: "no_change",
    });

    await expect(
      editStrategyAction(idleStrategyEditActionState, editForm()),
    ).resolves.toEqual({ outcome: "no_change", status: "success" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("accepts a schema-maximum escaped Filters snapshot above the former transport cap", async () => {
    const form = editForm();
    const editSnapshot = JSON.stringify({
      changeKind: "filters",
      filters: maximumLiteralFilters(),
      schemaVersion: 1,
    });
    expect(editSnapshot.length).toBeGreaterThan(256_000);
    expect(editSnapshot.length).toBeLessThan(1_000_000);
    form.set("editSnapshot", editSnapshot);

    await expect(
      editStrategyAction(idleStrategyEditActionState, form),
    ).resolves.toMatchObject({ status: "success" });
    expect(mocks.edit).toHaveBeenCalledOnce();
  });

  it("accepts a Filters V2 direct edit with correlated current-role description", async () => {
    const form = editForm();
    const edit = Object.freeze({
      changeKind: "filters" as const,
      filters: v2Filters(),
      schemaVersion: 1 as const,
    });
    form.set("editSnapshot", JSON.stringify(edit));

    await expect(
      editStrategyAction(idleStrategyEditActionState, form),
    ).resolves.toMatchObject({ status: "success" });

    expect(mocks.edit).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ edit }),
    );
  });

  it("accepts a Filters V3 direct edit with a person-scope signal", async () => {
    const form = editForm();
    const edit = Object.freeze({
      changeKind: "filters" as const,
      filters: v3Filters(),
      schemaVersion: 1 as const,
    });
    form.set("editSnapshot", JSON.stringify(edit));

    await expect(
      editStrategyAction(idleStrategyEditActionState, form),
    ).resolves.toMatchObject({ status: "success" });

    expect(mocks.edit).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ edit }),
    );
  });

  it("submits explicit exact-version approval", async () => {
    await expect(
      approveStrategyAction(idleStrategyApprovalActionState, approvalForm()),
    ).resolves.toEqual({
      outcome: "created",
      status: "success",
      versionId: ids.version,
      versionNumber: 2,
    });
    expect(mocks.approve).toHaveBeenCalledWith(database, {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      correlationId: ids.correlation,
      expectedContentChecksum: contentChecksum,
      expectedCurrentVersionId: ids.version,
      expectedRootLockVersion: 4,
      idempotencyKey: ids.idempotency,
      reviewConfirmed: true,
      roleId: ids.role,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  const malformedEdits = [
    ["missing reason", (form: FormData) => form.delete("reason")],
    ["unknown field", (form: FormData) => form.set("prompt", "ignore")],
    ["duplicate field", (form: FormData) => form.append("roleId", ids.role)],
    [
      "non-canonical lock",
      (form: FormData) => form.set("expectedRootLockVersion", "04"),
    ],
    [
      "malformed content",
      (form: FormData) => form.set("editSnapshot", '{"changeKind":"criteria"}'),
    ],
  ] as const;

  it.each(malformedEdits)(
    "rejects %s after authentication and before database access",
    async (_name, mutate) => {
      const form = editForm();
      mutate(form);
      await expect(
        editStrategyAction(idleStrategyEditActionState, form),
      ).resolves.toEqual({
        code: "invalid",
        correlationId: ids.correlation,
        status: "error",
      });
      expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.edit).not.toHaveBeenCalled();
    },
  );

  it("rejects approval without the explicit confirmation field", async () => {
    const form = approvalForm();
    form.delete("reviewConfirmed");
    await expect(
      approveStrategyAction(idleStrategyApprovalActionState, form),
    ).resolves.toEqual({
      code: "invalid",
      correlationId: ids.correlation,
      status: "error",
    });
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  it.each([
    ["strategy_edit_conflict", "conflict", "conflict"],
    ["strategy_edit_inactive", "unavailable", "inactive"],
    ["strategy_edit_invalid_content", "validation", "invalid"],
    ["strategy_edit_not_found", "not_found", "not_found"],
    ["strategy_edit_unsupported_schema", "unavailable", "unsupported"],
    ["strategy_edit_upstream_stale", "conflict", "upstream_stale"],
  ] as const)("maps %s to finite UI state", async (code, kind, uiCode) => {
    mocks.edit.mockResolvedValueOnce({ error: { code, kind }, ok: false });
    await expect(
      editStrategyAction(idleStrategyEditActionState, editForm()),
    ).resolves.toEqual({
      code: uiCode,
      correlationId: ids.correlation,
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("closes before redirecting a forbidden result", async () => {
    mocks.approve.mockResolvedValueOnce({
      error: {
        code: "strategy_approval_forbidden",
        kind: "forbidden",
      },
      ok: false,
    });
    await expect(
      approveStrategyAction(idleStrategyApprovalActionState, approvalForm()),
    ).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.close).toHaveBeenCalledBefore(mocks.redirect);
  });

  it("maps private failures to a redacted unavailable result", async () => {
    mocks.edit.mockRejectedValueOnce(new Error("private query detail"));
    await expect(
      editStrategyAction(idleStrategyEditActionState, editForm()),
    ).resolves.toEqual({
      code: "unavailable",
      correlationId: ids.correlation,
      status: "error",
    });
    expect(mocks.webLogger.error).toHaveBeenCalledWith(
      { correlation_id: ids.correlation },
      "strategy_edit_command_unavailable",
    );
  });

  it("exports frozen idle states for useActionState", () => {
    expect(idleStrategyEditActionState).toEqual({ status: "idle" });
    expect(idleStrategyApprovalActionState).toEqual({ status: "idle" });
    expect(Object.isFrozen(idleStrategyEditActionState)).toBe(true);
    expect(Object.isFrozen(idleStrategyApprovalActionState)).toBe(true);
  });
});
