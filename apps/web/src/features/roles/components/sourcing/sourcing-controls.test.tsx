import { soleThreadView } from "@/test/sourcing-thread-view";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type {
  SourcingActivationActionState,
  SourcingApprovalActionState,
  SourcingRunActionState,
} from "@/features/roles/sourcing-action-state";
import type { SourcingActivationData } from "@/features/roles/sourcing-activation-data";
import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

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

const refresh = vi.fn();

vi.mock("@/features/roles/sourcing-actions", () => ({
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
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

import { SourcingControls } from "./sourcing-controls";

const roleId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";

const baseView: SourcingWorkspaceView = Object.freeze({
  ...soleThreadView,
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

describe("SourcingControls", () => {
  it("activates an eligible draft with its viewed fence and does not request a search", async () => {
    renderWithIntl(
      <SourcingControls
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
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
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
        <SourcingControls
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

  it("shows the stored zone read-only once the Role is Active", () => {
    renderWithIntl(
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={baseView}
      />,
    );
    expect(
      screen.queryByRole("combobox", { name: "Role time zone" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Reviewed time zone: America/Toronto"),
    ).toBeInTheDocument();
  });

  it("shows the missing prerequisite and closes activation and Run", () => {
    renderWithIntl(
      <SourcingControls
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
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
  });

  it("closes both positive controls when the activation read is unavailable", () => {
    renderWithIntl(
      <SourcingControls
        activation={{ status: "unavailable" }}
        archived={false}
        view={baseView}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Activate Role" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
  });
  it("offers Approve strategy and says it is not approved yet", () => {
    renderWithIntl(
      <SourcingControls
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
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
  });

  it("posts approved=true and the current operands when Approve is clicked", async () => {
    setSourcingStrategyApprovalAction.mockResolvedValueOnce({
      status: "idle",
    });
    renderWithIntl(
      <SourcingControls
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
      <SourcingControls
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
      <SourcingControls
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
      <SourcingControls
        activation={activeActivation}
        archived
        view={baseView}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Approve strategy" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
    expect(
      screen.getAllByText(
        "This Role is archived, so its strategy cannot be approved.",
      ),
    ).toHaveLength(2);
  });

  it("offers Undo approval, shows who approved it and enables Run, once approved", () => {
    renderWithIntl(
      <SourcingControls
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
    expect(screen.getByRole("button", { name: "Undo approval" })).toBeEnabled();
    expect(screen.getByText(/Sam Whitfield/u)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toBeEnabled();
  });

  it("posts approved=false when Undo is clicked", async () => {
    setSourcingStrategyApprovalAction.mockResolvedValueOnce({
      status: "idle",
    });
    renderWithIntl(
      <SourcingControls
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
      <SourcingControls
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
    expect(
      screen.getByRole("button", { name: "Undo approval" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "A search is currently running against this strategy; undo isn't available until it finishes.",
      ),
    ).toBeInTheDocument();
  });

  it("says a stale version was approved but this one is not", () => {
    renderWithIntl(
      <SourcingControls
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
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={baseView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve strategy" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Someone else changed this strategy. The card below is up to date.",
    );
  });

  it("reports success without claiming the run is available", async () => {
    setSourcingStrategyApprovalAction.mockResolvedValueOnce({
      approved: true,
      status: "success",
    });
    renderWithIntl(
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={baseView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve strategy" }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Strategy approved.");
    expect(
      screen.getByText("Approve the strategy before running a search."),
    ).toBeInTheDocument();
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

describe("SourcingControls Run", () => {
  it("posts the roleId and the selected batch size when Run is clicked", async () => {
    runSourcingSearchAction.mockResolvedValueOnce({ status: "idle" });
    renderWithIntl(
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={approvedView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(runSourcingSearchAction).toHaveBeenCalledOnce());
    const [, formData] = runSourcingSearchAction.mock.calls[0]!;
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("batchSize")).toBe("300");
    expect(formData.get("idempotencyKey")).toEqual(expect.any(String));
  });

  it("disables Run and names the not-approved reason", () => {
    renderWithIntl(
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={baseView}
      />,
    );
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
    expect(
      screen.getByText("Approve the strategy before running a search."),
    ).toBeInTheDocument();
  });

  it("disables Run on an archived Role even when approved", () => {
    renderWithIntl(
      <SourcingControls
        activation={activeActivation}
        archived
        view={approvedView}
      />,
    );
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
  });

  it("shows a queued confirmation without claiming the run is done", async () => {
    runSourcingSearchAction.mockResolvedValueOnce({ status: "queued" });
    renderWithIntl(
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={approvedView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Search queued.");
  });

  it("shows the run-active alert without claiming the strategy changed", async () => {
    runSourcingSearchAction.mockResolvedValueOnce({
      code: "run-active",
      status: "error",
    });
    renderWithIntl(
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={approvedView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "A search is already running for this Role.",
    );
  });

  it("shows a running status and disables Run while a search is active", () => {
    renderWithIntl(
      <SourcingControls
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
    expect(screen.getByText("Running…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run again" })).toBeDisabled();
  });

  it("reports a completed run's counts and offers Run again", () => {
    renderWithIntl(
      <SourcingControls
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
    expect(screen.getByRole("button", { name: "Run again" })).toBeEnabled();
  });

  it("names a failed run's provider-timeout reason", () => {
    renderWithIntl(
      <SourcingControls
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
      <SourcingControls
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
      <SourcingControls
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
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={{ ...approvedView, isChecklist: true }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(runSourcingSearchAction).toHaveBeenCalledOnce());
    const [, formData] = runSourcingSearchAction.mock.calls[0]!;
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("requestedMatchCount")).toBe("50");
    expect(formData.get("batchSize")).toBeNull();
  });

  it("shows scan progress for a running checklist scan", () => {
    renderWithIntl(
      <SourcingControls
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
      <SourcingControls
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
      <SourcingControls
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
      <SourcingControls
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

  it("shows the Run card's own estimate line, re-projected for the selected count", () => {
    renderWithIntl(
      <SourcingControls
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
  });

  it("opens the credit-cap confirmation instead of submitting when the projection exceeds the cap", async () => {
    renderWithIntl(
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestEstimate: overCapEstimate,
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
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
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestEstimate: overCapEstimate,
        }}
      />,
    );
    const runButton = screen.getByRole("button", { name: "Run" });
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
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestEstimate: { ...overCapEstimate, companyCreditsMilli: 3250 },
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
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
      <SourcingControls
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
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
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
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={{
          ...approvedView,
          isChecklist: true,
          latestEstimate: underCapEstimate,
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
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

describe("SourcingControls Find N more (S5a, PRO-303)", () => {
  it("offers the selector and button once findMore is available", () => {
    renderWithIntl(
      <SourcingControls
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
      <SourcingControls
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
      <SourcingControls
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

  it("names why Find more is unavailable instead of offering the control", () => {
    renderWithIntl(
      <SourcingControls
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
    expect(
      screen.getByText(
        "The strategy has changed since this search ran. Run a new search to use the current pool.",
      ),
    ).toBeInTheDocument();
  });

  it("shows the rescore status line for a rescore lineage member", () => {
    renderWithIntl(
      <SourcingControls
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
      <SourcingControls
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

describe("SourcingControls judgement scoring (S6, PRO-305)", () => {
  it("reads plain scoring for an evaluating checklist run with nothing awaiting the judge", () => {
    renderWithIntl(
      <SourcingControls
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
      <SourcingControls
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
      <SourcingControls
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

describe("SourcingControls chats (PRO-327)", () => {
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
      <SourcingControls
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
    const run = screen.getByRole("button", { name: "Run" });
    expect(run).toBeDisabled();
    expect(run).toHaveAttribute("aria-describedby", link.parentElement!.id);
  });

  it("reads an untitled chat as New chat", () => {
    renderWithIntl(
      <SourcingControls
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
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={{
          ...blockedByOtherChat,
          isChecklist: true,
          latestRun: checklistCompletedLatestRun(),
        }}
      />,
    );

    expect(screen.getByRole("button", { name: "Find more" })).toBeDisabled();
    expect(
      screen.getAllByRole("link", { name: "“Fintech SDRs”" }),
    ).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Undo approval" })).toBeEnabled();
  });

  it("posts the chat on Approve, Run and Find more", async () => {
    setSourcingStrategyApprovalAction.mockClear();
    runSourcingSearchAction.mockClear();
    findMoreSourcingMatchesAction.mockClear();
    const { unmount } = renderWithIntl(
      <SourcingControls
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
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={approvedView}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(runSourcingSearchAction).toHaveBeenCalledOnce());
    expect(runSourcingSearchAction.mock.calls[0]![1].get("threadId")).toBe(
      soleThreadView.threadId,
    );
    second.unmount();

    renderWithIntl(
      <SourcingControls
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
      <SourcingControls
        activation={activeActivation}
        archived={false}
        view={{ ...approvedView, threadArchived: true }}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Undo approval" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
    expect(
      screen.getAllByText(
        "This chat is archived, so its strategy cannot be approved. Restore it first.",
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/This Role is archived/u)).toBeNull();
  });

  it("points an unapproved chat at the approved one when activating", () => {
    renderWithIntl(
      <SourcingControls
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
      <SourcingControls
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
      <SourcingControls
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
