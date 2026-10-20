import { soleThreadView } from "@/test/sourcing-thread-view";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { SourcingActionState } from "@/features/roles/sourcing-action-state";
import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

const removeSourcingStrategyFilterAction = vi.fn<
  (
    previous: SourcingActionState,
    formData: FormData,
  ) => Promise<SourcingActionState>
>(async () => ({ status: "idle" }));

vi.mock("@/features/roles/sourcing-actions", () => ({
  removeSourcingStrategyFilterAction: (
    previous: SourcingActionState,
    formData: FormData,
  ) => removeSourcingStrategyFilterAction(previous, formData),
}));

import { SourcingStrategy } from "./sourcing-strategy";

const roleId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";

const view: SourcingWorkspaceView = Object.freeze({
  ...soleThreadView,
  analysis: "none" as const,
  analyzeBlockedReason: null,
  approval: Object.freeze({ kind: "not_approved" as const }),
  approveBlockedReason: null,
  brainApproved: true,
  checklistDefinitions: Object.freeze([]),
  checklistRequirements: Object.freeze([]),
  currentVersionId: versionId,
  isChecklist: false,
  filterGroups: Object.freeze([
    Object.freeze({
      chips: Object.freeze([
        Object.freeze({
          derived: false,
          displayGroup: "currentTitle" as const,
          field: "current_title" as const,
          format: "value" as const,
          key: "current_title|include|Founding Account Executive",
          max: null,
          min: null,
          mode: "include" as const,
          origin: null,
          radiusKm: null,
          value: "Founding Account Executive",
        }),
      ]),
      group: "currentTitle" as const,
    }),
  ]),
  hasActiveTurn: false,
  hasStrategy: true,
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

describe("SourcingStrategy", () => {
  it("renders a chip from server-computed data and names its version", () => {
    renderWithIntl(<SourcingStrategy archived={false} view={view} />);
    expect(screen.getByText("Founding Account Executive")).toBeInTheDocument();
    expect(screen.getByText(/Version 2/u)).toHaveTextContent(
      "Version 2 · edited by Sam Whitfield",
    );
  });

  it("renders its footer slot last, after the version line and outside any form", () => {
    renderWithIntl(
      <SourcingStrategy
        archived={false}
        footer={<p data-testid="footer-slot">Footer</p>}
        view={view}
      />,
    );
    const slot = screen.getByTestId("footer-slot");
    const card = slot.closest('[data-slot="card"]')!;
    expect(card.lastElementChild).toBe(slot);
    expect(slot.closest("form")).toBeNull();
    expect(
      screen.getByText(/Version 2/u).compareDocumentPosition(slot) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("posts the chip's own key when its remove button is pressed", async () => {
    removeSourcingStrategyFilterAction.mockResolvedValueOnce({
      status: "idle",
    });
    renderWithIntl(<SourcingStrategy archived={false} view={view} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove Founding Account Executive",
      }),
    );
    await waitFor(() =>
      expect(removeSourcingStrategyFilterAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = removeSourcingStrategyFilterAction.mock.calls[0]!;
    expect(formData.get("chipKey")).toBe(
      "current_title|include|Founding Account Executive",
    );
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("threadId")).toBe(soleThreadView.threadId);
    expect(formData.get("currentVersionId")).toBe(versionId);
    expect(formData.get("lockVersion")).toBe("1");
    expect(typeof formData.get("idempotencyKey")).toBe("string");
  });

  it("shows the conflict alert and never claims the removal saved", async () => {
    removeSourcingStrategyFilterAction.mockResolvedValueOnce({
      code: "conflict",
      status: "error",
    });
    renderWithIntl(<SourcingStrategy archived={false} view={view} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove Founding Account Executive",
      }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Someone else changed this strategy. The filters below are up to date.",
    );
  });

  it("withholds the remove control on an archived Role", () => {
    renderWithIntl(<SourcingStrategy archived view={view} />);
    expect(
      screen.queryByRole("button", {
        name: "Remove Founding Account Executive",
      }),
    ).toBeNull();
    expect(
      screen.getByText(
        "This Role is archived, so its strategy cannot be edited.",
      ),
    ).toBeInTheDocument();
  });

  it("withholds the remove control while the Role Brain is not approved", () => {
    renderWithIntl(
      <SourcingStrategy
        archived={false}
        view={{ ...view, brainApproved: false }}
      />,
    );
    expect(
      screen.queryByRole("button", {
        name: "Remove Founding Account Executive",
      }),
    ).toBeNull();
    expect(
      screen.getByText(
        "The Role Brain must be approved before the strategy can be edited.",
      ),
    ).toBeInTheDocument();
  });

  it("names a prompt_generated version as coming from a message", () => {
    renderWithIntl(
      <SourcingStrategy
        archived={false}
        view={{
          ...view,
          versionMeta: {
            ...view.versionMeta!,
            source: "prompt_generated",
          },
        }}
      />,
    );
    expect(screen.getByText(/Version 2/u)).toHaveTextContent(
      "Version 2 · from your message",
    );
  });

  it("names the empty state for a Role with no strategy yet", () => {
    renderWithIntl(
      <SourcingStrategy
        archived={false}
        view={{
          ...view,
          filterGroups: [],
          hasStrategy: false,
          ranking: [],
          versionMeta: null,
        }}
      />,
    );
    expect(
      screen.getByText("This chat has no sourcing strategy yet."),
    ).toBeInTheDocument();
  });
});
