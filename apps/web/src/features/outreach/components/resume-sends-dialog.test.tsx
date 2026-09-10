import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { ResumeSendsDialog } from "./resume-sends-dialog";

describe("Resume sends dialog handoff", () => {
  it("confirms one mailbox-health halt for all waiting candidates and returns focus", async () => {
    const onConfirm = vi.fn();
    renderWithIntl(
      <ResumeSendsDialog
        mailbox="mike@warpcareers.com"
        waitingCandidateCount={9}
        onConfirm={onConfirm}
      />,
    );
    const opener = screen.getByRole("button", { name: "Resume sends" });
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", {
      name: "Resume sending from mike@warpcareers.com?",
    });
    expect(dialog).toHaveTextContent(
      "9 waiting candidates continue on this mailbox. The limits do not change.",
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus(),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Resume sends" }),
    );
    expect(onConfirm).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("locks every exit while pending and announces a mailbox-health refusal", () => {
    renderWithIntl(
      <ResumeSendsDialog
        defaultOpen
        mailbox="mike@warpcareers.com"
        waitingCandidateCount={1}
        onConfirm={vi.fn()}
        pending
        refusal="mailbox_not_halted"
      />,
    );
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This mailbox is no longer paused for health.",
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Resuming sends…" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Close the Resume sends dialog" }),
    ).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Reassign" })).toBeNull();
  });
});
