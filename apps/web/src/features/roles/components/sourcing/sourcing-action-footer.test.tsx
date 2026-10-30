import { soleThreadView, soleThreadViewId } from "@/test/sourcing-thread-view";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type {
  SourcingActivationActionState,
  SourcingAnalysisActionState,
  SourcingApprovalActionState,
  SourcingRunActionState,
  SourcingRunStopActionState,
} from "@/features/roles/sourcing-action-state";
import type { SourcingActivationData } from "@/features/roles/sourcing-activation-data";
import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  analysisSuggestionView,
  analysisView,
} from "@/test/sourcing-analysis-view";

const mocks = vi.hoisted(() => ({
  search: "thread=99999999-9999-4999-8999-999999999999",
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

const setSourcingStrategyApprovalAction = vi.fn<
  (
    previous: SourcingApprovalActionState,
    formData: FormData,
  ) => Promise<SourcingApprovalActionState>
>(async () => ({ status: "idle" }));

const runSourcingSearchAction = vi.fn<
  (
    previous: SourcingRunActionState,
    formData: FormData,
  ) => Promise<SourcingRunActionState>
>(async () => ({ status: "idle" }));

const findMoreSourcingMatchesAction = vi.fn<
  (
    previous: SourcingRunActionState,
    formData: FormData,
  ) => Promise<SourcingRunActionState>
>(async () => ({ status: "idle" }));

const activateRoleForSourcingAction = vi.fn<
  (
    previous: SourcingActivationActionState,
    formData: FormData,
  ) => Promise<SourcingActivationActionState>
>(async () => ({ status: "idle" }));

const analyzeSourcingStrategyAction = vi.fn<
  (
    previous: SourcingAnalysisActionState,
    formData: FormData,
  ) => Promise<SourcingAnalysisActionState>
>(async () => ({ status: "sent" }));

const stopSourcingRunAction = vi.fn<
  (
    previous: SourcingRunStopActionState,
    formData: FormData,
  ) => Promise<SourcingRunStopActionState>
>(async () => ({ status: "stopped" }));

const applySourcingAnalysisSuggestionAction = vi.fn();
const setSourcingAnalysisSuggestionStatusAction = vi.fn();

vi.mock("@/features/roles/sourcing-actions", () => ({
  analyzeSourcingStrategyAction: (
    previous: SourcingAnalysisActionState,
    formData: FormData,
  ) => analyzeSourcingStrategyAction(previous, formData),
  applySourcingAnalysisSuggestionAction: (...args: unknown[]) =>
    applySourcingAnalysisSuggestionAction(...args),
  setSourcingAnalysisSuggestionStatusAction: (...args: unknown[]) =>
    setSourcingAnalysisSuggestionStatusAction(...args),
  activateRoleForSourcingAction: (
    previous: SourcingActivationActionState,
    formData: FormData,
  ) => activateRoleForSourcingAction(previous, formData),
  runSourcingSearchAction: (
    previous: SourcingRunActionState,
    formData: FormData,
  ) => runSourcingSearchAction(previous, formData),
  findMoreSourcingMatchesAction: (
    previous: SourcingRunActionState,
    formData: FormData,
  ) => findMoreSourcingMatchesAction(previous, formData),
  setSourcingStrategyApprovalAction: (
    previous: SourcingApprovalActionState,
    formData: FormData,
  ) => setSourcingStrategyApprovalAction(previous, formData),
  stopSourcingRunAction: (
    previous: SourcingRunStopActionState,
    formData: FormData,
  ) => stopSourcingRunAction(previous, formData),
}));

import { SourcingActionFooter, primaryAction } from "./sourcing-action-footer";

const roleId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";

const baseView: SourcingWorkspaceView = Object.freeze({
  ...soleThreadView,
  analysis: null,
  analyzeBlockedReason: null,
  approval: Object.freeze({ kind: "not_approved" as const }),
  approveBlockedReason: null,
  brainApproved: true,
  checklistDefinitions: Object.freeze([]),
  checklistRequirements: Object.freeze([]),
  currentVersionId: versionId,
  filterGroups: Object.freeze([]),
  hasActiveTurn: false,
  hasStrategy: true,
  isChecklist: false,
  latestEstimate: null,
  latestRun: null,
  lockVersion: "1",
  ranking: Object.freeze([]),
  roleId,
  runActive: false,
  runBlockedReason: "not_approved" as const,
  sort: "stable" as const,
  turns: Object.freeze([]),
  undoBlockedReason: null,
  versionMeta: Object.freeze({
    createdAt: "2026-09-17T00:00:00.000Z",
    createdByName: "Sam Whitfield",
    source: "human_edit" as const,
    versionNumber: 2,
  }),
});

const activeActivation: SourcingActivationData = {
  status: "ready",
  view: {
    roleId,
    roleStatus: "active",
    roleLockVersion: "1",
    timeZone: "America/Toronto",
    companyId: "33333333-3333-4333-8333-333333333333",
    roleBrainVersionId: versionId,
    companyBrainVersionId: null,
    strategyId: versionId,
    strategyVersionId: versionId,
    strategyLockVersion: "1",
    readiness: "active",
  },
};

const draftActivation: SourcingActivationData = {
  status: "ready",
  view: {
    ...activeActivation.view,
    roleStatus: "draft",
    readiness: "ready",
  },
};

/** Every control that carries the primary fill. */
function filledControls() {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-slot="sourcing-action-footer"] .bg-primary',
    ),
  );
}

describe("SourcingActionFooter", () => {
  it("activates an eligible draft with its viewed fence and does not request a search", async () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={draftActivation}
        archived={false}
        view={{
          ...baseView,
          approval: {
            kind: "approved",
            at: "2026-09-18T09:00:00.000Z",
            byName: "Sam Whitfield",
          },
          runBlockedReason: null,
        }}
      />,
    );
    expect(screen.getByRole("button", { name: "Run search" })).toBeDisabled();
    const button = screen.getByRole("button", { name: "Activate Role" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() =>
      expect(activateRoleForSourcingAction).toHaveBeenCalledOnce(),
    );
    const [, form] = activateRoleForSourcingAction.mock.calls[0]!;
    expect(form.get("roleLockVersion")).toBe("1");
    expect(form.get("strategyVersionId")).toBe(versionId);
    expect(form.get("timeZone")).toBe("America/Toronto");
    expect(form.get("idempotencyKey")).toMatch(/^[0-9a-f-]{36}$/u);
    expect(runSourcingSearchAction).not.toHaveBeenCalled();
  });

  it("suggests the browser time zone for a Role that has none and posts the Member's choice", async () => {
    activateRoleForSourcingAction.mockClear();
    const chicago = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago",
    }).resolvedOptions();
    const resolvedOptions = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue(chicago);
    try {
      renderWithIntl(
        <SourcingActionFooter
          roleTitle="Founding Go-To-Market Hire"
          reviewCount={0}
          activation={{
            status: "ready",
            view: { ...draftActivation.view, timeZone: null },
          }}
          archived={false}
          view={baseView}
        />,
      );
      const field = screen.getByRole("combobox", { name: "Role time zone" });
      await waitFor(() => expect(field).toHaveValue("America/Chicago"));
      expect(
        screen.getByRole("button", { name: "Activate Role" }),
      ).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: "Show time zones" }));
      fireEvent.change(field, { target: { value: "Tokyo" } });
      fireEvent.click(
        await screen.findByRole("option", { name: "Asia/Tokyo" }),
      );
      await waitFor(() => expect(field).toHaveValue("Asia/Tokyo"));
      fireEvent.click(screen.getByRole("button", { name: "Activate Role" }));
      await waitFor(() =>
        expect(activateRoleForSourcingAction).toHaveBeenCalledOnce(),
      );
      const [, form] = activateRoleForSourcingAction.mock.calls[0]!;
      expect(form.get("timeZone")).toBe("Asia/Tokyo");
    } finally {
      resolvedOptions.mockRestore();
    }
  });

  it("hides activation once the Role is Active", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={baseView}
      />,
    );
    expect(
      screen.queryByRole("combobox", { name: "Role time zone" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Activate Role" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Role activation")).not.toBeInTheDocument();
    expect(screen.queryByText(/Reviewed time zone/u)).not.toBeInTheDocument();
  });

  it("states the Company's reason without a button when an Active Role's Company is inactive", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={{
          status: "ready",
          view: { ...activeActivation.view, readiness: "company_inactive" },
        }}
        archived={false}
        view={{
          ...baseView,
          approval: {
            kind: "approved",
            at: "2026-09-18T09:00:00.000Z",
            byName: "Sam Whitfield",
          },
          runBlockedReason: null,
        }}
      />,
    );
    expect(screen.getByText("Role activation")).toBeInTheDocument();
    expect(
      screen.getByText(
        "The Company must be active before this Role can be activated.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Activate Role" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Role time zone" }),
    ).not.toBeInTheDocument();
    const run = screen.getByRole("button", { name: "Run search" });
    expect(run).toBeDisabled();
    expect(run).toHaveClass("bg-primary");
    expect(run).toHaveAccessibleDescription(
      "This Role must be Active before running a search.",
    );
  });

  it("shows the missing prerequisite and closes activation and Run", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={{
          status: "ready",
          view: {
            ...draftActivation.view,
            readiness: "role_brain_not_approved",
            roleBrainVersionId: null,
          },
        }}
        archived={false}
        view={baseView}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Activate Role" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Approve the current Role Brain before activation."),
    ).toBeInTheDocument();
    const run = screen.getByRole("button", { name: "Run search" });
    expect(run).toBeDisabled();
    expect(run).toHaveAccessibleDescription(
      "This Role must be Active before running a search.",
    );
  });

  it("closes both positive controls when the activation read is unavailable", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={{ status: "unavailable" }}
        archived={false}
        view={baseView}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Activate Role" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run search" })).toBeDisabled();
  });
  it("offers Approve strategy and says it is not approved yet", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={baseView}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Approve strategy" }),
    ).toBeEnabled();
    expect(screen.getByText("Not approved yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Approve the strategy before running a search."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run search" })).toBeDisabled();
  });

  it("labels Approve for a checklist version and keeps it the only filled button", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{ ...baseView, isChecklist: true }}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Approve checklist" }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Approve strategy" }),
    ).not.toBeInTheDocument();
    expect(filledControls()).toHaveLength(1);
    expect(filledControls()[0]).toBe(
      screen.getByRole("button", { name: "Approve checklist" }),
    );
  });

  it("names the checklist, not the strategy, as what Run waits for", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{ ...baseView, isChecklist: true }}
      />,
    );
    expect(
      screen.getByText("Approve the checklist before running a search."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Approve the strategy before running a search."),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run search" })).toBeDisabled();
  });

  it("posts approved=true and the current operands when Approve is clicked", async () => {
    setSourcingStrategyApprovalAction.mockResolvedValueOnce({
      status: "idle",
    });
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={baseView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve strategy" }));
    await waitFor(() =>
      expect(setSourcingStrategyApprovalAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = setSourcingStrategyApprovalAction.mock.calls[0]!;
    expect(formData.get("approved")).toBe("true");
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("versionId")).toBe(versionId);
    expect(formData.get("lockVersion")).toBe("1");
  });

  it("disables Approve and names the Role Brain reason", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...baseView,
          approveBlockedReason: "brain_not_approved",
        }}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Approve strategy" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "The Role Brain must be approved before the strategy can be approved.",
      ),
    ).toBeInTheDocument();
  });

  it("disables Approve and names the empty-strategy reason", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{ ...baseView, approveBlockedReason: "empty_strategy" }}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Approve strategy" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Add at least one filter before approving."),
    ).toBeInTheDocument();
  });

  it("disables Approve and Run on an archived Role", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived
        view={baseView}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Approve strategy" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run search" })).toBeDisabled();
    expect(
      screen.getAllByText(
        "This Role is archived, so its strategy cannot be approved.",
      ),
    ).toHaveLength(2);
  });

  it("offers Undo approval, shows who approved it and enables Run, once approved", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...baseView,
          approval: Object.freeze({
            at: "2026-09-18T09:00:00.000Z",
            byName: "Sam Whitfield",
            kind: "approved" as const,
          }),
          runBlockedReason: null,
        }}
      />,
    );
    const undo = screen.getByRole("button", { name: "Undo approval" });
    expect(undo).toBeEnabled();
    expect(undo).not.toHaveClass("bg-primary");
    expect(screen.getByText(/Sam Whitfield/u)).toBeInTheDocument();
    const run = screen.getByRole("button", { name: "Run search" });
    expect(run).toBeEnabled();
    expect(run).toHaveClass("bg-primary");
    expect(filledControls()).toEqual([run]);
  });

  it("posts approved=false when Undo is clicked", async () => {
    setSourcingStrategyApprovalAction.mockResolvedValueOnce({
      status: "idle",
    });
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...baseView,
          approval: Object.freeze({
            at: "2026-09-18T09:00:00.000Z",
            byName: "Sam Whitfield",
            kind: "approved" as const,
          }),
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo approval" }));
    await waitFor(() =>
      expect(setSourcingStrategyApprovalAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = setSourcingStrategyApprovalAction.mock.calls[0]!;
    expect(formData.get("approved")).toBe("false");
  });

  it("disables Undo and names the reason while a search is active", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...baseView,
          approval: Object.freeze({
            at: "2026-09-18T09:00:00.000Z",
            byName: "Sam Whitfield",
            kind: "approved" as const,
          }),
          runActive: true,
          undoBlockedReason: "run_active",
        }}
      />,
    );
    const undo = screen.getByRole("button", { name: "Undo approval" });
    expect(undo).toBeDisabled();
    expect(
      screen.getByText(
        "A search is currently running against this strategy; undo isn't available until it finishes.",
      ),
    ).toBeInTheDocument();
    expect(undo).toHaveAccessibleDescription(
      "A search is currently running against this strategy; undo isn't available until it finishes.",
    );
    expect(filledControls()).toHaveLength(0);
  });

  it("says a stale version was approved but this one is not", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...baseView,
          approval: Object.freeze({
            approvedVersionNumber: 1,
            kind: "stale" as const,
          }),
        }}
      />,
    );
    expect(
      screen.getByText("Version 1 was approved; this version isn't."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Approve strategy" }),
    ).toBeEnabled();
  });

  it("shows the conflict alert and never claims approval saved", async () => {
    setSourcingStrategyApprovalAction.mockResolvedValueOnce({
      code: "conflict",
      status: "error",
    });
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={baseView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve strategy" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Someone else changed this strategy. It now shows their change.",
    );
  });

  it("announces the approval in the status line instead of an alert", async () => {
    setSourcingStrategyApprovalAction.mockResolvedValueOnce({
      approved: true,
      status: "success",
    });
    const view = baseView;
    const { rerender } = renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={view}
      />,
    );
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent("Not approved yet.");

    fireEvent.click(screen.getByRole("button", { name: "Approve strategy" }));
    await waitFor(() =>
      expect(setSourcingStrategyApprovalAction).toHaveBeenCalled(),
    );
    expect(screen.queryByText("Strategy approved.")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);

    rerender(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...view,
          approval: {
            kind: "approved",
            at: "2026-09-18T09:00:00.000Z",
            byName: "Sam Whitfield",
          },
          runBlockedReason: null,
        }}
      />,
    );
    expect(screen.getByRole("status")).toBe(status);
    expect(status).toHaveTextContent(/^Approved by Sam Whitfield on /u);
    expect(screen.getAllByText(/Approved by /u)).toHaveLength(1);
  });

  it("keeps the newest run in the status line when a tuning edit withdraws the approval", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...baseView,
          approval: { approvedVersionNumber: 1, kind: "stale" },
          latestRun: legacyLatestRun({ netNewCount: 12, returnedCount: 40 }),
        }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Found 12 new out of 40 returned.",
    );
    expect(
      screen.getByText("Version 1 was approved; this version isn't."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Approve strategy" }),
    ).toBeEnabled();
  });

  it("describes a blocked Approve by the caption beside it while the status line reports the run", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...baseView,
          approveBlockedReason: "brain_not_approved",
          latestRun: legacyLatestRun(),
        }}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Approve strategy" }),
    ).toHaveAccessibleDescription(
      "The Role Brain must be approved before the strategy can be approved.",
    );
  });

  it("keeps the approval's attribution beside Undo while the status line reports the run", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          latestRun: legacyLatestRun({
            netNewCount: 12,
            returnedCount: 40,
            status: "completed",
          }),
        }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Found 12 new out of 40 returned.",
    );
    expect(screen.getAllByText(/Approved by /u)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Undo approval" })).toBeEnabled();
  });
});

const approvedView: SourcingWorkspaceView = Object.freeze({
  ...baseView,
  approval: Object.freeze({
    at: "2026-09-18T09:00:00.000Z",
    byName: "Sam Whitfield",
    kind: "approved" as const,
  }),
  runBlockedReason: null,
});

// A legacy (single-request) run summary, shaped exactly like
// `SourcingRunSummaryView`, for the cases that only vary its status and counts.
function legacyLatestRun(overrides: Readonly<Record<string, unknown>> = {}) {
  return Object.freeze({
    batchSize: 300,
    completedAt: null,
    createdAt: "2026-09-18T09:05:00.000Z",
    failureCode: null,
    id: "44444444-4444-4444-8444-444444444444",
    companyCreditsUsedMilli: 0,
    creditCapMilli: null,
    creditsKnown: false,
    creditsUsedMilli: null,
    hiddenCount: null,
    pendingJudgementCount: 0,
    matchCount: null,
    nearMissCount: null,
    pageCount: 0,
    lineageKind: null,
    parentRunId: null,
    lineageScanPoolAsOfDate: null,
    lineageScanVersionId: "22222222-2222-4222-8222-222222222222",
    resultMatchCount: 0,
    resultNearMissCount: 0,
    recheckedCount: null,
    notRecheckedCount: null,
    findMore: Object.freeze({
      available: false,
      reason: "not_completed" as const,
    }),
    poolTotalCount: null,
    requestedMatchCount: null,
    requirementPassCounts: [],
    scannedCount: null,
    stopReason: null,
    strategyVersionId: "66666666-6666-4666-8666-666666666666",
    netNewCount: 0,
    returnedCount: 0,
    runNumber: 1,
    status: "completed" as const,
    ...overrides,
  });
}

// S4 (PRO-304). matchCount 1 / sampleSize 100 -> a 1% rate; projected for
// the default 50 "Matches to find": pages = ceil(50 / 1) = 50, capped at
// the page cap of 40 -> creditsMilli = 40 * (3,000 + 3,300) = 252,000
// (252 credits), over the fixed 250-credit cap.
const overCapEstimate = Object.freeze({
  companyCreditsMilli: 3300,
  companyFacts: Object.freeze({
    cached: 0,
    fetched: 0,
    needed: 0,
    unfetched: 0,
  }),
  matchCount: 1,
  nearMissCount: 1,
  peopleCreditsMilli: 3000,
  projection: null,
  requirementPassCounts: Object.freeze([]),
  sampleSize: 100,
  scannedCount: 100,
  totalCount: 18_500,
  totalCountRelation: null,
});

// matchCount 50 / sampleSize 100 -> a 50% rate; projected for 50 matches:
// pages = ceil(50 / 50) = 1 -> creditsMilli = 1 * 3,000, comfortably under
// the cap.
const underCapEstimate = Object.freeze({
  ...overCapEstimate,
  companyCreditsMilli: 0,
  matchCount: 50,
  nearMissCount: 20,
});

describe("SourcingActionFooter Run", () => {
  it("posts the roleId and the selected batch size when Run is clicked", async () => {
    runSourcingSearchAction.mockResolvedValueOnce({ status: "idle" });
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={approvedView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run search" }));
    await waitFor(() => expect(runSourcingSearchAction).toHaveBeenCalledOnce());
    const [, formData] = runSourcingSearchAction.mock.calls[0]!;
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("batchSize")).toBe("300");
    expect(formData.get("idempotencyKey")).toEqual(expect.any(String));
  });

  it("disables Run and names the not-approved reason", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={baseView}
      />,
    );
    expect(screen.getByRole("button", { name: "Run search" })).toBeDisabled();
    expect(
      screen.getByText("Approve the strategy before running a search."),
    ).toBeInTheDocument();
  });

  it("disables Run on an archived Role even when approved", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived
        view={approvedView}
      />,
    );
    expect(screen.getByRole("button", { name: "Run search" })).toBeDisabled();
  });

  it("announces a queued search in the status line, not an alert", async () => {
    runSourcingSearchAction.mockResolvedValueOnce({ status: "queued" });
    const { rerender } = renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={approvedView}
      />,
    );
    const status = screen.getByRole("status");
    fireEvent.click(screen.getByRole("button", { name: "Run search" }));
    await waitFor(() => expect(runSourcingSearchAction).toHaveBeenCalled());
    expect(screen.queryByText("Search queued.")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    rerender(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          latestRun: legacyLatestRun({ status: "queued" }),
          runActive: true,
          runBlockedReason: "run_active",
          undoBlockedReason: "run_active",
        }}
      />,
    );
    expect(screen.getByRole("status")).toBe(status);
    expect(status).toHaveTextContent("Queued…");
    expect(filledControls()).toHaveLength(0);
  });

  it("shows the run-active alert without claiming the strategy changed", async () => {
    runSourcingSearchAction.mockResolvedValueOnce({
      code: "run-active",
      status: "error",
    });
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={approvedView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run search" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "A search is already running for this Role.",
    );
  });

  it("shows a running status and disables Run while a search is active", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          latestRun: Object.freeze({
            batchSize: 300,
            completedAt: null,
            createdAt: "2026-09-18T09:05:00.000Z",
            failureCode: null,
            id: "44444444-4444-4444-8444-444444444444",
            companyCreditsUsedMilli: 0,
            creditCapMilli: null,
            creditsKnown: false,
            creditsUsedMilli: null,
            hiddenCount: null,
            pendingJudgementCount: 0,
            matchCount: null,
            nearMissCount: null,
            pageCount: 0,
            lineageKind: null,
            parentRunId: null,
            lineageScanPoolAsOfDate: null,
            lineageScanVersionId: "22222222-2222-4222-8222-222222222222",
            resultMatchCount: 0,
            resultNearMissCount: 0,
            recheckedCount: null,
            notRecheckedCount: null,
            findMore: Object.freeze({
              available: false,
              reason: "not_completed" as const,
            }),
            poolTotalCount: null,
            requestedMatchCount: null,
            requirementPassCounts: [],
            scannedCount: null,
            stopReason: null,
            strategyVersionId: "66666666-6666-4666-8666-666666666666",
            netNewCount: 0,
            returnedCount: 0,
            runNumber: 1,
            status: "running" as const,
          }),
          runActive: true,
        }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Running…");
    const runAgain = screen.getByRole("button", { name: "Run again" });
    expect(runAgain).toBeDisabled();
    expect(runAgain).toHaveAccessibleDescription("Running…");
    expect(filledControls()).toHaveLength(0);
  });

  it("reports a completed run's counts and offers Run again", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          latestRun: Object.freeze({
            batchSize: 300,
            completedAt: "2026-09-18T09:10:00.000Z",
            createdAt: "2026-09-18T09:05:00.000Z",
            failureCode: null,
            id: "44444444-4444-4444-8444-444444444444",
            companyCreditsUsedMilli: 0,
            creditCapMilli: null,
            creditsKnown: false,
            creditsUsedMilli: null,
            hiddenCount: null,
            pendingJudgementCount: 0,
            matchCount: null,
            nearMissCount: null,
            pageCount: 0,
            lineageKind: null,
            parentRunId: null,
            lineageScanPoolAsOfDate: null,
            lineageScanVersionId: "22222222-2222-4222-8222-222222222222",
            resultMatchCount: 0,
            resultNearMissCount: 0,
            recheckedCount: null,
            notRecheckedCount: null,
            findMore: Object.freeze({
              available: false,
              reason: "not_completed" as const,
            }),
            poolTotalCount: null,
            requestedMatchCount: null,
            requirementPassCounts: [],
            scannedCount: null,
            stopReason: null,
            strategyVersionId: "66666666-6666-4666-8666-666666666666",
            netNewCount: 12,
            returnedCount: 40,
            runNumber: 1,
            status: "completed" as const,
          }),
        }}
      />,
    );
    expect(
      screen.getByText("Found 12 new out of 40 returned."),
    ).toBeInTheDocument();
    const runAgain = screen.getByRole("button", { name: "Run again" });
    expect(runAgain).toBeEnabled();
    expect(filledControls()).toEqual([runAgain]);
    expect(
      screen.getByRole("link", { name: "View candidates" }),
    ).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=review&thread=${soleThreadViewId}`,
    );
  });

  it("makes Review the primary action while candidates await a decision", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={3}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          latestRun: legacyLatestRun({ netNewCount: 12, returnedCount: 40 }),
        }}
      />,
    );
    const review = screen.getByRole("link", { name: "Review 3 candidates" });
    expect(review).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=review&thread=${soleThreadViewId}`,
    );
    expect(review).toHaveClass("bg-primary");
    expect(
      screen.queryByRole("link", { name: "View candidates" }),
    ).not.toBeInTheDocument();
    const runAgain = screen.getByRole("button", { name: "Run again" });
    expect(runAgain).toBeEnabled();
    expect(runAgain).not.toHaveClass("bg-primary");
    expect(filledControls()).toEqual([review]);
  });

  it("reads a single waiting candidate in the singular", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={1}
        activation={activeActivation}
        archived={false}
        view={{ ...approvedView, latestRun: legacyLatestRun() }}
      />,
    );
    expect(
      screen.getByRole("link", { name: "Review 1 candidate" }),
    ).toBeVisible();
  });

  it("names a failed run's provider-timeout reason", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          latestRun: Object.freeze({
            batchSize: 300,
            completedAt: "2026-09-18T09:10:00.000Z",
            createdAt: "2026-09-18T09:05:00.000Z",
            failureCode: "provider_timeout",
            id: "44444444-4444-4444-8444-444444444444",
            companyCreditsUsedMilli: 0,
            creditCapMilli: null,
            creditsKnown: false,
            creditsUsedMilli: null,
            hiddenCount: null,
            pendingJudgementCount: 0,
            matchCount: null,
            nearMissCount: null,
            pageCount: 0,
            lineageKind: null,
            parentRunId: null,
            lineageScanPoolAsOfDate: null,
            lineageScanVersionId: "22222222-2222-4222-8222-222222222222",
            resultMatchCount: 0,
            resultNearMissCount: 0,
            recheckedCount: null,
            notRecheckedCount: null,
            findMore: Object.freeze({
              available: false,
              reason: "not_completed" as const,
            }),
            poolTotalCount: null,
            requestedMatchCount: null,
            requirementPassCounts: [],
            scannedCount: null,
            stopReason: null,
            strategyVersionId: "66666666-6666-4666-8666-666666666666",
            netNewCount: 0,
            returnedCount: 0,
            runNumber: 1,
            status: "failed" as const,
          }),
        }}
      />,
    );
    expect(
      screen.getByText("The search provider took too long to answer."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run again" })).toBeEnabled();
  });

  it("directs a failed scoring run to retry its saved results", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          latestRun: Object.freeze({
            batchSize: 100,
            completedAt: "2026-09-23T09:10:00.000Z",
            createdAt: "2026-09-23T09:05:00.000Z",
            failureCode: "sourcing_scoring_incomplete",
            id: "44444444-4444-4444-8444-444444444444",
            companyCreditsUsedMilli: 0,
            creditCapMilli: null,
            creditsKnown: false,
            creditsUsedMilli: null,
            hiddenCount: null,
            pendingJudgementCount: 0,
            matchCount: null,
            nearMissCount: null,
            pageCount: 0,
            lineageKind: null,
            parentRunId: null,
            lineageScanPoolAsOfDate: null,
            lineageScanVersionId: "22222222-2222-4222-8222-222222222222",
            resultMatchCount: 0,
            resultNearMissCount: 0,
            recheckedCount: null,
            notRecheckedCount: null,
            findMore: Object.freeze({
              available: false,
              reason: "not_completed" as const,
            }),
            poolTotalCount: null,
            requestedMatchCount: null,
            requirementPassCounts: [],
            scannedCount: null,
            stopReason: null,
            strategyVersionId: "66666666-6666-4666-8666-666666666666",
            netNewCount: 2,
            returnedCount: 2,
            runNumber: 1,
            status: "failed" as const,
          }),
        }}
      />,
    );
    expect(
      screen.getByText(
        "Candidate scoring did not finish. Review the saved results and retry scoring there.",
      ),
    ).toBeInTheDocument();
  });

  it("falls back to the generic failure reason for an unrecognised code", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          latestRun: Object.freeze({
            batchSize: 300,
            completedAt: "2026-09-18T09:10:00.000Z",
            createdAt: "2026-09-18T09:05:00.000Z",
            failureCode: "an_unrecognised_code",
            id: "44444444-4444-4444-8444-444444444444",
            companyCreditsUsedMilli: 0,
            creditCapMilli: null,
            creditsKnown: false,
            creditsUsedMilli: null,
            hiddenCount: null,
            pendingJudgementCount: 0,
            matchCount: null,
            nearMissCount: null,
            pageCount: 0,
            lineageKind: null,
            parentRunId: null,
            lineageScanPoolAsOfDate: null,
            lineageScanVersionId: "22222222-2222-4222-8222-222222222222",
            resultMatchCount: 0,
            resultNearMissCount: 0,
            recheckedCount: null,
            notRecheckedCount: null,
            findMore: Object.freeze({
              available: false,
              reason: "not_completed" as const,
            }),
            poolTotalCount: null,
            requestedMatchCount: null,
            requirementPassCounts: [],
            scannedCount: null,
            stopReason: null,
            strategyVersionId: "66666666-6666-4666-8666-666666666666",
            netNewCount: 0,
            returnedCount: 0,
            runNumber: 1,
            status: "failed" as const,
          }),
        }}
      />,
    );
    expect(
      screen.getByText("The search could not finish."),
    ).toBeInTheDocument();
  });

  it("posts requestedMatchCount instead of batchSize for a checklist version", async () => {
    runSourcingSearchAction.mockResolvedValueOnce({ status: "idle" });
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{ ...approvedView, isChecklist: true }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run search" }));
    await waitFor(() => expect(runSourcingSearchAction).toHaveBeenCalledOnce());
    const [, formData] = runSourcingSearchAction.mock.calls[0]!;
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("requestedMatchCount")).toBe("50");
    expect(formData.get("batchSize")).toBeNull();
  });

  it("shows scan progress for a running checklist scan", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: Object.freeze({
            batchSize: 100,
            completedAt: null,
            createdAt: "2026-09-26T09:05:00.000Z",
            companyCreditsUsedMilli: 0,
            creditCapMilli: 30000,
            creditsKnown: true,
            creditsUsedMilli: 1500,
            failureCode: null,
            hiddenCount: 1,
            pendingJudgementCount: 0,
            id: "44444444-4444-4444-8444-444444444444",
            matchCount: 3,
            nearMissCount: 1,
            netNewCount: 0,
            pageCount: 2,
            lineageKind: null,
            parentRunId: null,
            lineageScanPoolAsOfDate: null,
            lineageScanVersionId: "22222222-2222-4222-8222-222222222222",
            resultMatchCount: 0,
            resultNearMissCount: 0,
            recheckedCount: null,
            notRecheckedCount: null,
            findMore: Object.freeze({
              available: false,
              reason: "not_completed" as const,
            }),
            poolTotalCount: 250,
            requestedMatchCount: 50,
            requirementPassCounts: [],
            returnedCount: 0,
            runNumber: 1,
            scannedCount: 150,
            status: "running" as const,
            stopReason: null,
            strategyVersionId: versionId,
          }),
          runActive: true,
        }}
      />,
    );
    expect(
      screen.getByText("Scanning… scanned 150 of 250 · 3 matches"),
    ).toBeInTheDocument();
  });

  it("reports a completed checklist scan's counts, credits and stop reason", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: Object.freeze({
            batchSize: 100,
            completedAt: "2026-09-26T09:10:00.000Z",
            createdAt: "2026-09-26T09:05:00.000Z",
            companyCreditsUsedMilli: 0,
            creditCapMilli: 30000,
            creditsKnown: true,
            creditsUsedMilli: 4500,
            failureCode: null,
            hiddenCount: 2,
            pendingJudgementCount: 0,
            id: "44444444-4444-4444-8444-444444444444",
            matchCount: 50,
            nearMissCount: 10,
            netNewCount: 0,
            pageCount: 3,
            lineageKind: null,
            parentRunId: null,
            lineageScanPoolAsOfDate: null,
            lineageScanVersionId: "22222222-2222-4222-8222-222222222222",
            resultMatchCount: 0,
            resultNearMissCount: 0,
            recheckedCount: null,
            notRecheckedCount: null,
            findMore: Object.freeze({
              available: false,
              reason: "not_completed" as const,
            }),
            poolTotalCount: 300,
            requestedMatchCount: 50,
            requirementPassCounts: [],
            returnedCount: 300,
            runNumber: 1,
            scannedCount: 300,
            status: "completed" as const,
            stopReason: "target_reached" as const,
            strategyVersionId: versionId,
          }),
        }}
      />,
    );
    expect(
      screen.getByText(
        "Scanned 300 of 300 · 50 matches, 10 near misses · 4.5 credits · stopped: reached the requested match count",
      ),
    ).toBeInTheDocument();
  });

  it("splits credits into people and company spend once a company-facts definition has been priced (PRO-302 S3)", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: Object.freeze({
            batchSize: 100,
            completedAt: "2026-09-26T09:10:00.000Z",
            createdAt: "2026-09-26T09:05:00.000Z",
            companyCreditsUsedMilli: 1500,
            creditCapMilli: 30000,
            creditsKnown: true,
            creditsUsedMilli: 4500,
            failureCode: null,
            hiddenCount: 2,
            pendingJudgementCount: 0,
            id: "44444444-4444-4444-8444-444444444444",
            matchCount: 50,
            nearMissCount: 10,
            netNewCount: 0,
            pageCount: 3,
            lineageKind: null,
            parentRunId: null,
            lineageScanPoolAsOfDate: null,
            lineageScanVersionId: "22222222-2222-4222-8222-222222222222",
            resultMatchCount: 0,
            resultNearMissCount: 0,
            recheckedCount: null,
            notRecheckedCount: null,
            findMore: Object.freeze({
              available: false,
              reason: "not_completed" as const,
            }),
            poolTotalCount: 300,
            requestedMatchCount: 50,
            requirementPassCounts: [],
            returnedCount: 300,
            runNumber: 1,
            scannedCount: 300,
            status: "completed" as const,
            stopReason: "target_reached" as const,
            strategyVersionId: versionId,
          }),
        }}
      />,
    );
    expect(
      screen.getByText(
        "Scanned 300 of 300 · 50 matches, 10 near misses · 6.0 credits (4.5 people + 1.5 company) · stopped: reached the requested match count",
      ),
    ).toBeInTheDocument();
  });

  it("names an unknown credit spend rather than a fabricated zero", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: Object.freeze({
            batchSize: 100,
            completedAt: "2026-09-26T09:10:00.000Z",
            createdAt: "2026-09-26T09:05:00.000Z",
            companyCreditsUsedMilli: 0,
            creditCapMilli: 30000,
            creditsKnown: false,
            creditsUsedMilli: null,
            failureCode: null,
            hiddenCount: 0,
            pendingJudgementCount: 0,
            id: "44444444-4444-4444-8444-444444444444",
            matchCount: 5,
            nearMissCount: 0,
            netNewCount: 0,
            pageCount: 1,
            lineageKind: null,
            parentRunId: null,
            lineageScanPoolAsOfDate: null,
            lineageScanVersionId: "22222222-2222-4222-8222-222222222222",
            resultMatchCount: 0,
            resultNearMissCount: 0,
            recheckedCount: null,
            notRecheckedCount: null,
            findMore: Object.freeze({
              available: false,
              reason: "not_completed" as const,
            }),
            poolTotalCount: null,
            requestedMatchCount: 50,
            requirementPassCounts: [],
            returnedCount: 100,
            runNumber: 1,
            scannedCount: 100,
            status: "completed" as const,
            stopReason: "pool_exhausted" as const,
            strategyVersionId: versionId,
          }),
        }}
      />,
    );
    expect(
      screen.getByText(
        "Scanned 100 · 5 matches, 0 near misses · credits unknown · stopped: the provider's pool was exhausted",
      ),
    ).toBeInTheDocument();
  });

  it("shows the footer's own estimate line, re-projected for the selected count", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestEstimate: underCapEstimate,
        }}
      />,
    );
    expect(
      screen.getByText(
        "~18,500 in pool · 50% of a 100-person sample passed · about 3 credits for 50 matches",
      ),
    ).toBeInTheDocument();
    // The select is labelled on screen, not only for a screen reader.
    const label = screen.getByText("Matches to find");
    expect(label).not.toHaveClass("sr-only");
    expect(label).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: "Matches to find" }),
    ).toBeEnabled();
  });

  it("labels the legacy batch-size select on screen", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={approvedView}
      />,
    );
    expect(screen.getByText("Candidates to fetch")).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: "Candidates to fetch" }),
    ).toBeEnabled();
  });

  it("opens the credit-cap confirmation instead of submitting when the projection exceeds the cap", async () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestEstimate: overCapEstimate,
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run search" }));
    expect(runSourcingSearchAction).not.toHaveBeenCalled();
    expect(
      screen.getByText("This search may hit the credit cap"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Based on the last estimate, finding 50 matches would use about 252 credits — more than the 250-credit cap. The search will likely stop early once it reaches the cap.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Run anyway" }));
    await waitFor(() => expect(runSourcingSearchAction).toHaveBeenCalledOnce());
    const [, formData] = runSourcingSearchAction.mock.calls[0]!;
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("requestedMatchCount")).toBe("50");
    expect(formData.get("acknowledgeCreditCap")).toBe("1");
  });

  it("closes the credit-cap confirmation and returns focus on Cancel", async () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestEstimate: overCapEstimate,
        }}
      />,
    );
    const runButton = screen.getByRole("button", { name: "Run search" });
    fireEvent.click(runButton);
    expect(
      screen.getByText("This search may hit the credit cap"),
    ).toBeInTheDocument();

    // The dialog's icon close button also carries the "Cancel" accessible
    // name (`closeLabel`); the visible text button is the footer's own.
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]!);
    expect(
      screen.queryByText("This search may hit the credit cap"),
    ).not.toBeInTheDocument();
    expect(runSourcingSearchAction).not.toHaveBeenCalled();
    await waitFor(() => expect(runButton).toHaveFocus());
  });

  it("submits directly at exactly 250 credits", async () => {
    runSourcingSearchAction.mockResolvedValueOnce({ status: "idle" });
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestEstimate: { ...overCapEstimate, companyCreditsMilli: 3250 },
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run search" }));
    expect(
      screen.queryByText("This search may hit the credit cap"),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(runSourcingSearchAction).toHaveBeenCalledOnce());
    const [, formData] = runSourcingSearchAction.mock.calls[0]!;
    expect(formData.get("acknowledgeCreditCap")).toBeNull();
  });

  it("submits directly for a projection the 100-credit cap used to stop", async () => {
    runSourcingSearchAction.mockResolvedValueOnce({ status: "idle" });
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestEstimate: {
            ...overCapEstimate,
            companyCreditsMilli: 2100,
            matchCount: 2,
          },
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run search" }));
    expect(
      screen.queryByText("This search may hit the credit cap"),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(runSourcingSearchAction).toHaveBeenCalledOnce());
    const [, formData] = runSourcingSearchAction.mock.calls[0]!;
    expect(formData.get("acknowledgeCreditCap")).toBeNull();
  });

  it("submits directly, without the confirmation, when the projection stays under the cap", async () => {
    runSourcingSearchAction.mockResolvedValueOnce({ status: "idle" });
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestEstimate: underCapEstimate,
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run search" }));
    expect(
      screen.queryByText("This search may hit the credit cap"),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(runSourcingSearchAction).toHaveBeenCalledOnce());
    const [, formData] = runSourcingSearchAction.mock.calls[0]!;
    expect(formData.get("acknowledgeCreditCap")).toBeNull();
  });
});

// S5a (PRO-303). A completed checklist run's full lineage summary, shaped
// exactly like `SourcingRunSummaryView`.
function checklistCompletedLatestRun(
  overrides: Readonly<Record<string, unknown>> = {},
) {
  return Object.freeze({
    batchSize: 100,
    completedAt: "2026-09-20T09:10:00.000Z",
    createdAt: "2026-09-20T09:05:00.000Z",
    companyCreditsUsedMilli: 0,
    creditCapMilli: 30000,
    creditsKnown: true,
    creditsUsedMilli: 4500,
    failureCode: null,
    findMore: Object.freeze({ available: true, reason: "none" as const }),
    hiddenCount: 1,
    pendingJudgementCount: 0,
    id: "44444444-4444-4444-8444-444444444444",
    lineageKind: null,
    lineageScanPoolAsOfDate: "2026-09-20",
    lineageScanVersionId: versionId,
    matchCount: 50,
    nearMissCount: 5,
    netNewCount: 0,
    notRecheckedCount: null,
    pageCount: 3,
    parentRunId: null,
    poolTotalCount: 400,
    recheckedCount: null,
    requestedMatchCount: 50,
    requirementPassCounts: [],
    resultMatchCount: 50,
    resultNearMissCount: 5,
    returnedCount: 300,
    runNumber: 1,
    scannedCount: 300,
    status: "completed" as const,
    stopReason: "target_reached" as const,
    strategyVersionId: versionId,
    ...overrides,
  });
}

describe("SourcingActionFooter Find N more (S5a, PRO-303)", () => {
  it("offers the selector and button once findMore is available", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun(),
        }}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Find more" }),
    ).toBeInTheDocument();
  });

  it("opens the credit-cap confirmation instead of submitting when the projection exceeds the cap", async () => {
    findMoreSourcingMatchesAction.mockResolvedValueOnce({ status: "idle" });
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestEstimate: overCapEstimate,
          latestRun: checklistCompletedLatestRun(),
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Find more" }));
    expect(findMoreSourcingMatchesAction).not.toHaveBeenCalled();
    expect(
      screen.getByText("This search may hit the credit cap"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Based on the last estimate, finding 50 matches would use about 252 credits — more than the 250-credit cap. The search will likely stop early once it reaches the cap.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Run anyway" }));
    await waitFor(() =>
      expect(findMoreSourcingMatchesAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = findMoreSourcingMatchesAction.mock.calls[0]!;
    expect(formData.get("acknowledgeCreditCap")).toBe("1");
  });

  it("posts the roleId and the selected match count when Find more is clicked", async () => {
    findMoreSourcingMatchesAction.mockResolvedValueOnce({ status: "idle" });
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun(),
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Find more" }));
    await waitFor(() =>
      expect(findMoreSourcingMatchesAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = findMoreSourcingMatchesAction.mock.calls[0]!;
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("requestedMatchCount")).toBe("50");
    expect(formData.get("idempotencyKey")).toEqual(expect.any(String));
  });

  it("leaves Find more out entirely when it is unavailable", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun({
            findMore: Object.freeze({
              available: false,
              reason: "pool_changed_possible" as const,
            }),
          }),
        }}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Find more" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Matches to find more")).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        "The strategy has changed since this search ran. Run a new search to use the current pool.",
      ),
    ).not.toBeInTheDocument();
  });

  it("labels the Find more select on screen", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun(),
        }}
      />,
    );
    expect(screen.getByText("Matches to find more")).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: "Matches to find more" }),
    ).toBeEnabled();
  });

  it("shows the rescore status line for a rescore lineage member", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun({
            lineageKind: "rescore" as const,
            matchCount: 74,
            nearMissCount: 10,
            notRecheckedCount: 3,
            recheckedCount: 420,
          }),
        }}
      />,
    );
    expect(
      screen.getByText(
        "Re-checked 420 people: 74 still match, 10 near-misses · 0 credits · 3 not re-checked (redacted)",
      ),
    ).toBeInTheDocument();
  });

  it("shows the continuation status line for a completed continuation", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun({
            lineageKind: "continuation" as const,
            matchCount: 80,
            nearMissCount: 12,
            scannedCount: 150,
            stopReason: "target_reached" as const,
          }),
        }}
      />,
    );
    expect(
      screen.getByText(
        "Found 150 more people scanned · 80 matches and 12 near-misses in all · stopped: reached the requested match count",
      ),
    ).toBeInTheDocument();
  });
});

describe("SourcingActionFooter judgement scoring (S6, PRO-305)", () => {
  it("reads plain scoring for an evaluating checklist run with nothing awaiting the judge", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun({
            pendingJudgementCount: 0,
            status: "evaluating" as const,
          }),
        }}
      />,
    );
    expect(screen.getByText("Scoring candidates…")).toBeInTheDocument();
  });

  it("names how many survivors the AI is still checking and that counts are provisional", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun({
            pendingJudgementCount: 12,
            status: "evaluating" as const,
          }),
        }}
      />,
    );
    expect(
      screen.getByText(
        "Scoring candidates… 12 still being checked by AI. Match counts are provisional and can drop.",
      ),
    ).toBeInTheDocument();
  });

  it("reads scoring, not re-checking, for a rescore that reached the judge", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun({
            lineageKind: "rescore" as const,
            pendingJudgementCount: 3,
            recheckedCount: 40,
            status: "evaluating" as const,
          }),
        }}
      />,
    );
    expect(
      screen.getByText(
        "Scoring candidates… 3 still being checked by AI. Match counts are provisional and can drop.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Re-checking/u)).toBeNull();
  });
});

describe("SourcingActionFooter chats (PRO-327)", () => {
  const otherChat = "55555555-5555-4555-8555-555555555555";
  const searchInOtherChat = Object.freeze({
    ownedByViewedThread: false,
    runId: "66666666-6666-4666-8666-666666666666",
    runNumber: 4,
    status: "running" as const,
    strategyId: otherChat,
    threadNumber: 1,
    threadTitle: "Fintech SDRs",
  });
  const blockedByOtherChat: SourcingWorkspaceView = Object.freeze({
    ...approvedView,
    activeRun: searchInOtherChat,
    runActive: true,
    runBlockedReason: "other_thread_run_active" as const,
  });

  it("names the chat whose search is running, links to it and disables Run", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={blockedByOtherChat}
      />,
    );

    const link = screen.getByRole("link", { name: "“Fintech SDRs”" });
    expect(link).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?thread=${otherChat}`,
    );
    expect(link.parentElement).toHaveTextContent(
      "A search is running in “Fintech SDRs”. Run and Find more wait until it finishes.",
    );
    const run = screen.getByRole("button", { name: "Run search" });
    expect(run).toBeDisabled();
    expect(run).toHaveAttribute("aria-describedby", link.parentElement!.id);
  });

  it("reads an untitled chat as New chat", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...blockedByOtherChat,
          activeRun: { ...searchInOtherChat, threadTitle: null },
        }}
      />,
    );

    expect(screen.getByRole("link", { name: "“New chat”" })).toBeVisible();
  });

  it("disables Find more with the same reason and still lets this chat's approval be undone", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...blockedByOtherChat,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun(),
        }}
      />,
    );

    const findMore = screen.getByRole("button", { name: "Find more" });
    expect(findMore).toBeDisabled();
    const links = screen.getAllByRole("link", { name: "“Fintech SDRs”" });
    expect(links).toHaveLength(1);
    // Run, Find more and both selects name the one note as their reason.
    const note = links[0]!.parentElement!;
    expect(findMore).toHaveAttribute("aria-describedby", note.id);
    expect(
      screen.getByRole("combobox", { name: "Matches to find" }),
    ).toHaveAttribute("aria-describedby", note.id);
    expect(
      screen.getByRole("combobox", { name: "Matches to find more" }),
    ).toHaveAttribute("aria-describedby", note.id);
    expect(screen.getByRole("button", { name: "Undo approval" })).toBeEnabled();
  });

  it("posts the chat on Approve, Run and Find more", async () => {
    setSourcingStrategyApprovalAction.mockClear();
    runSourcingSearchAction.mockClear();
    findMoreSourcingMatchesAction.mockClear();
    const { unmount } = renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{ ...baseView, approval: { kind: "not_approved" } }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve strategy" }));
    await waitFor(() =>
      expect(setSourcingStrategyApprovalAction).toHaveBeenCalledOnce(),
    );
    expect(
      setSourcingStrategyApprovalAction.mock.calls[0]![1].get("threadId"),
    ).toBe(soleThreadView.threadId);
    unmount();

    const second = renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={approvedView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run search" }));
    await waitFor(() => expect(runSourcingSearchAction).toHaveBeenCalledOnce());
    expect(runSourcingSearchAction.mock.calls[0]![1].get("threadId")).toBe(
      soleThreadView.threadId,
    );
    second.unmount();

    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun(),
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Find more" }));
    await waitFor(() =>
      expect(findMoreSourcingMatchesAction).toHaveBeenCalledOnce(),
    );
    expect(
      findMoreSourcingMatchesAction.mock.calls[0]![1].get("threadId"),
    ).toBe(soleThreadView.threadId);
  });

  it("reads an archived chat as read-only with its own reason, not the Role's", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{ ...approvedView, threadArchived: true }}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Undo approval" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run search" })).toBeDisabled();
    expect(
      screen.getAllByText(
        "This chat is archived, so its strategy cannot be approved. Restore it first.",
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/This Role is archived/u)).toBeNull();
  });

  it("points an unapproved chat at the approved one when activating", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={{
          status: "ready",
          view: {
            ...draftActivation.view,
            readiness: "strategy_not_approved",
          },
        }}
        archived={false}
        view={{
          ...baseView,
          otherApprovedThread: {
            id: otherChat,
            threadNumber: 2,
            title: "NYC sellers",
          },
        }}
      />,
    );

    const link = screen.getByRole("link", { name: "“NYC sellers”" });
    expect(link).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?thread=${otherChat}`,
    );
    expect(link.parentElement).toHaveTextContent(
      "This chat's strategy isn't approved yet. “NYC sellers” is: activate from there.",
    );
    expect(
      screen.getByRole("button", { name: "Activate Role" }),
    ).toBeDisabled();
  });

  it("stays quiet about other chats once this one is ready, and for an active Role", () => {
    const { unmount } = renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={draftActivation}
        archived={false}
        view={{
          ...approvedView,
          otherApprovedThread: {
            id: otherChat,
            threadNumber: 2,
            title: "NYC sellers",
          },
        }}
      />,
    );
    expect(screen.queryByRole("link", { name: "“NYC sellers”" })).toBeNull();
    unmount();

    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={{
          ...baseView,
          otherApprovedThread: {
            id: otherChat,
            threadNumber: 2,
            title: "NYC sellers",
          },
        }}
      />,
    );
    expect(screen.queryByRole("link", { name: "“NYC sellers”" })).toBeNull();
  });
});

describe("SourcingActionFooter Analyze (PRO-467)", () => {
  function renderFooter(
    view: SourcingWorkspaceView = baseView,
    archived = false,
  ) {
    return renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        activation={activeActivation}
        archived={archived}
        reviewCount={0}
        view={view}
      />,
    );
  }

  const analyzeButton = () => screen.getByRole("button", { name: "Analyze" });

  it("offers an optional Analyze beside Approve whether or not anything is approved", () => {
    renderFooter();

    expect(analyzeButton()).toBeEnabled();
    expect(analyzeButton()).toHaveAttribute("type", "submit");
    expect(analyzeButton().closest("form")).not.toBe(
      screen.getByRole("button", { name: "Approve strategy" }).closest("form"),
    );
    expect(
      screen.getByRole("button", { name: "Approve strategy" }),
    ).toBeEnabled();
    expect(analyzeButton()).toHaveAccessibleDescription(
      "Optional. Checks the strategy before you approve it.",
    );
  });

  it("is still offered once the strategy is approved", () => {
    renderFooter({
      ...baseView,
      approval: {
        at: "2026-09-18T09:00:00.000Z",
        byName: "Sam Whitfield",
        kind: "approved",
      },
    });

    expect(analyzeButton()).toBeEnabled();
    expect(screen.getByRole("button", { name: "Undo approval" })).toBeEnabled();
  });

  it("posts the chat and a fresh idempotency key for every press, and opens the dialog while it is queued", async () => {
    analyzeSourcingStrategyAction.mockClear();
    let release: () => void = () => undefined;
    analyzeSourcingStrategyAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: "sent" });
        }),
    );
    renderFooter();

    fireEvent.click(analyzeButton());
    await waitFor(() =>
      expect(analyzeSourcingStrategyAction).toHaveBeenCalledOnce(),
    );
    expect(
      await screen.findByRole("dialog", { name: "Strategy analysis" }),
    ).toHaveTextContent("Analyzing your strategy");
    release();
    await waitFor(() => expect(analyzeButton()).toBeEnabled());
    fireEvent.click(analyzeButton());
    await waitFor(() =>
      expect(analyzeSourcingStrategyAction).toHaveBeenCalledTimes(2),
    );

    const [, first] = analyzeSourcingStrategyAction.mock.calls[0]!;
    const [, second] = analyzeSourcingStrategyAction.mock.calls[1]!;
    expect([...first.keys()].sort()).toEqual([
      "idempotencyKey",
      "roleId",
      "threadId",
    ]);
    expect(first.get("roleId")).toBe(roleId);
    expect(first.get("threadId")).toBe(soleThreadViewId);
    expect(first.get("idempotencyKey")).toMatch(/^[0-9a-f-]{36}$/u);
    expect(second.get("idempotencyKey")).not.toBe(first.get("idempotencyKey"));
  });

  it.each([
    [
      "empty_strategy",
      "Describe who you want in the chat first. There is no strategy to analyze yet.",
    ],
    [
      "brain_not_approved",
      "The Role Brain must be approved before the strategy can be analyzed.",
    ],
    [
      "not_checklist",
      "This strategy was made before checklists, so it cannot be analyzed. Describe the search again in the chat to build a checklist.",
    ],
    [
      "turn_active",
      "The sourcing agent is still working in this chat. Analyze when it finishes.",
    ],
  ] as const)(
    "disables Analyze with the %s reason and leaves Approve alone",
    (analyzeBlockedReason, text) => {
      renderFooter({ ...baseView, analyzeBlockedReason });

      expect(analyzeButton()).toBeDisabled();
      expect(analyzeButton()).toHaveAccessibleDescription(text);
    },
  );

  it("disables Analyze for an archived Role or chat, with its own reason", () => {
    const { unmount } = renderFooter(baseView, true);
    expect(analyzeButton()).toBeDisabled();
    expect(analyzeButton()).toHaveAccessibleDescription(
      "This Role is archived, so its strategy cannot be analyzed.",
    );
    unmount();

    renderFooter({ ...baseView, threadArchived: true });
    expect(analyzeButton()).toBeDisabled();
    expect(analyzeButton()).toHaveAccessibleDescription(
      "This chat is archived, so its strategy cannot be analyzed. Restore it first.",
    );
  });

  it("says it is analyzing while an analysis runs, and a press reopens the dialog without asking again", () => {
    analyzeSourcingStrategyAction.mockClear();
    renderFooter({
      ...baseView,
      analysis: analysisView({
        progressLabel: "estimating",
        status: "running",
        suggestions: [],
        summary: null,
        verdict: null,
      }),
      analyzeBlockedReason: null,
      hasActiveTurn: true,
    });

    expect(analyzeButton()).toBeEnabled();
    expect(analyzeButton()).toHaveAccessibleDescription("Analyzing…");
    expect(
      screen.getByRole("button", { name: "Approve strategy" }),
    ).toBeEnabled();

    fireEvent.click(analyzeButton());

    expect(
      screen.getByRole("dialog", { name: "Strategy analysis" }),
    ).toHaveTextContent("Analyzing your strategy");
    expect(analyzeSourcingStrategyAction).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a current analysis with suggestions",
      analysisView({
        suggestions: [
          analysisSuggestionView(),
          analysisSuggestionView({
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
            ordinal: 2,
          }),
        ],
      }),
      "Analysis ready: 2 suggestions",
    ],
    [
      "a current analysis with one suggestion",
      analysisView(),
      "Analysis ready: 1 suggestion",
    ],
    [
      "a current analysis that suggests nothing",
      analysisView({ suggestions: [], verdict: "about_right" }),
      "Analysis ready: no changes suggested",
    ],
    [
      "a partly applied analysis",
      analysisView({
        suggestions: [
          analysisSuggestionView({
            appliedVersionNumber: 2,
            status: "applied",
          }),
          analysisSuggestionView({
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
            ordinal: 2,
          }),
        ],
      }),
      "1 of 2 suggestions applied",
    ],
    [
      "a fully applied analysis of one suggestion",
      analysisView({
        suggestions: [
          analysisSuggestionView({
            appliedVersionNumber: 2,
            status: "applied",
          }),
        ],
      }),
      "1 of 1 suggestion applied",
    ],
    [
      "an analysis of an earlier version",
      analysisView({ isCurrent: false }),
      "Analysis is for version 1. Analyze again for the current checklist.",
    ],
    [
      "a failed analysis",
      analysisView({
        errorCode: "provider_timeout",
        status: "failed",
        suggestions: [],
        summary: null,
        verdict: null,
      }),
      "The last analysis didn't finish. Open it to try again.",
    ],
  ] as const)("captions %s", (_name, analysis, text) => {
    renderFooter({ ...baseView, analysis });

    expect(analyzeButton()).toBeEnabled();
    expect(analyzeButton()).toHaveAccessibleDescription(text);
  });

  it("reopens a current analysis in the dialog instead of asking again", () => {
    analyzeSourcingStrategyAction.mockClear();
    renderFooter({ ...baseView, analysis: analysisView() });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(analyzeButton());

    const dialog = screen.getByRole("dialog", { name: "Strategy analysis" });
    expect(dialog).toHaveTextContent("Founding Go-To-Market Hire");
    expect(dialog).toHaveTextContent("Verdict: too broad");
    expect(analyzeSourcingStrategyAction).not.toHaveBeenCalled();
  });

  it("asks again when the analysis is of an earlier version", async () => {
    analyzeSourcingStrategyAction.mockClear();
    renderFooter({
      ...baseView,
      analysis: analysisView({ isCurrent: false }),
    });

    fireEvent.click(analyzeButton());

    await waitFor(() =>
      expect(analyzeSourcingStrategyAction).toHaveBeenCalledOnce(),
    );
  });

  it.each([
    ["turn-in-flight", "The sourcing agent is already working in this chat."],
    ["strategy-empty", "There is no strategy to analyze yet."],
    ["unavailable", "The analysis could not be started. Try again."],
  ] as const)(
    "shows the %s refusal as an alert and closes the dialog",
    async (code, text) => {
      analyzeSourcingStrategyAction.mockResolvedValueOnce({
        code,
        status: "error",
      });
      renderFooter();

      fireEvent.click(analyzeButton());

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("That didn't go through");
      expect(alert).toHaveTextContent(text);
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
    },
  );

  it("never carries the primary fill, so Approve, Run or Review stays the one primary", () => {
    renderFooter();

    expect(analyzeButton()).not.toHaveClass("bg-primary");
  });
});

describe("primaryAction", () => {
  const idle = {
    activateShown: false,
    approved: true,
    hasRun: false,
    ownRunActive: false,
    readOnly: false,
    reviewCount: 0,
  };

  it.each([
    ["a running search of this chat leaves none", { ownRunActive: true }, null],
    [
      "a running search outranks waiting candidates",
      { ownRunActive: true, reviewCount: 4 },
      null,
    ],
    [
      "a read-only chat with nothing to review leaves none",
      { readOnly: true },
      null,
    ],
    [
      "a read-only chat still offers Review",
      { readOnly: true, reviewCount: 2 },
      "review",
    ],
    ["an unapproved version offers Approve", { approved: false }, "approve"],
    [
      "Approve outranks Activate",
      { approved: false, activateShown: true },
      "approve",
    ],
    [
      "an approved draft Role offers Activate",
      { activateShown: true },
      "activate",
    ],
    [
      "Activate outranks Review",
      { activateShown: true, reviewCount: 1 },
      "activate",
    ],
    ["waiting candidates offer Review", { reviewCount: 3 }, "review"],
    ["Review outranks Run again", { reviewCount: 3, hasRun: true }, "review"],
    ["a first search offers Run", {}, "run"],
    ["a decided run offers Run again", { hasRun: true }, "runAgain"],
  ] as const)("%s", (_name, overrides, expected) => {
    expect(primaryAction({ ...idle, ...overrides })).toBe(expected);
  });
});

describe("SourcingActionFooter one primary per state", () => {
  const otherChat = "55555555-5555-4555-8555-555555555555";
  const draftReady: SourcingActivationData = draftActivation;
  const draftBlocked: SourcingActivationData = {
    status: "ready",
    view: {
      ...draftActivation.view,
      readiness: "role_brain_not_approved",
      roleBrainVersionId: null,
    },
  };
  const companyInactive: SourcingActivationData = {
    status: "ready",
    view: { ...activeActivation.view, readiness: "company_inactive" },
  };

  type Row = Readonly<{
    activation: SourcingActivationData;
    archived?: boolean;
    filled: string | null;
    name: string;
    reviewCount?: number;
    view: SourcingWorkspaceView;
  }>;

  const rows: readonly Row[] = [
    {
      name: "no strategy yet",
      activation: activeActivation,
      view: {
        ...baseView,
        analysis: null,
        analyzeBlockedReason: "empty_strategy",
        approval: { kind: "unavailable" },
        approveBlockedReason: "empty_strategy",
        currentVersionId: null,
        hasStrategy: false,
      },
      filled: "Approve strategy",
    },
    {
      name: "not approved, the Role Brain not approved",
      activation: activeActivation,
      view: { ...baseView, approveBlockedReason: "brain_not_approved" },
      filled: "Approve strategy",
    },
    {
      name: "not approved and ready to approve",
      activation: activeActivation,
      view: baseView,
      filled: "Approve strategy",
    },
    {
      name: "a stale approval",
      activation: activeActivation,
      view: {
        ...baseView,
        approval: { approvedVersionNumber: 1, kind: "stale" },
      },
      filled: "Approve strategy",
    },
    {
      name: "approved, the Role still a draft and ready",
      activation: draftReady,
      view: approvedView,
      filled: "Activate Role",
    },
    {
      name: "approved, activation blocked",
      activation: draftBlocked,
      view: approvedView,
      filled: "Activate Role",
    },
    {
      name: "approved, activation unavailable",
      activation: { status: "unavailable" },
      view: approvedView,
      filled: "Activate Role",
    },
    {
      name: "approved, the Role Active under an inactive Company",
      activation: companyInactive,
      view: approvedView,
      filled: "Run search",
    },
    {
      name: "approved and Active with no search yet",
      activation: activeActivation,
      view: approvedView,
      filled: "Run search",
    },
    {
      name: "another chat's search running",
      activation: activeActivation,
      view: {
        ...approvedView,
        activeRun: {
          ownedByViewedThread: false,
          runId: "66666666-6666-4666-8666-666666666666",
          runNumber: 4,
          status: "running",
          strategyId: otherChat,
          threadNumber: 1,
          threadTitle: "Fintech SDRs",
        },
        runActive: true,
        runBlockedReason: "other_thread_run_active",
      },
      filled: "Run search",
    },
    {
      name: "this chat's search running",
      activation: activeActivation,
      view: {
        ...approvedView,
        latestRun: legacyLatestRun({ status: "running" }),
        runActive: true,
        runBlockedReason: "run_active",
        undoBlockedReason: "run_active",
      },
      filled: null,
    },
    {
      name: "a completed search with candidates to review",
      activation: activeActivation,
      reviewCount: 3,
      view: { ...approvedView, latestRun: legacyLatestRun() },
      filled: "Review 3 candidates",
    },
    {
      name: "a completed search, every candidate decided",
      activation: activeActivation,
      view: { ...approvedView, latestRun: legacyLatestRun() },
      filled: "Run again",
    },
    {
      name: "a failed search",
      activation: activeActivation,
      view: {
        ...approvedView,
        latestRun: legacyLatestRun({
          failureCode: "provider_timeout",
          status: "failed",
        }),
      },
      filled: "Run again",
    },
    {
      name: "an archived Role with nothing to review",
      activation: activeActivation,
      archived: true,
      view: approvedView,
      filled: null,
    },
    {
      name: "an archived chat with candidates to review",
      activation: activeActivation,
      reviewCount: 2,
      view: { ...approvedView, threadArchived: true },
      filled: "Review 2 candidates",
    },
  ];

  it.each(rows)("fills exactly one control, or none, for $name", (row) => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        activation={row.activation}
        archived={row.archived ?? false}
        reviewCount={row.reviewCount ?? 0}
        view={row.view}
      />,
    );
    expect(
      filledControls().map((control) => control.textContent?.trim()),
    ).toEqual(row.filled === null ? [] : [row.filled]);
  });

  it.each(rows)(
    "states a reason for every disabled control for $name",
    (row) => {
      renderWithIntl(
        <SourcingActionFooter
          roleTitle="Founding Go-To-Market Hire"
          activation={row.activation}
          archived={row.archived ?? false}
          reviewCount={row.reviewCount ?? 0}
          view={row.view}
        />,
      );
      const footer = document.querySelector<HTMLElement>(
        '[data-slot="sourcing-action-footer"]',
      )!;
      for (const control of footer.querySelectorAll<HTMLElement>(
        "button:disabled",
      )) {
        expect(control).toHaveAccessibleDescription();
      }
    },
  );

  it("renders no Activate or time zone control, and no activation heading, for an Active Role", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        activation={activeActivation}
        archived={false}
        reviewCount={0}
        view={approvedView}
      />,
    );
    expect(screen.queryByText("Role activation")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Activate Role" }),
    ).not.toBeInTheDocument();
  });

  it("shows the time zone field and Activate for a draft Role", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        activation={draftActivation}
        archived={false}
        reviewCount={0}
        view={approvedView}
      />,
    );
    expect(screen.getByText("Role activation")).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Role time zone" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Activate Role" })).toBeEnabled();
  });

  it("announces a finished activation in the status line, not an alert", async () => {
    activateRoleForSourcingAction.mockClear();
    activateRoleForSourcingAction.mockResolvedValueOnce({ status: "success" });
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        activation={draftActivation}
        archived={false}
        reviewCount={0}
        view={approvedView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Activate Role" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Role activated. Saved runs can now be reviewed.",
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps every touch target at least 44px tall below lg", () => {
    renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        activation={draftActivation}
        archived={false}
        reviewCount={0}
        view={{
          ...approvedView,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun(),
        }}
      />,
    );
    const footer = document.querySelector<HTMLElement>(
      '[data-slot="sourcing-action-footer"]',
    )!;
    const controls = Array.from(
      footer.querySelectorAll<HTMLElement>(
        'button[type="submit"], button[role="combobox"], a[href], [data-slot="input-group"]',
      ),
    );
    // Approve/Undo, Activate, Run, Find more, both selects, the time zone
    // field's group and the View candidates link.
    expect(controls.length).toBeGreaterThanOrEqual(8);
    for (const control of controls) {
      expect(control.className).toContain("min-h-11");
      expect(control.className).toContain("lg:min-h-0");
    }
  });

  it("moves focus to the next step once activation removes Activate", async () => {
    activateRoleForSourcingAction.mockClear();
    activateRoleForSourcingAction.mockResolvedValueOnce({ status: "success" });
    const { rerender } = renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        activation={draftActivation}
        archived={false}
        reviewCount={0}
        view={approvedView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Activate Role" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Role activated. Saved runs can now be reviewed.",
      ),
    );
    rerender(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        activation={activeActivation}
        archived={false}
        reviewCount={0}
        view={approvedView}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Run search" })).toHaveFocus(),
    );
  });
});

describe("SourcingActionFooter Stop search (PRO-454)", () => {
  const activeRunId = "44444444-4444-4444-8444-444444444444";

  function runningView(
    run: Readonly<Record<string, unknown>> = {},
    owned = true,
  ): SourcingWorkspaceView {
    return {
      ...approvedView,
      activeRun: Object.freeze({
        ownedByViewedThread: owned,
        runId: activeRunId,
        runNumber: 1,
        status: "running" as const,
        strategyId: "99999999-9999-4999-8999-999999999999",
        threadNumber: 1,
        threadTitle: null,
      }),
      isChecklist: true,
      latestRun: legacyLatestRun({
        requestedMatchCount: 50,
        scannedCount: 40,
        status: "running",
        ...run,
      }),
      runActive: true,
      runBlockedReason: owned
        ? ("run_active" as const)
        : ("other_thread_run_active" as const),
      undoBlockedReason: "run_active",
    };
  }

  function renderFooter(view: SourcingWorkspaceView, archived = false) {
    return renderWithIntl(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={archived}
        view={view}
      />,
    );
  }

  it("posts the Role and the running search without asking for confirmation", async () => {
    stopSourcingRunAction.mockClear();
    renderFooter(runningView());

    const stop = screen.getByRole("button", { name: "Stop search" });
    expect(stop).toHaveAccessibleDescription(/Scanning/u);
    fireEvent.click(stop);

    await waitFor(() => expect(stopSourcingRunAction).toHaveBeenCalledOnce());
    const form = stopSourcingRunAction.mock.calls[0]![1];
    expect(Object.fromEntries(form.entries())).toEqual({
      roleId,
      runId: activeRunId,
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      await screen.findByText(
        "Search stopped. Credits already spent are kept.",
      ),
    ).toBeInTheDocument();
  });

  it("offers Stop for a queued single-request search", () => {
    renderFooter(runningView({ requestedMatchCount: null, status: "queued" }));
    expect(
      screen.getByRole("button", { name: "Stop search" }),
    ).toBeInTheDocument();
  });

  it("does not offer Stop for a single-request search that is already running", () => {
    renderFooter(runningView({ requestedMatchCount: null, status: "running" }));
    expect(
      screen.queryByRole("button", { name: "Stop search" }),
    ).not.toBeInTheDocument();
  });

  it("does not offer Stop for a rescore, which spends no credit", () => {
    renderFooter(runningView({ lineageKind: "rescore" }));
    expect(
      screen.queryByRole("button", { name: "Stop search" }),
    ).not.toBeInTheDocument();
  });

  it("does not offer Stop from a chat that does not own the search", () => {
    renderFooter(runningView({}, false));
    expect(
      screen.queryByRole("button", { name: "Stop search" }),
    ).not.toBeInTheDocument();
  });

  it("does not offer Stop on an archived Role or chat", () => {
    renderFooter(runningView(), true);
    expect(
      screen.queryByRole("button", { name: "Stop search" }),
    ).not.toBeInTheDocument();
  });

  it("does not offer Stop when no search is running", () => {
    renderFooter({
      ...approvedView,
      latestRun: legacyLatestRun({ status: "completed" }),
    });
    expect(
      screen.queryByRole("button", { name: "Stop search" }),
    ).not.toBeInTheDocument();
  });

  it("clears the stopped note when the next search is requested", async () => {
    stopSourcingRunAction.mockClear();
    const { rerender } = renderFooter(runningView());

    fireEvent.click(screen.getByRole("button", { name: "Stop search" }));
    expect(
      await screen.findByText(
        "Search stopped. Credits already spent are kept.",
      ),
    ).toBeInTheDocument();

    rerender(
      <SourcingActionFooter
        roleTitle="Founding Go-To-Market Hire"
        reviewCount={0}
        activation={activeActivation}
        archived={false}
        view={approvedView}
      />,
    );
    expect(
      screen.getByText("Search stopped. Credits already spent are kept."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Run search" }));
    await waitFor(() => expect(runSourcingSearchAction).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        screen.queryByText("Search stopped. Credits already spent are kept."),
      ).not.toBeInTheDocument(),
    );
  });

  it("says nothing was stopped when the search finished first", async () => {
    stopSourcingRunAction.mockResolvedValueOnce({
      code: "already-finished",
      status: "error",
    });
    renderFooter(runningView());

    fireEvent.click(screen.getByRole("button", { name: "Stop search" }));

    expect(
      await screen.findByText(
        "The search had already finished, so nothing was stopped.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows a failed stop as an alert and keeps the button available", async () => {
    stopSourcingRunAction.mockResolvedValueOnce({
      code: "unavailable",
      status: "error",
    });
    renderFooter(runningView());

    fireEvent.click(screen.getByRole("button", { name: "Stop search" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The search could not be stopped. Try again.",
    );
    expect(screen.getByRole("button", { name: "Stop search" })).toBeEnabled();
  });
});
