import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { screenLearningsView } from "@/features/autonomous-sourcing/autonomous-sourcing-learnings-test-fixtures";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingLearningDeleteDialog } from "./autonomous-sourcing-learning-delete-dialog";

const copy = englishMessages.Product.AutonomousSourcing.role.learnings.delete;
const common = englishMessages.Product.Common;
const line = screenLearningsView.lines[1]!;

function show() {
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  renderWithIntl(
    <AutonomousSourcingLearningDeleteDialog
      line={line}
      onClose={onClose}
      onConfirm={onConfirm}
    />,
  );
  return { onClose, onConfirm };
}

describe("AutonomousSourcingLearningDeleteDialog", () => {
  it("names the line, shows its text and explains what deleting does", () => {
    show();
    const dialog = screen.getByRole("dialog", { name: "Delete learning 2?" });
    expect(within(dialog).getByText(line.text)).toBeVisible();
    expect(within(dialog).getByText(copy.description)).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: common.close }),
    ).toBeVisible();
  });

  it("confirms and closes", () => {
    const { onClose, onConfirm } = show();
    fireEvent.click(screen.getByRole("button", { name: copy.confirm }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes on Cancel without confirming", () => {
    const { onClose, onConfirm } = show();
    fireEvent.click(screen.getByRole("button", { name: common.cancel }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
