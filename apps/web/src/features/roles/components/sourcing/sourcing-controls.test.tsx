import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { SourcingApprovalActionState } from "@/features/roles/sourcing-action-state";
import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

const setSourcingStrategyApprovalAction = vi.fn<
  (
    previous: SourcingApprovalActionState,
    formData: FormData,
  ) => Promise<SourcingApprovalActionState>
>(async () => ({ status: "idle" }));

vi.mock("@/features/roles/sourcing-actions", () => ({
  setSourcingStrategyApprovalAction: (
    previous: SourcingApprovalActionState,
    formData: FormData,
  ) => setSourcingStrategyApprovalAction(previous, formData),
}));

import { SourcingControls } from "./sourcing-controls";

const roleId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";

const baseView: SourcingWorkspaceView = Object.freeze({
  approval: Object.freeze({ kind: "not_approved" as const }),
  approveBlockedReason: null,
  brainApproved: true,
  currentVersionId: versionId,
  filterGroups: Object.freeze([]),
  hasActiveTurn: false,
  hasStrategy: true,
  lockVersion: "1",
  ranking: Object.freeze([]),
  roleId,
  runActive: false,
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

describe("SourcingControls", () => {
  it("offers Approve strategy and says it is not approved yet", () => {
    renderWithIntl(<SourcingControls archived={false} view={baseView} />);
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
    renderWithIntl(<SourcingControls archived={false} view={baseView} />);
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

  it("disables Approve on an archived Role", () => {
    renderWithIntl(<SourcingControls archived view={baseView} />);
    expect(
      screen.getByRole("button", { name: "Approve strategy" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "This Role is archived, so its strategy cannot be approved.",
      ),
    ).toBeInTheDocument();
  });

  it("offers Undo approval and shows who approved it, once approved", () => {
    renderWithIntl(
      <SourcingControls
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
    expect(
      screen.getByRole("button", { name: "Undo approval" }),
    ).toBeEnabled();
    expect(screen.getByText(/Sam Whitfield/u)).toBeInTheDocument();
    expect(
      screen.getByText("Running a search isn't available yet."),
    ).toBeInTheDocument();
  });

  it("posts approved=false when Undo is clicked", async () => {
    setSourcingStrategyApprovalAction.mockResolvedValueOnce({
      status: "idle",
    });
    renderWithIntl(
      <SourcingControls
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
    renderWithIntl(<SourcingControls archived={false} view={baseView} />);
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
    renderWithIntl(<SourcingControls archived={false} view={baseView} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve strategy" }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Strategy approved.");
    expect(
      screen.getByText("Approve the strategy before running a search."),
    ).toBeInTheDocument();
  });
});
