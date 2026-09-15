import type {
  StrategyWorkspaceGenerationSnapshot,
  StrategyWorkspaceSnapshot,
  StrategyWorkspaceVersionSnapshot,
} from "@provena/application";
import {
  syntheticStrategyContent,
  syntheticStrategyGrounding,
} from "@provena/testkit";
import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  confirmCompatibility: vi.fn(),
  checkIndexedValues: vi.fn(),
  edit: vi.fn(),
  refresh: vi.fn(),
  request: vi.fn(),
  retry: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock("@/features/roles/strategy/strategy-generation-actions", () => ({
  requestStrategyGenerationAction: mocks.request,
  retryStrategyGenerationAction: mocks.retry,
}));

vi.mock("@/features/roles/strategy/strategy-review-actions", () => ({
  approveStrategyAction: mocks.approve,
  editStrategyAction: mocks.edit,
}));

vi.mock("@/features/roles/strategy/strategy-compatibility-actions", () => ({
  confirmStrategyCompatibilityAction: mocks.confirmCompatibility,
}));

vi.mock("@/features/roles/strategy/strategy-indexed-preflight-actions", () => ({
  checkStrategyIndexedValuesAction: mocks.checkIndexedValues,
}));

vi.mock("@/features/roles/strategy/strategy-pool-probe-actions", () => ({
  estimateStrategyPoolSizeAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { StrategyPanel, StrategyPanelSkeleton } from "./strategy-panel";

const ids = Object.freeze({
  approval: "00000000-0000-4000-8000-000000000901",
  company: "00000000-0000-4000-8000-000000000401",
  companyBrain: "00000000-0000-4000-8000-000000000403",
  companyBrainVersion: "00000000-0000-4000-8000-000000000402",
  idempotency: "00000000-0000-4000-8000-000000000601",
  job: "00000000-0000-4000-8000-000000000801",
  member: "00000000-0000-4000-8000-000000000101",
  role: "00000000-0000-4000-8000-000000000301",
  roleBrain: "00000000-0000-4000-8000-000000000501",
  roleBrainVersion: "00000000-0000-4000-8000-000000000502",
  strategy: "00000000-0000-4000-8000-000000000701",
  strategyVersion: "00000000-0000-4000-8000-000000000702",
});

function version(
  overrides: Partial<StrategyWorkspaceVersionSnapshot> = {},
): StrategyWorkspaceVersionSnapshot {
  return Object.freeze({
    aiRun: Object.freeze({
      id: "00000000-0000-4000-8000-000000000804",
      inputTokenCount: 418,
      model: "synthetic-model",
      outputTokenCount: 233,
      promptVersionId: "00000000-0000-4000-8000-000000000805",
      provider: "synthetic-provider",
      usageMeasurementStatus: "reported",
    }),
    companyBrainVersionId: ids.companyBrainVersion,
    content: syntheticStrategyContent,
    contentChecksum: "b".repeat(64),
    createdAt: new Date("2026-09-03T12:00:00.000Z"),
    creationChannel: "brain_generation",
    criteriaDisplayText: "Prioritize outbound builders.\nExclude current AEs.",
    criteriaSchemaVersion: 1,
    filtersDisplayText: "Current title is BDR or SDR.\nCountry is Canada.",
    filtersSchemaVersion: 1,
    grounding: syntheticStrategyGrounding,
    groundingChecksum: "c".repeat(64),
    id: ids.strategyVersion,
    initiatedByMemberId: ids.member,
    mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v1",
    parentVersionId: null,
    reason: null,
    roleBrainVersionId: ids.roleBrainVersion,
    schemaVersion: 2,
    snapshotChecksum: "d".repeat(64),
    versionNumber: 3,
    ...overrides,
  });
}

function generation(
  overrides: Partial<StrategyWorkspaceGenerationSnapshot> = {},
): StrategyWorkspaceGenerationSnapshot {
  return Object.freeze({
    attemptNumber: 1,
    completedAt: new Date("2026-09-03T12:00:05.000Z"),
    correlationId: "00000000-0000-4000-8000-000000000802",
    createdAt: new Date("2026-09-03T12:00:00.000Z"),
    errorCode: null,
    executionAttemptCount: 1,
    heartbeatAt: new Date("2026-09-03T12:00:04.000Z"),
    jobId: ids.job,
    leaseExpiresAt: null,
    outboxEventId: "00000000-0000-4000-8000-000000000803",
    promptVersionId: "00000000-0000-4000-8000-000000000805",
    refusals: [],
    retryEligible: false,
    startedAt: new Date("2026-09-03T12:00:01.000Z"),
    status: "succeeded",
    triggerKind: "strategy_initial",
    ...overrides,
  });
}

function workspace(
  overrides: Partial<StrategyWorkspaceSnapshot> = {},
): StrategyWorkspaceSnapshot {
  return Object.freeze({
    company: Object.freeze({
      id: ids.company,
      name: "Synthetic Company",
      status: "active",
    }),
    companyBrain: Object.freeze({
      coverageState: "partial",
      currentSchemaVersion: 2,
      currentVersionId: ids.companyBrainVersion,
      id: ids.companyBrain,
    }),
    currentVersion: version(),
    generationEligible: false,
    generationRoutePools: null,
    latestApproval: null,
    regenerationReason: null,
    latestGeneration: generation(),
    role: Object.freeze({
      id: ids.role,
      status: "draft",
      title: "Synthetic Role",
    }),
    roleBrain: Object.freeze({
      currentSchemaVersion: 1,
      currentVersionId: ids.roleBrainVersion,
      id: ids.roleBrain,
      latestApprovedVersionId: ids.roleBrainVersion,
    }),
    state: "generated_unreviewed",
    strategy: Object.freeze({ id: ids.strategy, lockVersion: 4 }),
    unavailableReason: null,
    ...overrides,
  });
}

describe("StrategyPanel", () => {
  beforeEach(() => {
    mocks.approve.mockClear();
    mocks.edit.mockClear();
    mocks.refresh.mockClear();
  });

  it("renders persisted Strategy blocks, review controls, and provenance", () => {
    renderWithIntl(
      <StrategyPanel
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace()}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 2, name: "Strategy v3" }),
    ).toHaveAttribute("id", "sourcing-strategy-title");
    expect(screen.getByText("Unreviewed")).toBeInTheDocument();
    const coverage = screen.getByRole("note");
    expect(coverage).toHaveTextContent("Company Brain coverage is partial");
    expect(coverage).toHaveTextContent("only supported Company Brain facts");

    const filters = screen.getByRole("region", {
      name: "Filters — who is in the pool",
    });
    const criteria = screen.getByRole("region", {
      name: "Criteria — how the pool ranks",
    });
    expect(filters).toHaveTextContent("Current title is BDR or SDR");
    expect(criteria).toHaveTextContent("Exclude current AEs");
    expect(filters.parentElement).toHaveClass("lg:grid-cols-2");

    expect(screen.getByText("Role Brain approval")).toBeInTheDocument();
    expect(screen.getByText("Company Brain coverage")).toBeInTheDocument();
    expect(screen.queryByText(ids.roleBrainVersion)).not.toBeInTheDocument();
    expect(screen.queryByText(ids.companyBrainVersion)).not.toBeInTheDocument();
    expect(screen.queryByText("synthetic-provider")).not.toBeInTheDocument();
    expect(screen.queryByText("synthetic-model")).not.toBeInTheDocument();
    expect(screen.getByText("7 evidence references")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit Filters — who is in the pool" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", {
        name: "Edit Criteria — how the pool ranks",
      }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Edit hard exclusions" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Approve Strategy v3" }),
    ).toBeEnabled();
    expect(
      screen.getByText("Execution status unavailable"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("warns, without blocking review, when a covered location rule leaves a route unbounded", () => {
    const unbounded = version({
      content: Object.freeze({
        ...syntheticStrategyContent,
        filters: Object.freeze({
          ...syntheticStrategyContent.filters,
          root: Object.freeze({
            ...syntheticStrategyContent.filters.root,
            children: Object.freeze(
              syntheticStrategyContent.filters.root.children.filter(
                (child) => child.id !== "target_country",
              ),
            ),
          }),
        }),
      }),
    });
    const readyState = (strategyVersionId: string, covered: boolean) =>
      Object.freeze({
        compatibility: Object.freeze({ outcome: "not_required" as const }),
        locationRuleCoverage: Object.freeze({
          locationRuleCovered: covered,
          strategyVersionId,
        }),
        readiness: Object.freeze({
          exactVersionId: ids.strategyVersion,
          outcome: "unapproved" as const,
        }),
        status: "ready" as const,
      });
    const title = "Location rule is not a retrieval boundary";

    const { unmount } = renderWithIntl(
      <StrategyPanel
        executionState={readyState(ids.strategyVersion, true)}
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace({ currentVersion: unbounded })}
      />,
    );
    expect(screen.getByText(title)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Approve Strategy v3" }),
    ).toBeEnabled();
    unmount();

    for (const [currentVersion, state] of [
      [version(), readyState(ids.strategyVersion, true)],
      [unbounded, readyState(ids.strategyVersion, false)],
      [unbounded, readyState(ids.approval, true)],
    ] as const) {
      const rendered = renderWithIntl(
        <StrategyPanel
          executionState={state}
          initialIdempotencyKey={ids.idempotency}
          workspace={workspace({ currentVersion })}
        />,
      );
      expect(screen.queryByText(title)).not.toBeInTheDocument();
      rendered.unmount();
    }
  });

  it("offers exact prompt-free initial generation only when eligible", () => {
    renderWithIntl(
      <StrategyPanel
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace({
          companyBrain: Object.freeze({
            coverageState: "partial",
            currentSchemaVersion: 2,
            currentVersionId: ids.companyBrainVersion,
            id: ids.companyBrain,
          }),
          currentVersion: null,
          generationEligible: true,
          latestGeneration: null,
          state: "not_started",
        })}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Strategy" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Generate from Brain" }),
    ).toBeEnabled();
    expect(screen.getByText("No Strategy version yet")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("announces active generation through one status region", () => {
    renderWithIntl(
      <StrategyPanel
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace({
          companyBrain: Object.freeze({
            coverageState: "partial",
            currentSchemaVersion: 2,
            currentVersionId: ids.companyBrainVersion,
            id: ids.companyBrain,
          }),
          currentVersion: null,
          latestGeneration: generation({
            completedAt: null,
            executionAttemptCount: 0,
            heartbeatAt: null,
            startedAt: null,
            status: "pending",
          }),
          state: "queued",
        })}
      />,
    );

    const statuses = screen.getAllByRole("status");
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toHaveTextContent("Strategy generation queued");
    expect(screen.getByRole("note")).toHaveTextContent(
      "Company Brain coverage is partial",
    );
    expect(
      screen.getByRole("button", { name: "Generation queued" }),
    ).toBeDisabled();
  });

  it("keeps an all-unknown Company Brain eligible while warning the reviewer", () => {
    renderWithIntl(
      <StrategyPanel
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace({
          companyBrain: Object.freeze({
            coverageState: "all_unknown",
            currentSchemaVersion: 2,
            currentVersionId: ids.companyBrainVersion,
            id: ids.companyBrain,
          }),
        })}
      />,
    );

    const coverage = screen.getByRole("note");
    expect(coverage).toHaveTextContent("Company Brain facts are unknown");
    expect(coverage).toHaveTextContent("cannot use unsupported Company claims");
  });

  it("prioritizes retrying the exact terminal generation over regeneration", () => {
    const failed = generation({
      completedAt: new Date("2026-09-03T12:00:05.000Z"),
      errorCode: "provider_unavailable",
      retryEligible: true,
      status: "failed",
    });
    renderWithIntl(
      <StrategyPanel
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace({
          generationEligible: true,
          latestGeneration: failed,
          state: "stale",
        })}
      />,
    );

    const retry = screen.getByRole("button", { name: "Retry generation" });
    expect(retry).toBeEnabled();
    expect(retry).toHaveAttribute(
      "aria-describedby",
      "strategy-generation-failure",
    );
    expect(
      document.getElementById("strategy-generation-failure"),
    ).toHaveTextContent("Strategy generation failed");
    expect(
      screen.queryByRole("button", { name: "Regenerate" }),
    ).not.toBeInTheDocument();
  });

  it("names each refused generation attempt with its closed cause", () => {
    renderWithIntl(
      <StrategyPanel
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace({
          generationEligible: true,
          latestGeneration: generation({
            completedAt: new Date("2026-09-03T12:00:05.000Z"),
            errorCode: "strategy_output_invalid",
            executionAttemptCount: 3,
            refusals: [
              {
                errorCode: "strategy_sources_invalid",
                executionAttemptNumber: 1,
                iteration: 0,
                validationErrorCode: "strategy_anti_pattern_coverage_invalid",
              },
              {
                errorCode: "strategy_output_invalid",
                executionAttemptNumber: 2,
                iteration: 1,
                validationErrorCode: "strategy_filter_conflict",
              },
              {
                errorCode: "provider_refused",
                executionAttemptNumber: 3,
                iteration: 2,
                validationErrorCode: null,
              },
            ],
            retryEligible: true,
            status: "failed",
          }),
          state: "stale",
        })}
      />,
    );

    const refusals = screen.getByText("Refused attempts").closest("div")!;
    expect(refusals).toHaveTextContent(
      "Attempt 1: a Role Brain anti-pattern wasn’t covered by a penalty or exclusion criterion",
    );
    expect(refusals).toHaveTextContent(
      "Attempt 2: the output did not pass validation",
    );
    expect(refusals).toHaveTextContent(
      "Attempt 3: the model call did not complete",
    );
  });

  it("offers regeneration for stale persisted content without retryable work", () => {
    renderWithIntl(
      <StrategyPanel
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace({ generationEligible: true, state: "stale" })}
      />,
    );

    expect(screen.getByRole("button", { name: "Regenerate" })).toBeEnabled();
  });

  it("offers a confirmed latest-prompt regeneration for an upstream-current Strategy", () => {
    renderWithIntl(
      <StrategyPanel
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace({
          generationEligible: true,
          regenerationReason: "prompt_superseded",
        })}
      />,
    );

    expect(
      document.getElementById("strategy-latest-prompt-notice"),
    ).toHaveTextContent("A newer Strategy prompt is active");
    const action = screen.getByRole("button", {
      name: "Regenerate with the latest Strategy prompt",
    });
    expect(action).toBeEnabled();
    expect(action).toHaveAttribute(
      "aria-describedby",
      "strategy-latest-prompt-notice",
    );
    expect(
      screen.queryByRole("button", { name: "Regenerate" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("explains an older Filters contract without an action when a request is not eligible", () => {
    renderWithIntl(
      <StrategyPanel
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace({ regenerationReason: "contract_superseded" })}
      />,
    );

    expect(
      document.getElementById("strategy-latest-prompt-notice"),
    ).toHaveTextContent("This Strategy uses an older Filters format");
    expect(
      screen.queryByRole("button", {
        name: "Regenerate with the latest Strategy prompt",
      }),
    ).not.toBeInTheDocument();
  });

  it("distinguishes exhausted delivery from a retryable failure", () => {
    renderWithIntl(
      <StrategyPanel
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace({
          currentVersion: null,
          latestGeneration: generation({
            attemptNumber: 5,
            errorCode: "publication_attempts_exhausted",
            executionAttemptCount: 0,
            heartbeatAt: null,
            retryEligible: false,
            startedAt: null,
            status: "dead_lettered",
          }),
          state: "failed",
        })}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "Automatic delivery or execution retries were exhausted",
    );
    expect(alert).toHaveTextContent("not eligible for retry");
    expect(
      screen.getByText("Retries exhausted", {
        selector: '[data-slot="badge"]',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("publication_attempts_exhausted"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retry generation" }),
    ).not.toBeInTheDocument();
  });

  it("keeps archived Strategy history visible and read-only", () => {
    renderWithIntl(
      <StrategyPanel
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace({
          company: Object.freeze({
            id: ids.company,
            name: "Synthetic Company",
            status: "archived",
          }),
          state: "unavailable",
          unavailableReason: "role_or_company_inactive",
        })}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Strategy is read-only",
    );
    expect(
      screen.getByRole("region", { name: "Filters — who is in the pool" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("labels a legacy version and renders only its persisted display text", () => {
    renderWithIntl(
      <StrategyPanel
        initialIdempotencyKey={ids.idempotency}
        workspace={workspace({
          currentVersion: version({
            aiRun: null,
            companyBrainVersionId: null,
            content: null,
            contentChecksum: null,
            creationChannel: null,
            criteriaSchemaVersion: null,
            filtersSchemaVersion: null,
            grounding: null,
            groundingChecksum: null,
            mappingContractId: null,
            schemaVersion: 1,
          }),
          state: "stale",
        })}
      />,
    );

    expect(
      screen.getByText("Legacy", { selector: '[data-slot="badge"]' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Legacy Strategy").closest('[role="alert"]'),
    ).toHaveTextContent("available for history");
    expect(
      screen.getByRole("region", { name: "Criteria — how the pool ranks" }),
    ).toHaveTextContent("Prioritize outbound builders");
  });

  it("announces its localized skeleton and disables animation for reduced motion", () => {
    const { container } = renderWithIntl(<StrategyPanelSkeleton />);
    const status = screen.getByRole("status", { name: "Loading Strategy" });

    expect(status).toHaveAttribute("aria-busy", "true");
    expect(
      within(status).getByText(
        "Review the readable Filters, Criteria, and generation status for this Role.",
      ),
    ).toBeInTheDocument();
    const skeletons = container.querySelectorAll('[data-slot="skeleton"]');
    expect(skeletons).toHaveLength(12);
    for (const skeleton of skeletons) {
      expect(skeleton).toHaveClass("motion-reduce:animate-none");
    }
  });
});
