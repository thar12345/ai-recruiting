import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import messages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

const mocks = vi.hoisted(() => ({ archive: vi.fn() }));
vi.mock("@/features/roles/role-archive-actions", () => ({
  archiveRoleAction: mocks.archive,
}));

import { ArchiveRoleCard } from "./archive-role-card";

const roleId = "00000000-0000-4000-8000-000000000601";

function renderCard() {
  return renderWithIntl(<ArchiveRoleCard roleId={roleId} />);
}

async function openDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Archive role" }));
  return screen.findByRole("dialog");
}

describe("ArchiveRoleCard", () => {
  beforeEach(() => {
    mocks.archive.mockReset();
  });

  it("only opens a confirmation from the card button and sends nothing", async () => {
    renderCard();
    expect(screen.queryByRole("dialog")).toBeNull();

    const dialog = await openDialog();

    expect(dialog).toHaveAccessibleName("Archive this role?");
    expect(dialog).toHaveTextContent(
      "Archiving is permanent. Outreach for this role stops and its mailboxes are released from it. The role and its history stay readable.",
    );
    expect(mocks.archive).not.toHaveBeenCalled();
  });

  it("cancels without sending and returns focus to the Archive button", async () => {
    renderCard();
    const trigger = screen.getByRole("button", { name: "Archive role" });
    const dialog = await openDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.archive).not.toHaveBeenCalled();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("closes on Escape without sending and returns focus to the Archive button", async () => {
    renderCard();
    const trigger = screen.getByRole("button", { name: "Archive role" });
    const dialog = await openDialog();

    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.archive).not.toHaveBeenCalled();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("posts only the Role id when confirmed", async () => {
    mocks.archive.mockResolvedValue({ status: "success" });
    renderCard();
    const dialog = await openDialog();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Archive role" }),
    );

    await waitFor(() => expect(mocks.archive).toHaveBeenCalledOnce());
    const form = mocks.archive.mock.calls[0]![1] as FormData;
    expect(Object.fromEntries(form.entries())).toEqual({ roleId });
  });

  it("disables both choices and the close button while archiving", async () => {
    let finish: (value: { status: "success" }) => void = () => undefined;
    mocks.archive.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderCard();
    const dialog = await openDialog();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Archive role" }),
    );

    const archiving = await within(dialog).findByRole("button", {
      name: "Archiving…",
    });
    expect(archiving).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Close archive dialog" }),
    ).toBeDisabled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeVisible();
    finish({ status: "success" });
  });

  it("closes the dialog and announces the stored archive when the refreshed page has not replaced the card", async () => {
    mocks.archive.mockResolvedValue({ status: "success" });
    renderCard();
    const dialog = await openDialog();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Archive role" }),
    );

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("status")).toHaveTextContent(
      "This role is archived.",
    );
    expect(screen.getByRole("button", { name: "Archive role" })).toBeDisabled();
  });

  it.each([
    [
      "linkedin_control_incomplete",
      messages.Product.Role.overview.archive.errors.linkedinControlIncomplete,
    ],
    [
      "outreach_in_flight",
      "Candidates are still being prepared or contacted for this role. Archive it once their outreach has finished.",
    ],
    [
      "intro_send_in_flight",
      "An introduction email for this role is being sent. Try again once it has finished.",
    ],
    [
      "not_found",
      "This role could not be found. Refresh the page and try again.",
    ],
    [
      "invalid",
      "The archive request was not valid. Refresh the page and try again.",
    ],
    [
      "unavailable",
      "Archiving could not be confirmed. Refresh the page to see whether the role is archived, then try again if it is not.",
    ],
  ])("explains a %s refusal inside the open dialog", async (code, message) => {
    mocks.archive.mockResolvedValue({ code, status: "error" });
    renderCard();
    const dialog = await openDialog();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Archive role" }),
    );

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(
      within(dialog).getByRole("button", { name: "Archive role" }),
    ).toHaveAccessibleDescription(message);
    expect(screen.getByRole("dialog")).toBeVisible();
  });

  it("does not show an earlier refusal when the dialog is opened again", async () => {
    mocks.archive.mockResolvedValue({
      code: "outreach_in_flight",
      status: "error",
    });
    renderCard();
    const dialog = await openDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Archive role" }),
    );
    await within(dialog).findByRole("alert");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await openDialog();

    expect(screen.queryByRole("alert")).toBeNull();
  });
});
