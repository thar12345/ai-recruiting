// @vitest-environment node
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => undefined,
}));

import {
  strategyCrustdataMappingContractId,
  strategyCrustdataMappingContractIdV2,
} from "@provena/contracts";
import { syntheticStrategyContent } from "@provena/testkit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCompatibility: vi.fn(),
  loadConfig: vi.fn(),
  loadCoverage: vi.fn(),
  loadReadiness: vi.fn(),
  plan: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  webLogger: { error: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@provena/application")>()),
  planStrategyCompatibilityReview: mocks.plan,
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

import { loadStrategyExecutionPanelData } from "./strategy-execution-data";

const ids = Object.freeze({
  actorAuth: "11111111-1111-4111-8111-111111111111",
  actorMember: "22222222-2222-4222-8222-222222222222",
  companyBrain: "33333333-3333-4333-8333-333333333333",
  role: "44444444-4444-4444-8444-444444444444",
  roleBrain: "55555555-5555-4555-8555-555555555555",
  strategy: "66666666-6666-4666-8666-666666666666",
  version: "77777777-7777-4777-8777-777777777777",
});
const actor = Object.freeze({ authUserId: ids.actorAuth, id: ids.actorMember });
const v2Content = Object.freeze({
  ...syntheticStrategyContent,
  filters: Object.freeze({
    ...syntheticStrategyContent.filters,
    schemaVersion: 2 as const,
  }),
});
const v3Content = Object.freeze({
  ...syntheticStrategyContent,
  filters: Object.freeze({
    ...syntheticStrategyContent.filters,
    schemaVersion: 3 as const,
  }),
});
const base = Object.freeze({
  companyBrainVersionId: ids.companyBrain,
  content: syntheticStrategyContent,
  contentChecksum: "a".repeat(64),
  filtersSchemaVersion: 1 as const,
  mappingContractId: strategyCrustdataMappingContractId,
  roleBrainVersionId: ids.roleBrain,
  rootLockVersion: 4,
  strategyId: ids.strategy,
  strategyVersionId: ids.version,
});
const database = Object.freeze({
  close: mocks.close,
  loadCompatibilityReviewBase: mocks.loadCompatibility,
  loadStrategyExecutionReadiness: mocks.loadReadiness,
  loadStrategyLocationRuleCoverage: mocks.loadCoverage,
});

describe("loadStrategyExecutionPanelData", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-08T21:17:00.000Z"));
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadCompatibility.mockReset().mockResolvedValue({
      outcome: "not_found",
    });
    mocks.loadConfig.mockReset().mockReturnValue({
      databaseUrl: "postgresql://test-only",
    });
    mocks.loadCoverage.mockReset().mockResolvedValue({
      locationRuleCovered: true,
      outcome: "loaded",
      strategyVersionId: ids.version,
    });
    mocks.loadReadiness.mockReset().mockResolvedValue({
      compiled: Object.freeze({}),
      exactVersionId: ids.version,
      expectedMissingCandidateEvidence: Object.freeze([]),
      outcome: "supported",
    });
    mocks.plan.mockReset();
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
    mocks.webLogger.error.mockReset();
  });

  afterEach(() => vi.useRealTimers());

  it("projects the assessed exact version without exposing compiled provider input", async () => {
    await expect(loadStrategyExecutionPanelData(ids.role)).resolves.toEqual({
      compatibility: { outcome: "not_required" },
      locationRuleCoverage: {
        locationRuleCovered: true,
        strategyVersionId: ids.version,
      },
      readiness: {
        exactVersionId: ids.version,
        expectedMissingCandidateEvidence: [],
        outcome: "supported",
      },
      status: "ready",
    });

    expect(mocks.loadReadiness).toHaveBeenCalledWith({
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      roleId: ids.role,
    });
    expect(mocks.loadCoverage).toHaveBeenCalledWith({
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      roleId: ids.role,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("keeps readiness visible when the independent coverage read fails", async () => {
    mocks.loadCoverage.mockRejectedValueOnce(new Error("private query"));

    await expect(loadStrategyExecutionPanelData(ids.role)).resolves.toEqual(
      expect.objectContaining({
        locationRuleCoverage: null,
        readiness: expect.objectContaining({ outcome: "supported" }),
        status: "ready",
      }),
    );
    mocks.loadCoverage.mockResolvedValueOnce({ outcome: "forbidden" });
    await expect(loadStrategyExecutionPanelData(ids.role)).resolves.toEqual(
      expect.objectContaining({ locationRuleCoverage: null, status: "ready" }),
    );
  });

  it("plans and renders a visible V1 to V3 repair from the server-loaded base", async () => {
    mocks.loadReadiness.mockResolvedValueOnce({
      blockers: Object.freeze([]),
      exactVersionId: ids.version,
      expectedMissingCandidateEvidence: Object.freeze([]),
      outcome: "repair_required",
    });
    mocks.loadCompatibility.mockResolvedValueOnce({ base, outcome: "loaded" });
    mocks.plan.mockResolvedValueOnce({
      afterState: v3Content,
      diffs: Object.freeze([
        Object.freeze({
          afterCanonicalJson: "after-private-canonical",
          beforeCanonicalJson: "before-private-canonical",
          block: "filters" as const,
        }),
      ]),
      outcome: "proposed",
      proposalChecksum: "b".repeat(64),
      warnings: Object.freeze([]),
    });

    const result = await loadStrategyExecutionPanelData(ids.role);

    expect(result).toMatchObject({
      compatibility: {
        base: {
          expectedContentChecksum: "a".repeat(64),
          expectedCurrentVersionId: ids.version,
          expectedFiltersSchemaVersion: 1,
          expectedMappingContractId: strategyCrustdataMappingContractId,
          expectedRootLockVersion: 4,
          roleId: ids.role,
        },
        outcome: "proposed",
        proposalChecksum: "b".repeat(64),
      },
      readiness: { outcome: "repair_required" },
      status: "ready",
    });
    if (
      result.status === "ready" &&
      result.compatibility.outcome === "proposed"
    ) {
      expect(result.compatibility.changes[0]?.before).toContain("Targeting:");
      expect(result.compatibility.changes[0]?.after).toContain("Targeting:");
    }
    expect(mocks.plan).toHaveBeenCalledWith({
      asOfDateUtc: "2026-09-08",
      baseContent: syntheticStrategyContent,
      baseContentChecksum: "a".repeat(64),
      baseFiltersSchemaVersion: 1,
      baseMappingContractId: strategyCrustdataMappingContractId,
      baseStrategyVersionId: ids.version,
    });
  });

  it("proposes Filters V3 from a Filters V2 base without a correlation warning", async () => {
    mocks.loadReadiness.mockResolvedValueOnce({
      blockers: Object.freeze([]),
      exactVersionId: ids.version,
      expectedMissingCandidateEvidence: Object.freeze([]),
      outcome: "repair_required",
    });
    mocks.loadCompatibility.mockResolvedValueOnce({
      base: Object.freeze({
        ...base,
        content: v2Content,
        filtersSchemaVersion: 2 as const,
        mappingContractId: strategyCrustdataMappingContractIdV2,
      }),
      outcome: "loaded",
    });
    mocks.plan.mockResolvedValueOnce({
      afterState: v3Content,
      diffs: Object.freeze([
        Object.freeze({
          afterCanonicalJson: "after-private-canonical",
          beforeCanonicalJson: "before-private-canonical",
          block: "filters" as const,
        }),
      ]),
      outcome: "proposed",
      proposalChecksum: "c".repeat(64),
      warnings: Object.freeze([]),
    });

    const result = await loadStrategyExecutionPanelData(ids.role);

    expect(result).toMatchObject({
      compatibility: {
        base: {
          expectedFiltersSchemaVersion: 2,
          expectedMappingContractId: strategyCrustdataMappingContractIdV2,
        },
        outcome: "proposed",
        proposalChecksum: "c".repeat(64),
        warnings: [],
      },
      status: "ready",
    });
    if (
      result.status === "ready" &&
      result.compatibility.outcome === "proposed"
    ) {
      expect(result.compatibility.changes).toEqual([
        {
          after: expect.stringContaining("Targeting:"),
          before: expect.stringContaining("Targeting:"),
          block: "filters",
        },
      ]);
    }
    expect(mocks.plan).toHaveBeenCalledWith(
      expect.objectContaining({
        baseFiltersSchemaVersion: 2,
        baseMappingContractId: strategyCrustdataMappingContractIdV2,
      }),
    );
  });

  it("closes before redirecting a forbidden execution read", async () => {
    mocks.loadReadiness.mockResolvedValueOnce({ outcome: "forbidden" });

    await expect(loadStrategyExecutionPanelData(ids.role)).rejects.toThrow(
      "redirect:/not-authorized",
    );

    expect(mocks.close).toHaveBeenCalledBefore(mocks.redirect);
    expect(mocks.loadCompatibility).not.toHaveBeenCalled();
    expect(mocks.loadCoverage).not.toHaveBeenCalled();
  });

  it("degrades readiness failures without taking down the Strategy workspace", async () => {
    mocks.loadReadiness.mockRejectedValueOnce(new Error("private query"));

    await expect(loadStrategyExecutionPanelData(ids.role)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.webLogger.error).toHaveBeenCalledWith(
      { correlation_id: expect.stringMatching(/^[0-9a-f-]{36}$/u) },
      "strategy_execution_load_failed",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("does not catch the authentication boundary", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(
      new Error("redirect:/login"),
    );

    await expect(loadStrategyExecutionPanelData(ids.role)).rejects.toThrow(
      "redirect:/login",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
