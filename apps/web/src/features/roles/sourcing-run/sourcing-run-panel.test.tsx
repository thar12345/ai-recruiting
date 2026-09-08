import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  activate: vi.fn(),
  refresh: vi.fn(),
  request: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("@/features/roles/sourcing-run/sourcing-run-actions", () => ({
  activateRoleForSourcingAction: mocks.activate,
  requestSourcingRunAction: mocks.request,
}));

import { renderWithIntl } from "@/test/render-with-intl";

import type { SourcingRunPanelState } from "./sourcing-run-state";
import { SourcingRunPanel } from "./sourcing-run-panel";

const exactStrategy = Object.freeze({
  approvalId: "00000000-0000-4000-8000-000000000001",
  companyBrainVersionId: "00000000-0000-4000-8000-000000000002",
  companyId: "00000000-0000-4000-8000-000000000003",
  contentChecksum: "a".repeat(64),
  criteriaSchemaVersion: 1 as const,
  filtersSchemaVersion: 2 as const,
  groundingChecksum: "b".repeat(64),
  mappingContractId:
    "crust-person-search-2025-11-01.strategy-filters-v2" as const,
  roleBrainVersionId: "00000000-0000-4000-8000-000000000004",
  strategyId: "00000000-0000-4000-8000-000000000005",
  strategyRootLockVersion: 7,
  strategyVersionId: "00000000-0000-4000-8000-000000000006",
});

function state(
  overrides: Partial<
    Extract<SourcingRunPanelState["controls"], { status: "loaded" }>
  > = {},
): SourcingRunPanelState {
  return Object.freeze({
    controls: Object.freeze({
      exactStrategy,
      executionAvailable: true,
      feedback: { outcome: "first_crust_run" as const },
      roleActive: true,
      roleLockVersion: 3,
      status: "loaded" as const,
      ...overrides,
    }),
    policy: Object.freeze({
      batchSizes: Object.freeze([100, 200, 300, 400, 500]),
      defaultBatchSize: 300,
      searchMilliCreditsPerProfile: 30,
    }),
    summary: Object.freeze({ run: null, status: "loaded" as const }),
  });
}

function renderPanel(initialState: SourcingRunPanelState = state()) {
  return renderWithIntl(
    <SourcingRunPanel
      activationIdempotencyKey="00000000-0000-4000-8000-000000000007"
      initialState={initialState}
      roleId="00000000-0000-4000-8000-000000000008"
      runIdempotencyKey="00000000-0000-4000-8000-000000000009"
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.activate.mockResolvedValue({ status: "idle" });
  mocks.request.mockResolvedValue({ status: "idle" });
});

describe("SourcingRunPanel", () => {
  it("opens explicit Draft activation when Run execution is unavailable", () => {
    renderPanel(state({ executionAvailable: false, roleActive: false }));

    fireEvent.click(screen.getByRole("button", { name: "Review activation" }));

    expect(
      screen.getByRole("dialog", { name: "Activate Role for sourcing" }),
    ).toBeVisible();
    expect(
      (screen.getByLabelText("Reviewed time zone") as HTMLInputElement).value,
    ).toMatch(/^(?:UTC|[A-Za-z_]+\/[A-Za-z_]+)$/u);
    expect(screen.getByRole("button", { name: "Activate Role" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Request run" }),
    ).not.toBeInTheDocument();
  });

  it("defaults to 300 and shows the honest credit preview before confirmation", () => {
    renderPanel();

    expect(
      screen.getByRole("combobox", { name: "Requested batch" }),
    ).toHaveTextContent("300 profiles");
    expect(
      screen.getByText("Search reservation: up to 9 Crust credits."),
    ).toBeVisible();
    expect(
      screen.getByText(/Scoring-credit ceiling is unavailable/u),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Review run request" }));
    expect(
      screen.getByRole("dialog", { name: "Request this sourcing run?" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Request run" })).toBeEnabled();
  });

  it("keeps request disabled when the execution policy is unavailable", () => {
    renderPanel(state({ executionAvailable: false }));

    expect(
      screen.getByRole("button", { name: "Review run request" }),
    ).toBeDisabled();
    expect(screen.getByText("Run execution unavailable")).toBeVisible();
  });

  it("shows the real pending row and refreshes only while unobstructed", () => {
    vi.useFakeTimers();
    const pending: SourcingRunPanelState = Object.freeze({
      ...state(),
      summary: Object.freeze({
        run: Object.freeze({
          completedAt: null,
          createdAt: "2026-09-08T18:00:00.000Z",
          failed: false,
          netNewCount: 0,
          qualifiedCount: 0,
          requestedBatchSize: 300,
          returnedCount: 0,
          runId: "00000000-0000-4000-8000-000000000010",
          runNumber: 1,
          startedAt: null,
          status: "queued" as const,
        }),
        status: "loaded" as const,
      }),
    });
    renderPanel(pending);

    expect(screen.getByText("Run 1")).toBeVisible();
    expect(screen.getByText("Queued")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Run already pending" }),
    ).toBeDisabled();

    act(() => vi.advanceTimersByTime(5_000));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});
