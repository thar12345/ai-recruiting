import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  activate: vi.fn(),
  cancelRun: vi.fn(),
  closeRun: vi.fn(),
  refresh: vi.fn(),
  request: vi.fn(),
  retryMissing: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("@/features/roles/sourcing-run/sourcing-run-actions", () => ({
  activateRoleForSourcingAction: mocks.activate,
  cancelSourcingRunAction: mocks.cancelRun,
  closeSourcingRunWithFailuresAction: mocks.closeRun,
  requestSourcingRunAction: mocks.request,
  retrySourcingRunMissingAction: mocks.retryMissing,
}));
vi.mock("@/features/roles/strategy/strategy-pool-probe-actions", () => ({
  estimateStrategyPoolSizeAction: vi.fn(),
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
  filtersSchemaVersion: 3 as const,
  groundingChecksum: "b".repeat(64),
  mappingContractId:
    "crust-person-search-2025-11-01.strategy-filters-v3" as const,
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
      scoringReservationMilliUsdPerCandidate: 176,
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
    summary: Object.freeze({
      controls: null,
      run: null,
      status: "loaded" as const,
    }),
  });
}

function stateWithRun(
  status: "partially_completed" | "queued" = "queued",
): SourcingRunPanelState {
  const partial = status === "partially_completed";
  return Object.freeze({
    ...state(),
    summary: Object.freeze({
      controls: Object.freeze({
        canCancel: true,
        canCloseWithFailures: partial,
        expectedCompletionRevision: partial ? 1 : 0,
        expectedGeneration: 2,
        expectedProgressChecksum: "d".repeat(64),
        retryMissing: partial
          ? Object.freeze({
              quote: Object.freeze({
                additionalScoringMilliUsd: 352,
                additionalSearchMilliCredits: 0,
                evaluationReplacementCount: 2,
                quoteChecksum: "e".repeat(64),
                retainedUnknownScoringMilliUsd: 176,
                retainedUnknownSearchMilliCredits: 0,
                searchReplacementRequired: false,
              }),
              status: "eligible" as const,
            })
          : Object.freeze({
              eligibility: "no_missing_work" as const,
              status: "ineligible" as const,
            }),
      }),
      run: Object.freeze({
        completedAt: null,
        completion: partial
          ? Object.freeze({
              completedAt: "2026-09-08T18:10:00.000Z",
              countsChecksum: "c".repeat(64),
              kind: "partial_results_retained" as const,
              revision: 1,
            })
          : null,
        cost: Object.freeze({
          scoring: Object.freeze({
            authorizedMilliUsd: 52_800,
            measuredMilliUsd: 35_024,
            reservedMilliUsd: 176,
            unknownMaximumMilliUsd: 176,
          }),
          search: Object.freeze({
            authorizedMilliCredits: 9_000,
            measuredMilliCredits: 8_700,
            unknownMaximumMilliCredits: 0,
          }),
        }),
        countsProvisional: true,
        createdAt: "2026-09-08T18:00:00.000Z",
        currentReviewability: Object.freeze({
          qualified: 77,
          reviewable: 190,
          suppressedSinceCompletion: 3,
        }),
        failed: partial,
        failureCode: partial ? "provider_timeout" : null,
        netNewCount: 250,
        progress: Object.freeze({
          distinctResults: 298,
          eligible: 250,
          exclusions: Object.freeze({
            duplicate: 6,
            identityConflict: 2,
            recentContact: 10,
            suppressed: 5,
            total: 23,
          }),
          limitedEvidence: 4,
          manualReview: 3,
          newlySurfaced: 250,
          qualified: 80,
          quarantined: 2,
          returned: 300,
          scoring: Object.freeze({
            cancelled: 0,
            deadLettered: 1,
            failed: 3,
            pending: 47,
            processing: 1,
            succeeded: 199,
          }),
          tier1: 50,
          tier2: 80,
          tier3: 69,
        }),
        progressChecksum: "d".repeat(64),
        qualifiedCount: 80,
        requestedBatchSize: 300,
        returnedCount: 300,
        runId: "00000000-0000-4000-8000-000000000010",
        runNumber: 1,
        startedAt: "2026-09-08T18:01:00.000Z",
        status,
        workGeneration: 2,
      }),
      status: "loaded" as const,
    }),
  });
}

function renderPanel(initialState: SourcingRunPanelState = state()) {
  return renderWithIntl(
    <SourcingRunPanel
      activationIdempotencyKey="00000000-0000-4000-8000-000000000007"
      cancelIdempotencyKey="00000000-0000-4000-8000-000000000011"
      closeIdempotencyKey="00000000-0000-4000-8000-000000000012"
      initialState={initialState}
      retryIdempotencyKey="00000000-0000-4000-8000-000000000013"
      roleId="00000000-0000-4000-8000-000000000008"
      runIdempotencyKey="00000000-0000-4000-8000-000000000009"
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.activate.mockResolvedValue({ status: "idle" });
  mocks.cancelRun.mockResolvedValue({ status: "idle" });
  mocks.closeRun.mockResolvedValue({ status: "idle" });
  mocks.request.mockResolvedValue({ status: "idle" });
  mocks.retryMissing.mockResolvedValue({ status: "idle" });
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
      screen.getByText(/Maximum scoring reservation: 52\.80 USD/u),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Review run request" }));
    expect(
      screen.getByRole("dialog", { name: "Request this sourcing run?" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Request run" })).toBeEnabled();
  });

  it("offers an identifier-only pool-size estimate for the exact approved Strategy", () => {
    renderPanel();

    const estimate = screen.getByRole("button", {
      name: "Estimate pool size",
    });
    const form = estimate.closest("form");
    expect(
      Array.from(form?.querySelectorAll("input") ?? [], (input) => input.name)
        .filter(Boolean)
        .sort(),
    ).toEqual(["roleId", "strategyVersionId"]);
    expect(form?.querySelector('[name="strategyVersionId"]')).toHaveValue(
      exactStrategy.strategyVersionId,
    );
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
    renderPanel(stateWithRun());

    expect(screen.getByText("Run 1")).toBeVisible();
    expect(screen.getByText("Queued")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Run already pending" }),
    ).toBeDisabled();

    act(() => vi.advanceTimersByTime(5_000));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it("renders durable progress, separate cost ledgers, and current reviewability", () => {
    renderPanel(stateWithRun("partially_completed"));

    expect(screen.getByText("Generation 2")).toBeVisible();
    expect(screen.getByText("Revision 1")).toBeVisible();
    expect(
      screen.getByText(
        "300 returned · 298 distinct · 250 eligible · 250 surfaced · 2 quarantined · 23 excluded",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "199 scored · 1 processing · 47 pending · 3 failed · 1 retries exhausted · 0 cancelled",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "190 reviewable now · 77 currently qualified · 3 suppressed since completion",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Search: 8,700 measured · 9,000 authorized milli-credits",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Scoring: 35,024 actual · 176 reserved · 52,800 authorized milli-USD",
      ),
    ).toBeVisible();
    expect(screen.getByText(/unknown or timed-out outcome/u)).toBeVisible();
  });

  it("shows the exact server quote without posting prices or work IDs", () => {
    renderPanel(stateWithRun("partially_completed"));

    fireEvent.click(screen.getByRole("button", { name: "Retry missing" }));
    const dialog = screen.getByRole("dialog", {
      name: "Retry missing work?",
    });
    expect(
      within(dialog).getByText(
        "Additional Search ceiling: 0 milli-credits across 0 replacement calls.",
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByText(
        "Additional scoring ceiling: 352 milli-USD across 2 replacement calls.",
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByText(/Possible existing unknown spend/u),
    ).toBeVisible();

    const form = dialog.querySelector("form");
    expect(form).not.toBeNull();
    const names = Array.from(form!.elements)
      .filter((element): element is HTMLInputElement =>
        element.hasAttribute("name"),
      )
      .map((element) => element.name)
      .sort();
    expect(names).toEqual([
      "confirmed",
      "expectedCompletionRevision",
      "expectedGeneration",
      "expectedProgressChecksum",
      "expectedQuoteChecksum",
      "idempotencyKey",
      "reason",
      "roleId",
      "sourcingRunId",
    ]);
    expect(form!.querySelector('[name*="price" i]')).toBeNull();
    expect(form!.querySelector('[name*="work" i]')).toBeNull();
  });

  it("pauses polling behind dialogs and preserves Retry idempotency after ambiguity", async () => {
    vi.useFakeTimers();
    mocks.retryMissing.mockResolvedValue({
      code: "unavailable",
      correlationId: "00000000-0000-4000-8000-000000000014",
      kind: "retry_missing",
      status: "error",
    });
    renderPanel(stateWithRun("partially_completed"));

    fireEvent.click(screen.getByRole("button", { name: "Retry missing" }));
    const dialog = screen.getByRole("dialog", {
      name: "Retry missing work?",
    });
    act(() => vi.advanceTimersByTime(5_000));
    expect(mocks.refresh).not.toHaveBeenCalled();
    vi.useRealTimers();

    const key = (
      dialog.querySelector('input[name="idempotencyKey"]') as HTMLInputElement
    ).value;
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Retry after an ambiguous scoring response" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Authorize retry" }),
    );
    await waitFor(() => expect(mocks.retryMissing).toHaveBeenCalledOnce());
    expect(
      screen.getByRole("dialog", { name: "Retry missing work?" }),
    ).toBeVisible();
    expect(
      (
        screen
          .getByRole("dialog", { name: "Retry missing work?" })
          .querySelector('input[name="idempotencyKey"]') as HTMLInputElement
      ).value,
    ).toBe(key);
  });
});
