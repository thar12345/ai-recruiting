import { act, fireEvent, screen, within } from "@testing-library/react";

/**
 * Opens a row's Approve dialog from its trigger, picks one tag and presses the
 * dialog's own Approve, as a Member does.
 */
export async function approveThroughDialog(
  trigger: HTMLElement,
  tag = "Strong trajectory",
): Promise<void> {
  await act(async () => {
    fireEvent.click(trigger);
  });
  const dialog = await screen.findByRole("dialog");
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: tag }));
  });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
  });
}
