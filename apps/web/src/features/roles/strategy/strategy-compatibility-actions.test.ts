// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  confirm: vi.fn(),
  createDatabase: vi.fn(),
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
  confirmStrategyCompatibilityReview: mocks.confirm,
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

import { confirmStrategyCompatibilityAction } from "./strategy-compatibility-actions";
import { idleStrategyCompatibilityActionState } from "./strategy-execution-state";

const ids = Object.freeze({
  actorAuth: "11111111-1111-4111-8111-111111111111",
  actorMember: "22222222-2222-4222-8222-222222222222",
  correlation: "33333333-3333-4333-8333-333333333333",
  idempotency: "44444444-4444-4444-8444-444444444444",
  role: "55555555-5555-4555-8555-555555555555",
  version: "66666666-6666-4666-8666-666666666666",
  successor: "77777777-7777-4777-8777-777777777777",
});
const database = Object.freeze({ close: mocks.close });

function form(): FormData {
  const value = new FormData();
  value.set("expectedContentChecksum", "a".repeat(64));
  value.set("expectedCurrentVersionId", ids.version);
  value.set("expectedFiltersSchemaVersion", "1");
  value.set(
    "expectedMappingContractId",
    "crust-person-search-2025-11-01.strategy-filters-v1",
  );
  value.set("expectedRootLockVersion", "8");
  value.set("idempotencyKey", ids.idempotency);
  value.set("proposalChecksum", "b".repeat(64));
  value.set("reason", "Correlate current employment evidence");
  value.set("roleId", ids.role);
  value.set("warningAcknowledged", "true");
  return value;
}

describe("confirmStrategyCompatibilityAction", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-08T14:00:00.000Z"));
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.confirm.mockReset().mockResolvedValue({
      ok: true,
      outcome: "created",
      version: {
        contentChecksum: "c".repeat(64),
        feedbackEventId: "88888888-8888-4888-8888-888888888888",
        id: ids.successor,
        number: 4,
        rootLockVersion: 9,
      },
    });
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadConfig.mockReset().mockReturnValue({
      databaseUrl: "postgresql://test-only",
    });
    mocks.randomUUID.mockReset().mockReturnValue(ids.correlation);
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue({
      authUserId: ids.actorAuth,
      id: ids.actorMember,
    });
    mocks.webLogger.error.mockReset();
    mocks.webLogger.warn.mockReset();
  });

  afterEach(() => vi.useRealTimers());

  it("submits exact identities and checksum without a browser after-state", async () => {
    await expect(
      confirmStrategyCompatibilityAction(
        idleStrategyCompatibilityActionState,
        form(),
      ),
    ).resolves.toEqual({
      outcome: "created",
      status: "success",
      versionId: ids.successor,
      versionNumber: 4,
    });

    expect(mocks.confirm).toHaveBeenCalledWith(database, {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      asOfDateUtc: "2026-09-08",
      correlationId: ids.correlation,
      expectedContentChecksum: "a".repeat(64),
      expectedCurrentVersionId: ids.version,
      expectedFiltersSchemaVersion: 1,
      expectedMappingContractId:
        "crust-person-search-2025-11-01.strategy-filters-v1",
      expectedRootLockVersion: 8,
      idempotencyKey: ids.idempotency,
      proposalChecksum: "b".repeat(64),
      reason: "Correlate current employment evidence",
      roleId: ids.role,
      warningAcknowledged: true,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("accepts the exact Filters V2 base pair", async () => {
    const value = form();
    value.set("expectedFiltersSchemaVersion", "2");
    value.set(
      "expectedMappingContractId",
      "crust-person-search-2025-11-01.strategy-filters-v2",
    );
    await expect(
      confirmStrategyCompatibilityAction(
        idleStrategyCompatibilityActionState,
        value,
      ),
    ).resolves.toMatchObject({ outcome: "created", status: "success" });
    expect(mocks.confirm).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        expectedFiltersSchemaVersion: 2,
        expectedMappingContractId:
          "crust-person-search-2025-11-01.strategy-filters-v2",
      }),
    );
  });

  it.each([
    ["browser after-state", (value: FormData) => value.set("afterState", "{}")],
    [
      "duplicate identity",
      (value: FormData) => value.append("roleId", ids.role),
    ],
    [
      "missing warning acknowledgement",
      (value: FormData) => value.delete("warningAcknowledged"),
    ],
    [
      "non-canonical lock",
      (value: FormData) => value.set("expectedRootLockVersion", "08"),
    ],
    [
      "wrong mapping",
      (value: FormData) =>
        value.set("expectedMappingContractId", "provider-private-mapping"),
    ],
    [
      "mismatched Filters contract pair",
      (value: FormData) => value.set("expectedFiltersSchemaVersion", "2"),
    ],
    [
      "already current Filters V3 base",
      (value: FormData) => {
        value.set("expectedFiltersSchemaVersion", "3");
        value.set(
          "expectedMappingContractId",
          "crust-person-search-2025-11-01.strategy-filters-v3",
        );
      },
    ],
    [
      "overlong reason",
      (value: FormData) => value.set("reason", "x".repeat(501)),
    ],
  ] as const)("rejects %s before opening a database", async (_name, mutate) => {
    const value = form();
    mutate(value);
    await expect(
      confirmStrategyCompatibilityAction(
        idleStrategyCompatibilityActionState,
        value,
      ),
    ).resolves.toEqual({
      code: "invalid",
      correlationId: ids.correlation,
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it("redirects a forbidden result only after closing", async () => {
    mocks.confirm.mockResolvedValueOnce({
      error: {
        code: "strategy_compatibility_forbidden",
        kind: "forbidden",
      },
      ok: false,
    });
    await expect(
      confirmStrategyCompatibilityAction(
        idleStrategyCompatibilityActionState,
        form(),
      ),
    ).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.close).toHaveBeenCalledBefore(mocks.redirect);
  });

  it("redacts private failures into a correlated unavailable state", async () => {
    mocks.confirm.mockRejectedValueOnce(new Error("private query detail"));
    await expect(
      confirmStrategyCompatibilityAction(
        idleStrategyCompatibilityActionState,
        form(),
      ),
    ).resolves.toEqual({
      code: "unavailable",
      correlationId: ids.correlation,
      status: "error",
    });
    expect(mocks.webLogger.error).toHaveBeenCalledWith(
      { correlation_id: ids.correlation },
      "strategy_compatibility_command_unavailable",
    );
  });
});
