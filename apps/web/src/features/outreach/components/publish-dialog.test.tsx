import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { createRef, useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { CampaignPublicationRequest } from "@provena/domain";
import {
  candidate,
  candidateId,
  deferred,
  published,
  publishRoleId,
} from "@/test/publish-selection-fixture";
import { renderWithIntl } from "@/test/render-with-intl";
import { PublishDialog, type PublishDialogProps } from "./publish-dialog";

function props(
  overrides: Partial<PublishDialogProps> = {},
): PublishDialogProps {
  return {
    roleId: publishRoleId,
    open: true,
    onOpenChange: vi.fn(),
    gate: "open",
    archived: false,
    preLaunch: true,
    returnFocus: createRef<HTMLElement>(),
    loadPool: vi.fn().mockResolvedValue({
      outcome: "loaded",
      rows: [candidate(2), candidate(1)],
    }),
    confirmSelection: vi.fn(async (request: CampaignPublicationRequest) =>
      published(request),
    ),
    onPublished: vi.fn(),
    ...overrides,
  };
}
async function loaded() {
  return screen.findByRole("checkbox", { name: "Synthetic candidate 2" });
}
function confirmButton() {
  return screen.getByRole("button", { name: /^Publish \d+ candidate/ });
}

describe("controlled Publish preparation dialog", () => {
  it("opens with five skeletons, preserves order and focuses the first enabled candidate", async () => {
    const read = deferred<unknown>();
    renderWithIntl(
      <PublishDialog {...props({ loadPool: () => read.promise })} />,
    );
    expect(
      screen.getByRole("dialog", { name: "Publish candidates" }),
    ).toBeVisible();
    expect(
      screen
        .getByRole("status", { name: "Loading the Ready pool" })
        .querySelectorAll('[data-slot="skeleton"]'),
    ).toHaveLength(5);
    expect(confirmButton()).toBeDisabled();
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Publish candidates" }),
      ).toHaveFocus(),
    );
    await act(async () =>
      read.resolve({ outcome: "loaded", rows: [candidate(2), candidate(1)] }),
    );
    expect(
      screen.getAllByText(/Synthetic candidate/).map((row) => row.textContent),
    ).toEqual(["Synthetic candidate 2", "Synthetic candidate 1"]);
    const firstCandidate = await loaded();
    await waitFor(() => expect(firstCandidate).toHaveFocus());
    expect(screen.getByText(/queues paid contact enrichment/u)).toBeVisible();
  });
  it("tags an autonomously sourced candidate in words, as part of the row's description, and no other", async () => {
    renderWithIntl(
      <PublishDialog
        {...props({
          loadPool: vi.fn().mockResolvedValue({
            outcome: "loaded",
            rows: [
              candidate(2, { origin: "autonomous_sourcing" }),
              candidate(1),
            ],
          }),
        })}
      />,
    );
    const autonomous = await loaded();
    const plain = screen.getByRole("checkbox", {
      name: "Synthetic candidate 1",
    });
    const tag = screen.getAllByText("Autonomously sourced");
    expect(tag).toHaveLength(1);
    expect(tag[0]).toBeVisible();
    expect(autonomous).toHaveAccessibleDescription(
      expect.stringContaining("Autonomously sourced"),
    );
    expect(plain).not.toHaveAccessibleDescription(
      expect.stringContaining("Autonomously sourced"),
    );
    expect(autonomous).toBeEnabled();
  });
  it("has only Close actions when the pool is unreadable", async () => {
    renderWithIntl(
      <PublishDialog
        {...props({
          loadPool: async () => {
            throw new Error("synthetic");
          },
        })}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The Ready pool could not be loaded — nothing was published.",
    );
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(
      screen
        .getAllByRole("button")
        .every(
          (button) =>
            button.textContent === "Close" ||
            button.getAttribute("aria-label") === "Close",
        ),
    ).toBe(true);
  });
  it("reuses complaint copy, keeps unknown suppression disabled, and selects only enabled rows", async () => {
    const value = props({
      loadPool: async () => ({
        outcome: "loaded",
        rows: [
          candidate(1, {
            suppression: {
              reason: "complaint",
              addedAt: "2026-09-07T10:00:00Z",
              addedByName: "Synthetic Member",
            },
          }),
          candidate(2, { otherRoleTitle: "Other synthetic Role" }),
          candidate(3, {
            suppression: {
              reason: "unavailable",
              addedAt: "2026-09-07T10:00:00Z",
              addedByName: null,
            },
          }),
          candidate(4),
        ],
      }),
    });
    renderWithIntl(<PublishDialog {...value} />);
    fireEvent.click(await loaded());
    expect(
      screen.getByRole("checkbox", { name: "Select all" }),
    ).toHaveAttribute("aria-checked", "mixed");
    expect(
      screen.getByRole("checkbox", { name: "Synthetic candidate 1" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(/Spam complaint/)).toBeVisible();
    expect(screen.getByText(/Suppression reason unavailable/)).toBeVisible();
    expect(screen.getByText(/Also in Other synthetic Role/)).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(screen.getByRole("checkbox", { name: "Select all" })).toBeChecked();
    expect(
      screen.getByText(
        /It does not send email. Sending still requires a verified email, an active campaign, sending enabled, and the configured hours and daily limits/,
      ),
    ).toBeVisible();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(value.onPublished).toHaveBeenCalledOnce());
    expect(value.confirmSelection).toHaveBeenCalledWith({
      roleId: publishRoleId,
      candidacyIds: [candidateId(2), candidateId(4)],
      idempotencyKey: expect.any(String),
    });
  });
  it.each([
    "brain_locked",
    "no_sequence",
    "review_needed",
    "unavailable",
  ] as const)("closes new intent for %s", async (gate) => {
    const value = props({ gate });
    renderWithIntl(<PublishDialog {...value} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(value.loadPool).not.toHaveBeenCalled();
    expect(value.confirmSelection).not.toHaveBeenCalled();
  });
  it("freezes its pool and displays the launched queue consequence", async () => {
    const value = props();
    const rendered = renderWithIntl(<PublishDialog {...value} />);
    fireEvent.click(await loaded());
    rendered.rerender(<PublishDialog {...value} preLaunch={false} />);
    expect(value.loadPool).toHaveBeenCalledTimes(1);
    expect(await loaded()).toBeChecked();
    expect(
      screen.getByText(
        /It does not itself send email. Sending still requires a verified email, an active campaign, sending enabled, and the configured hours and daily limits/,
      ),
    ).toBeVisible();
  });
  it("locks controls, Escape and duplicate requests while confirming", async () => {
    const pending = deferred<unknown>();
    const value = props({ confirmSelection: vi.fn(() => pending.promise) });
    renderWithIntl(<PublishDialog {...value} />);
    fireEvent.click(await loaded());
    fireEvent.click(confirmButton());
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    for (const checkbox of screen.getAllByRole("checkbox"))
      expect(checkbox).toHaveAttribute("aria-disabled", "true");
    for (const close of screen.getAllByRole("button", { name: "Close" }))
      expect(close).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Publishing…" }));
    expect(value.onOpenChange).not.toHaveBeenCalled();
    expect(value.confirmSelection).toHaveBeenCalledTimes(1);
    await act(async () =>
      pending.resolve({ outcome: "client_review_required" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Client review needed before publishing",
    );
    expect(await loaded()).toBeChecked();
  });
  it("replays exact unknown-outcome identity after close and changed archived/review gates", async () => {
    const confirm = vi
      .fn()
      .mockRejectedValueOnce(new Error("lost response"))
      .mockImplementation(async (request: CampaignPublicationRequest) => ({
        ...published(request),
        outcome: "replayed",
      }));
    const value = props({ confirmSelection: confirm });
    const rendered = renderWithIntl(<PublishDialog {...value} />);
    fireEvent.click(await loaded());
    fireEvent.click(confirmButton());
    expect(
      await screen.findByRole("button", { name: "Retry to check" }),
    ).toBeEnabled();
    expect(screen.getByRole("alert")).not.toHaveTextContent(
      "nothing was published",
    );
    const first = confirm.mock.calls[0]?.[0];
    rendered.rerender(
      <PublishDialog {...value} open={false} gate="review_needed" archived />,
    );
    rendered.rerender(
      <PublishDialog {...value} gate="review_needed" archived />,
    );
    expect(await loaded()).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByRole("button", { name: "Clear selection" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Retry to check" }));
    await waitFor(() => expect(value.onPublished).toHaveBeenCalledOnce());
    expect(confirm.mock.calls[1]?.[0]).toEqual(first);
    expect(value.loadPool).toHaveBeenCalledTimes(1);
  });
  it.each(["precommit_unavailable", "actor_forbidden", "invalid_request"])(
    "keeps unknown identity when its retry returns non-resolving %s",
    async (outcome) => {
      const confirm = vi
        .fn()
        .mockResolvedValueOnce({ outcome: "outcome_unknown" })
        .mockResolvedValueOnce({ outcome })
        .mockImplementation(async (request: CampaignPublicationRequest) => ({
          ...published(request),
          outcome: "replayed",
        }));
      const value = props({ confirmSelection: confirm });
      renderWithIntl(<PublishDialog {...value} />);
      fireEvent.click(await loaded());
      fireEvent.click(confirmButton());
      fireEvent.click(
        await screen.findByRole("button", { name: "Retry to check" }),
      );
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Retry to check" }),
        ).toBeEnabled(),
      );
      expect(screen.getByRole("alert")).not.toHaveTextContent(
        "nothing was published",
      );
      expect(await loaded()).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(screen.getByRole("button", { name: "Retry to check" }));
      await waitFor(() => expect(value.onPublished).toHaveBeenCalledOnce());
      expect(confirm.mock.calls[1]?.[0]).toEqual(confirm.mock.calls[0]?.[0]);
      expect(confirm.mock.calls[2]?.[0]).toEqual(confirm.mock.calls[0]?.[0]);
    },
  );
  it("rotates identity only when a known refused selection changes", async () => {
    const confirm = vi.fn().mockResolvedValue({ outcome: "check_unavailable" });
    renderWithIntl(<PublishDialog {...props({ confirmSelection: confirm })} />);
    fireEvent.click(await loaded());
    fireEvent.click(confirmButton());
    await screen.findByRole("alert");
    fireEvent.click(confirmButton());
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    expect(confirm.mock.calls[1]?.[0]).toEqual(confirm.mock.calls[0]?.[0]);
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Synthetic candidate 1" }),
    );
    fireEvent.click(confirmButton());
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(3));
    expect(confirm.mock.calls[2]?.[0].idempotencyKey).not.toBe(
      confirm.mock.calls[0]?.[0].idempotencyKey,
    );
  });
  it("names all exclusions and treats malformed all-excluded receipts as unknown", async () => {
    const value = props({
      confirmSelection: vi
        .fn()
        .mockResolvedValueOnce({
          outcome: "nothing_published",
          exclusions: {
            schemaVersion: 1,
            excluded: [{ candidacyId: candidateId(2), reason: "suppressed" }],
          },
        })
        .mockResolvedValueOnce({
          outcome: "nothing_published",
          exclusions: { schemaVersion: 1, excluded: [] },
        }),
    });
    renderWithIntl(<PublishDialog {...value} />);
    fireEvent.click(await loaded());
    fireEvent.click(confirmButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Synthetic candidate 2 — Suppressed at this Company",
    );
    expect(await loaded()).toBeChecked();
    fireEvent.click(confirmButton());
    expect(
      await screen.findByRole("button", { name: "Retry to check" }),
    ).toBeVisible();
  });
  it("requires reopening after idempotency conflict", async () => {
    const value = props({
      confirmSelection: async () => ({ outcome: "idempotency_conflict" }),
    });
    const rendered = renderWithIntl(<PublishDialog {...value} />);
    fireEvent.click(await loaded());
    fireEvent.click(confirmButton());
    await screen.findByRole("alert");
    expect(confirmButton()).toBeDisabled();
    rendered.rerender(<PublishDialog {...value} open={false} />);
    rendered.rerender(<PublishDialog {...value} />);
    expect(await loaded()).not.toBeChecked();
    expect(value.loadPool).toHaveBeenCalledTimes(2);
  });
  it("ignores a late closed read", async () => {
    const late = deferred<unknown>();
    const read = vi
      .fn()
      .mockImplementationOnce(() => late.promise)
      .mockResolvedValue({ outcome: "loaded", rows: [candidate(2)] });
    const value = props({ loadPool: read });
    const rendered = renderWithIntl(<PublishDialog {...value} />);
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    rendered.rerender(<PublishDialog {...value} open={false} />);
    await act(async () =>
      late.resolve({ outcome: "loaded", rows: [candidate(9)] }),
    );
    rendered.rerender(<PublishDialog {...value} />);
    expect(await loaded()).not.toBeChecked();
    expect(screen.queryByText("Synthetic candidate 9")).not.toBeInTheDocument();
  });
  it("selects all 500 but displays 501 without truncation or implicit selection on reopening", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({
        outcome: "loaded",
        rows: Array.from({ length: 500 }, (_, index) => candidate(index + 1)),
      })
      .mockResolvedValueOnce({
        outcome: "loaded",
        rows: Array.from({ length: 501 }, (_, index) => candidate(index + 1)),
      });
    const value = props({ loadPool: read });
    const rendered = renderWithIntl(<PublishDialog {...value} />);
    await loaded();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(
      screen.getByRole("button", { name: "Publish 500 candidates" }),
    ).toBeEnabled();
    rendered.rerender(<PublishDialog {...value} open={false} />);
    rendered.rerender(<PublishDialog {...value} />);
    await screen.findByRole("checkbox", { name: "Synthetic candidate 501" });
    // Read the reopened pool once, then assert against its live controls.
    const [selectAll, ...candidates] = screen.getAllByRole("checkbox");
    const secondCandidate = candidates[1];
    if (selectAll === undefined || secondCandidate === undefined)
      throw new Error("Expected the complete reopened candidate pool.");
    expect(candidates).toHaveLength(501);
    expect(selectAll).toHaveAccessibleName("Select all");
    expect(selectAll).toHaveAttribute("aria-disabled", "true");
    for (const checkbox of [selectAll, ...candidates])
      expect(checkbox).not.toBeChecked();
    expect(secondCandidate).toHaveAccessibleName("Synthetic candidate 2");
    const confirm = confirmButton();
    fireEvent.click(secondCandidate);
    expect(confirm).toHaveAccessibleName("Publish 1 candidate");
    expect(confirm).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(confirm).toBeDisabled();
  }, 30000);
  it("caps 501 explicit checkbox events at 500 and re-enables after deselection", async () => {
    renderWithIntl(
      <PublishDialog
        {...props({
          loadPool: async () => ({
            outcome: "loaded",
            rows: Array.from({ length: 501 }, (_, index) =>
              candidate(index + 1),
            ),
          }),
        })}
      />,
    );
    await loaded();
    const checkboxes = screen.getAllByRole("checkbox").slice(1);
    expect(checkboxes).toHaveLength(501);
    const first = checkboxes[0];
    const last = checkboxes[500];
    if (first === undefined || last === undefined)
      throw new Error("Expected the complete 501-candidate pool.");
    expect(first).toHaveAccessibleName("Synthetic candidate 1");
    expect(last).toHaveAccessibleName("Synthetic candidate 501");
    // Keep the real 501-event boundary while avoiding repeated accessibility
    // scans of the entire pool just to read the same footer button.
    const confirm = confirmButton();
    act(() => {
      for (const checkbox of checkboxes.slice(0, 500))
        fireEvent.click(checkbox);
    });
    expect(confirm).toHaveAccessibleName("Publish 500 candidates");
    expect(confirm).toBeEnabled();
    expect(last).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(last);
    expect(confirm).toHaveAccessibleName("Publish 500 candidates");
    expect(confirm).toBeEnabled();
    fireEvent.click(first);
    expect(last).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(last);
    expect(confirm).toHaveAccessibleName("Publish 500 candidates");
    expect(confirm).toBeEnabled();
  }, 15000);
  it("keeps an already-open selection visible when current gates change", async () => {
    const value = props();
    const rendered = renderWithIntl(<PublishDialog {...value} />);
    fireEvent.click(await loaded());
    rendered.rerender(<PublishDialog {...value} gate="review_needed" />);
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(await loaded()).toBeChecked();
    expect(confirmButton()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Client review needed before publishing",
    );
  });
  it("returns focus after controlled success", async () => {
    const value = props();
    function Harness() {
      const [open, setOpen] = useState(false);
      const button = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={button} onClick={() => setOpen(true)}>
            Open synthetic dialog
          </button>
          <PublishDialog
            {...value}
            open={open}
            onOpenChange={setOpen}
            returnFocus={button}
          />
        </>
      );
    }
    renderWithIntl(<Harness />);
    fireEvent.click(
      screen.getByRole("button", { name: "Open synthetic dialog" }),
    );
    fireEvent.click(await loaded());
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open synthetic dialog" }),
      ).toHaveFocus(),
    );
  });
});
