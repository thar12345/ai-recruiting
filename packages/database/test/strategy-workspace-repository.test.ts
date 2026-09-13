import { createHash } from "node:crypto";

import { strategyGenerationMappingContractId } from "@provena/application";
import {
  canonicalStrategyContentJson,
  canonicalStrategyContentJsonV2,
  canonicalStrategyGroundingJson,
  renderStrategyCriteriaV1,
  renderStrategyFiltersV1,
  renderStrategyFiltersV2,
  type StrategyContentV1,
  type StrategyContentV2,
  type StrategyGroundingManifestV1,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  createStrategyWorkspaceRepository,
  type StrategyWorkspaceQueryExecutor,
} from "../src/strategy-workspace-repository.js";

const ids = Object.freeze({
  actorAuth: "00000000-0000-4000-8000-000000000111",
  actorMember: "00000000-0000-4000-8000-000000000112",
  aiRun: "00000000-0000-4000-8000-000000000901",
  company: "00000000-0000-4000-8000-000000000401",
  companyBrain: "00000000-0000-4000-8000-000000000501",
  companyBrainVersion: "00000000-0000-4000-8000-000000000502",
  correlation: "00000000-0000-4000-8000-000000000801",
  job: "00000000-0000-4000-8000-000000000803",
  outbox: "00000000-0000-4000-8000-000000000804",
  prompt: "00000000-0000-4000-8000-000000000805",
  role: "00000000-0000-4000-8000-000000000301",
  roleBrain: "00000000-0000-4000-8000-000000000601",
  roleBrainVersion: "00000000-0000-4000-8000-000000000602",
  strategy: "00000000-0000-4000-8000-000000000701",
  version: "00000000-0000-4000-8000-000000000702",
});

const checksum = "a".repeat(64);
const strategyCrustdataMappingContractIdV2 =
  "crust-person-search-2025-11-01.strategy-filters-v2" as const;
const content: StrategyContentV1 = Object.freeze({
  criteria: {
    items: [
      {
        description: "Prioritize strong TypeScript experience.",
        effect: "positive",
        hardConstraintFilterIds: [],
        id: "typescript_depth",
        label: "TypeScript depth",
        magnitude: 3,
        ordinal: 0,
        weightLabel: "high",
      },
    ],
    schemaVersion: 1,
  },
  filters: {
    hardConstraints: [],
    root: {
      children: [
        {
          field: "skill",
          id: "must_have_typescript",
          kind: "text",
          match: "phrase",
          polarity: "include",
          value: "TypeScript",
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 1,
  },
});
const grounding: StrategyGroundingManifestV1 = Object.freeze({
  entries: [
    {
      block: "filters",
      itemKey: "must_have_typescript",
      sources: [
        {
          contentChecksum: checksum,
          sourceKey: "role_source_001",
          sourceKind: "role_brain_item",
        },
      ],
    },
    {
      block: "criteria",
      itemKey: "typescript_depth",
      sources: [
        {
          contentChecksum: checksum,
          sourceKey: "role_source_001",
          sourceKind: "role_brain_item",
        },
      ],
    },
  ],
  schemaVersion: 1,
});

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const strategyContentChecksum = sha256(
  canonicalStrategyContentJson(content, strategyGenerationMappingContractId),
);
const strategyGroundingChecksum = sha256(
  canonicalStrategyGroundingJson(grounding),
);
const contentV2: StrategyContentV2 = Object.freeze({
  ...content,
  filters: Object.freeze({ ...content.filters, schemaVersion: 2 }),
});
const strategyContentChecksumV2 = sha256(
  canonicalStrategyContentJsonV2(
    contentV2,
    strategyCrustdataMappingContractIdV2,
  ),
);

const workspace = Object.freeze({
  company: { id: ids.company, name: "Example", status: "active" },
  companyBrain: {
    coverageState: "partial",
    currentSchemaVersion: 2,
    currentVersionId: ids.companyBrainVersion,
    id: ids.companyBrain,
  },
  currentVersion: {
    aiRun: {
      id: ids.aiRun,
      inputTokenCount: 10,
      model: "unavailable-until-p5",
      outputTokenCount: 20,
      promptVersionId: ids.prompt,
      provider: "openai",
      usageMeasurementStatus: "reported",
    },
    companyBrainVersionId: ids.companyBrainVersion,
    content,
    contentChecksum: strategyContentChecksum,
    createdAt: "2026-09-03T12:00:00.000Z",
    creationChannel: "brain_generation",
    criteriaDisplayText: renderStrategyCriteriaV1(content.criteria),
    criteriaSchemaVersion: 1,
    filtersDisplayText: renderStrategyFiltersV1(content.filters),
    filtersSchemaVersion: 1,
    grounding,
    groundingChecksum: strategyGroundingChecksum,
    id: ids.version,
    initiatedByMemberId: ids.actorMember,
    mappingContractId: strategyGenerationMappingContractId,
    parentVersionId: null,
    reason: null,
    roleBrainVersionId: ids.roleBrainVersion,
    schemaVersion: 2,
    snapshotChecksum: strategyContentChecksum,
    versionNumber: 1,
  },
  generationEligible: false,
  generationRoutePools: null,
  latestApproval: null,
  regenerationReason: null,
  latestGeneration: {
    attemptNumber: 1,
    completedAt: "2026-09-03T12:00:00.000Z",
    correlationId: ids.correlation,
    createdAt: "2026-09-03T11:59:00.000Z",
    errorCode: null,
    executionAttemptCount: 1,
    heartbeatAt: "2026-09-03T12:00:00.000Z",
    jobId: ids.job,
    leaseExpiresAt: null,
    outboxEventId: ids.outbox,
    promptVersionId: ids.prompt,
    refusals: [],
    retryEligible: false,
    startedAt: "2026-09-03T11:59:30.000Z",
    status: "succeeded",
    triggerKind: "strategy_initial",
  },
  role: { id: ids.role, status: "draft", title: "Software Engineer" },
  roleBrain: {
    currentSchemaVersion: 1,
    currentVersionId: ids.roleBrainVersion,
    id: ids.roleBrain,
    latestApprovedVersionId: ids.roleBrainVersion,
  },
  state: "generated_unreviewed",
  strategy: { id: ids.strategy, lockVersion: 1 },
  unavailableReason: null,
});

const queuedWorkspace = Object.freeze({
  ...workspace,
  currentVersion: null,
  generationEligible: false,
  latestApproval: null,
  latestGeneration: {
    ...workspace.latestGeneration,
    completedAt: null,
    errorCode: null,
    executionAttemptCount: 0,
    heartbeatAt: null,
    leaseExpiresAt: null,
    startedAt: null,
    status: "pending",
  },
  state: "queued",
});

const input = Object.freeze({
  actorAuthUserId: ids.actorAuth,
  actorMemberId: ids.actorMember,
  roleId: ids.role,
});

const exactApproval = Object.freeze({
  approvedAt: "2026-09-03T12:05:00.000Z",
  approvedByMemberId: ids.actorMember,
  contentChecksum: workspace.currentVersion.contentChecksum,
  id: "00000000-0000-4000-8000-000000000703",
  versionId: ids.version,
});

describe("Strategy workspace repository", () => {
  it("strictly maps the stable P1 core workspace", async () => {
    const execute = vi
      .fn<StrategyWorkspaceQueryExecutor>()
      .mockResolvedValue([{ outcome: "ready", workspaceJson: workspace }]);
    const result =
      await createStrategyWorkspaceRepository(execute).loadWorkspace(input);
    expect(result).toMatchObject({
      outcome: "ready",
      workspace: {
        currentVersion: { id: ids.version, schemaVersion: 2 },
        latestGeneration: { jobId: ids.job, status: "succeeded" },
        state: "generated_unreviewed",
      },
    });
    if (!("workspace" in result)) throw new Error("invalid fixture");
    expect(result.workspace.currentVersion?.createdAt).toBeInstanceOf(Date);
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_role_strategy_workspace",
    );
  });

  it.each([
    "compatibility_review",
    "expansion_confirmed",
    "feedback_confirmed",
  ])(
    "maps an exact V2/V2 %s version for subsequent approval",
    async (creationChannel) => {
      const compatibilityWorkspace = {
        ...workspace,
        currentVersion: {
          ...workspace.currentVersion,
          aiRun: null,
          content: contentV2,
          contentChecksum: strategyContentChecksumV2,
          creationChannel,
          filtersDisplayText: renderStrategyFiltersV2(contentV2.filters),
          filtersSchemaVersion: 2,
          mappingContractId: strategyCrustdataMappingContractIdV2,
          reason: "Upgrade the reviewed Strategy to Filters V2.",
          snapshotChecksum: strategyContentChecksumV2,
          versionNumber: 2,
        },
        state: "changed_unreviewed",
      };
      await expect(
        createStrategyWorkspaceRepository(
          vi
            .fn()
            .mockResolvedValue([
              { outcome: "ready", workspaceJson: compatibilityWorkspace },
            ]),
        ).loadWorkspace(input),
      ).resolves.toMatchObject({
        outcome: "ready",
        workspace: {
          currentVersion: {
            content: { filters: { schemaVersion: 2 } },
            creationChannel,
            filtersSchemaVersion: 2,
            mappingContractId: strategyCrustdataMappingContractIdV2,
          },
          state: "changed_unreviewed",
        },
      });
    },
  );

  it("distinguishes fresh queued work from a scheduled execution retry", async () => {
    const fresh = await createStrategyWorkspaceRepository(
      vi
        .fn()
        .mockResolvedValue([
          { outcome: "ready", workspaceJson: queuedWorkspace },
        ]),
    ).loadWorkspace(input);
    expect(fresh).toMatchObject({
      outcome: "ready",
      workspace: { state: "queued" },
    });

    const retrying = await createStrategyWorkspaceRepository(
      vi.fn().mockResolvedValue([
        {
          outcome: "ready",
          workspaceJson: {
            ...queuedWorkspace,
            latestGeneration: {
              ...queuedWorkspace.latestGeneration,
              errorCode: "provider_timeout",
              executionAttemptCount: 1,
              heartbeatAt: "2026-09-03T12:00:00.000Z",
              startedAt: "2026-09-03T11:59:30.000Z",
            },
            state: "retrying",
          },
        },
      ]),
    ).loadWorkspace(input);
    expect(retrying).toMatchObject({
      outcome: "ready",
      workspace: { state: "retrying" },
    });

    const recoveredBeforeClaim = await createStrategyWorkspaceRepository(
      vi.fn().mockResolvedValue([
        {
          outcome: "ready",
          workspaceJson: {
            ...queuedWorkspace,
            latestGeneration: {
              ...queuedWorkspace.latestGeneration,
              errorCode: "workflow_start_delayed",
            },
            state: "retrying",
          },
        },
      ]),
    ).loadWorkspace(input);
    expect(recoveredBeforeClaim).toMatchObject({
      outcome: "ready",
      workspace: { state: "retrying" },
    });
  });

  it("accepts approval only for the exact current upstream-backed version", async () => {
    await expect(
      createStrategyWorkspaceRepository(
        vi.fn().mockResolvedValue([
          {
            outcome: "ready",
            workspaceJson: {
              ...workspace,
              latestApproval: exactApproval,
              state: "approved",
            },
          },
        ]),
      ).loadWorkspace(input),
    ).resolves.toMatchObject({
      outcome: "ready",
      workspace: { state: "approved" },
    });
  });

  it("maps the opaque effective snapshot checksum for a legacy version", async () => {
    const legacySnapshotChecksum = "f".repeat(64);
    const legacyWorkspace = {
      ...workspace,
      currentVersion: {
        ...workspace.currentVersion,
        aiRun: null,
        content: null,
        contentChecksum: null,
        creationChannel: null,
        criteriaSchemaVersion: null,
        filtersSchemaVersion: null,
        grounding: null,
        groundingChecksum: null,
        mappingContractId: null,
        schemaVersion: 1,
        snapshotChecksum: legacySnapshotChecksum,
      },
      latestGeneration: null,
      state: "stale",
    };
    await expect(
      createStrategyWorkspaceRepository(
        vi
          .fn()
          .mockResolvedValue([
            { outcome: "ready", workspaceJson: legacyWorkspace },
          ]),
      ).loadWorkspace(input),
    ).resolves.toMatchObject({
      outcome: "ready",
      workspace: {
        currentVersion: {
          contentChecksum: null,
          snapshotChecksum: legacySnapshotChecksum,
        },
      },
    });
  });

  it("returns to an eligible not-started state after cancelled initial work", async () => {
    const cancelledWorkspace = {
      ...queuedWorkspace,
      generationEligible: true,
      latestGeneration: {
        ...queuedWorkspace.latestGeneration,
        completedAt: "2026-09-03T12:00:00.000Z",
        errorCode: "requester_revoked",
        heartbeatAt: "2026-09-03T12:00:00.000Z",
        status: "cancelled",
      },
      state: "not_started",
    };
    await expect(
      createStrategyWorkspaceRepository(
        vi
          .fn()
          .mockResolvedValue([
            { outcome: "not_started", workspaceJson: cancelledWorkspace },
          ]),
      ).loadWorkspace(input),
    ).resolves.toMatchObject({
      outcome: "not_started",
      workspace: {
        generationEligible: true,
        latestGeneration: { status: "cancelled" },
        state: "not_started",
      },
    });
  });

  it("returns to not started when terminal work belongs to obsolete inputs", async () => {
    const obsoleteFailureWorkspace = {
      ...queuedWorkspace,
      generationEligible: true,
      latestGeneration: {
        ...queuedWorkspace.latestGeneration,
        completedAt: "2026-09-03T12:00:00.000Z",
        errorCode: "provider_refusal",
        executionAttemptCount: 1,
        heartbeatAt: "2026-09-03T12:00:00.000Z",
        startedAt: "2026-09-03T11:59:30.000Z",
        status: "failed",
      },
      state: "not_started",
    };
    await expect(
      createStrategyWorkspaceRepository(
        vi
          .fn()
          .mockResolvedValue([
            { outcome: "not_started", workspaceJson: obsoleteFailureWorkspace },
          ]),
      ).loadWorkspace(input),
    ).resolves.toMatchObject({
      outcome: "not_started",
      workspace: {
        generationEligible: true,
        latestGeneration: { retryEligible: false, status: "failed" },
        state: "not_started",
      },
    });
  });

  it("retains active work when workspace availability takes precedence", async () => {
    const unavailableWorkspace = {
      ...queuedWorkspace,
      state: "unavailable",
      unavailableReason: "prompt_unavailable",
    };
    await expect(
      createStrategyWorkspaceRepository(
        vi
          .fn()
          .mockResolvedValue([
            { outcome: "unavailable", workspaceJson: unavailableWorkspace },
          ]),
      ).loadWorkspace(input),
    ).resolves.toMatchObject({
      outcome: "unavailable",
      workspace: {
        latestGeneration: { status: "pending" },
        state: "unavailable",
        unavailableReason: "prompt_unavailable",
      },
    });
  });

  it("rejects unavailable active work without a reason", async () => {
    const error = new Error("sanitized unavailable");
    await expect(
      createStrategyWorkspaceRepository(
        vi.fn().mockResolvedValue([
          {
            outcome: "unavailable",
            workspaceJson: {
              ...queuedWorkspace,
              state: "unavailable",
              unavailableReason: null,
            },
          },
        ]),
        () => error,
      ).loadWorkspace(input),
    ).rejects.toBe(error);
  });

  it.each([
    { contentChecksum: "d".repeat(64) },
    { snapshotChecksum: "d".repeat(64) },
    { groundingChecksum: "e".repeat(64) },
    { filtersDisplayText: "Misleading filters" },
    { criteriaDisplayText: "Misleading criteria" },
  ])("rejects non-canonical Strategy version projection %#", async (patch) => {
    const error = new Error("sanitized unavailable");
    await expect(
      createStrategyWorkspaceRepository(
        vi.fn().mockResolvedValue([
          {
            outcome: "ready",
            workspaceJson: {
              ...workspace,
              currentVersion: { ...workspace.currentVersion, ...patch },
            },
          },
        ]),
        () => error,
      ).loadWorkspace(input),
    ).rejects.toBe(error);
  });

  it("maps an upstream-current version whose generation prompt is superseded", async () => {
    await expect(
      createStrategyWorkspaceRepository(
        vi.fn().mockResolvedValue([
          {
            outcome: "ready",
            workspaceJson: {
              ...workspace,
              generationEligible: true,
              latestApproval: exactApproval,
              regenerationReason: "prompt_superseded",
              state: "approved",
            },
          },
        ]),
      ).loadWorkspace(input),
    ).resolves.toMatchObject({
      outcome: "ready",
      workspace: {
        generationEligible: true,
        regenerationReason: "prompt_superseded",
        state: "approved",
      },
    });
  });

  it("maps the current version's measured and unmeasured route pools", async () => {
    await expect(
      createStrategyWorkspaceRepository(
        vi.fn().mockResolvedValue([
          {
            outcome: "ready",
            workspaceJson: {
              ...workspace,
              generationRoutePools: {
                routes: [
                  {
                    band: "too_broad",
                    poolState: "measured",
                    refinement: null,
                    routeId: "new_york",
                    totalCount: 56_643,
                  },
                  {
                    band: null,
                    poolState: "unmeasured",
                    refinement: null,
                    routeId: "connecticut",
                    totalCount: null,
                  },
                ],
                versionId: ids.version,
              },
            },
          },
        ]),
      ).loadWorkspace(input),
    ).resolves.toMatchObject({
      workspace: {
        generationRoutePools: {
          routes: [
            { band: "too_broad", poolState: "measured", totalCount: 56_643 },
            { band: null, poolState: "unmeasured", totalCount: null },
          ],
          versionId: ids.version,
        },
      },
    });
  });

  it("maps refused generation attempts and a route kept by a refused regeneration", async () => {
    await expect(
      createStrategyWorkspaceRepository(
        vi.fn().mockResolvedValue([
          {
            outcome: "ready",
            workspaceJson: {
              ...workspace,
              generationRoutePools: {
                routes: [
                  {
                    band: "too_broad",
                    poolState: "measured",
                    refinement: {
                      errorCode: "strategy_sources_invalid",
                      outcome: "regeneration_refused",
                      validationErrorCode:
                        "strategy_anti_pattern_coverage_invalid",
                    },
                    routeId: "new_york",
                    totalCount: 56_537,
                  },
                ],
                versionId: ids.version,
              },
              latestGeneration: {
                ...workspace.latestGeneration,
                refusals: [
                  {
                    errorCode: "strategy_sources_invalid",
                    executionAttemptNumber: 2,
                    iteration: 1,
                    validationErrorCode:
                      "strategy_anti_pattern_coverage_invalid",
                  },
                ],
              },
            },
          },
        ]),
      ).loadWorkspace(input),
    ).resolves.toMatchObject({
      workspace: {
        generationRoutePools: {
          routes: [
            {
              refinement: {
                outcome: "regeneration_refused",
                validationErrorCode: "strategy_anti_pattern_coverage_invalid",
              },
            },
          ],
        },
        latestGeneration: {
          refusals: [{ executionAttemptNumber: 2, iteration: 1 }],
        },
      },
    });
  });

  it.each([
    [
      "a refusal without a closed code",
      {
        ...workspace,
        latestGeneration: {
          ...workspace.latestGeneration,
          refusals: [
            {
              errorCode: "Not closed",
              executionAttemptNumber: 1,
              iteration: null,
              validationErrorCode: null,
            },
          ],
        },
      },
    ],
    [
      "a refused regeneration on a route inside the target",
      {
        ...workspace,
        generationRoutePools: {
          routes: [
            {
              band: "within_range",
              poolState: "measured",
              refinement: {
                errorCode: "strategy_sources_invalid",
                outcome: "regeneration_refused",
                validationErrorCode: null,
              },
              routeId: "core",
              totalCount: 900,
            },
          ],
          versionId: ids.version,
        },
      },
    ],
  ])("rejects %s", async (_label, workspaceJson) => {
    await expect(
      createStrategyWorkspaceRepository(
        vi.fn().mockResolvedValue([{ outcome: "ready", workspaceJson }]),
      ).loadWorkspace(input),
    ).rejects.toThrow();
  });

  const measuredRoute = {
    band: "within_range",
    poolState: "measured",
    refinement: null,
    routeId: "core",
    totalCount: 900,
  };
  it.each([
    [
      "route pools for another version",
      {
        ...workspace,
        generationRoutePools: {
          routes: [measuredRoute],
          versionId: ids.job,
        },
      },
    ],
    [
      "a band that disagrees with the count",
      {
        ...workspace,
        generationRoutePools: {
          routes: [{ ...measuredRoute, band: "too_broad" }],
          versionId: ids.version,
        },
      },
    ],
    [
      "an unmeasured route that carries a count",
      {
        ...workspace,
        generationRoutePools: {
          routes: [{ ...measuredRoute, band: null, poolState: "unmeasured" }],
          versionId: ids.version,
        },
      },
    ],
    ["an unknown reason", { ...workspace, regenerationReason: "prompt_old" }],
    [
      "eligibility on a current version without a reason",
      { ...workspace, generationEligible: true },
    ],
    [
      "a reason while the Brain inputs are stale",
      {
        ...workspace,
        generationEligible: true,
        regenerationReason: "prompt_superseded",
        roleBrain: { ...workspace.roleBrain, latestApprovedVersionId: null },
        state: "stale",
      },
    ],
    [
      "eligibility while generation is queued",
      {
        ...workspace,
        generationEligible: true,
        latestGeneration: queuedWorkspace.latestGeneration,
        regenerationReason: "contract_superseded",
        state: "queued",
      },
    ],
  ])("rejects %s", async (_label, workspaceJson) => {
    await expect(
      createStrategyWorkspaceRepository(
        vi.fn().mockResolvedValue([{ outcome: "ready", workspaceJson }]),
      ).loadWorkspace(input),
    ).rejects.toThrow();
  });

  it("marks a current Strategy stale when the current Role Brain is no longer approved", async () => {
    await expect(
      createStrategyWorkspaceRepository(
        vi.fn().mockResolvedValue([
          {
            outcome: "ready",
            workspaceJson: {
              ...workspace,
              roleBrain: {
                ...workspace.roleBrain,
                latestApprovedVersionId: null,
              },
              state: "stale",
            },
          },
        ]),
      ).loadWorkspace(input),
    ).resolves.toMatchObject({
      outcome: "ready",
      workspace: { state: "stale" },
    });
  });

  it.each(["actor_forbidden", "not_found"] as const)(
    "maps %s only when content is absent",
    async (outcome) => {
      await expect(
        createStrategyWorkspaceRepository(
          vi.fn().mockResolvedValue([{ outcome, workspaceJson: null }]),
        ).loadWorkspace(input),
      ).resolves.toEqual({ outcome });
    },
  );

  it.each([
    { ...workspace, extra: "unsafe" },
    {
      ...workspace,
      currentVersion: { ...workspace.currentVersion, content: {} },
    },
    { ...workspace, state: "conflict" },
    { ...workspace, state: "approved" },
    {
      ...workspace,
      companyBrain: {
        ...workspace.companyBrain,
        currentVersionId: "00000000-0000-4000-8000-000000000599",
      },
      latestApproval: exactApproval,
      state: "approved",
    },
    {
      ...workspace,
      latestApproval: exactApproval,
      roleBrain: {
        ...workspace.roleBrain,
        latestApprovedVersionId: null,
      },
      state: "approved",
    },
    {
      ...workspace,
      latestApproval: exactApproval,
      state: "generated_unreviewed",
    },
    { ...workspace, state: "not_started" },
    {
      ...workspace,
      company: { ...workspace.company, status: "archived" },
    },
    {
      ...workspace,
      role: { ...workspace.role, status: "archived" },
    },
    { ...workspace, currentVersion: null },
    {
      ...workspace,
      latestGeneration: {
        ...workspace.latestGeneration,
        completedAt: null,
      },
    },
    {
      ...workspace,
      latestGeneration: {
        ...workspace.latestGeneration,
        retryEligible: true,
      },
    },
    {
      ...workspace,
      role: {
        ...workspace.role,
        id: "00000000-0000-4000-8000-000000000399",
      },
    },
    {
      ...queuedWorkspace,
      latestGeneration: {
        ...queuedWorkspace.latestGeneration,
        executionAttemptCount: 1,
      },
    },
    {
      ...queuedWorkspace,
      latestGeneration: {
        ...queuedWorkspace.latestGeneration,
        executionAttemptCount: 1,
        heartbeatAt: "2026-09-03T12:00:00.000Z",
        startedAt: "2026-09-03T11:59:30.000Z",
      },
      state: "retrying",
    },
    {
      ...queuedWorkspace,
      latestGeneration: {
        ...queuedWorkspace.latestGeneration,
        completedAt: "2026-09-03T12:00:00.000Z",
        errorCode: null,
        status: "failed",
      },
      state: "failed",
    },
    {
      ...queuedWorkspace,
      latestGeneration: {
        ...queuedWorkspace.latestGeneration,
        errorCode: "provider_timeout",
        executionAttemptCount: 1,
        heartbeatAt: "2026-09-03T12:00:00.000Z",
        leaseExpiresAt: "2026-09-03T12:02:00.000Z",
        startedAt: "2026-09-03T11:59:30.000Z",
        status: "processing",
      },
      state: "processing",
    },
  ])(
    "rejects malformed or inconsistent nested state %#",
    async (workspaceJson) => {
      const error = new Error("sanitized unavailable");
      await expect(
        createStrategyWorkspaceRepository(
          vi.fn().mockResolvedValue([{ outcome: "ready", workspaceJson }]),
          () => error,
        ).loadWorkspace(input),
      ).rejects.toBe(error);
    },
  );

  it("rejects invalid actor input before querying", async () => {
    const execute = vi.fn();
    await expect(
      createStrategyWorkspaceRepository(execute).loadWorkspace({
        ...input,
        actorMemberId: "invalid",
      }),
    ).rejects.toThrow("Strategy workspace database unavailable.");
    expect(execute).not.toHaveBeenCalled();
  });
});
