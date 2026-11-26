import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-learning-actions",
  () => ({ saveAutonomousSourcingLearningsAction: vi.fn() }),
);

import englishMessages from "../../../../messages/en.json";
import { emptyScreenLearningsView } from "@/features/autonomous-sourcing/autonomous-sourcing-learnings-test-fixtures";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingLearningEdits } from "./autonomous-sourcing-learning-edits";
import { AutonomousSourcingLearningLineForm } from "./autonomous-sourcing-learning-line-form";

const copy = englishMessages.Product.AutonomousSourcing.role.learnings;
const common = englishMessages.Product.Common;

function show(
  props: Partial<Parameters<typeof AutonomousSourcingLearningLineForm>[0]> = {},
) {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  renderWithIntl(
    <AutonomousSourcingLearningEdits view={emptyScreenLearningsView}>
      <AutonomousSourcingLearningLineForm
        limit={15}
        lineNumber={1}
        maxLength={300}
        mode="add"
        onSubmit={onSubmit}
        {...props}
      />
    </AutonomousSourcingLearningEdits>,
  );
  return { onCancel, onSubmit };
}

describe("AutonomousSourcingLearningLineForm", () => {
  it("labels the add form, hints at what to write and limits the length", () => {
    show();
    const box = screen.getByRole("textbox", { name: copy.add.label });
    expect(box).toHaveAttribute("maxlength", "300");
    expect(
      screen.getByText(
        "One lesson in a sentence, at most 300 characters. Describe the experience or skill, not the person.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: copy.add.submit })).toBeEnabled();
    expect(screen.queryByRole("button", { name: common.cancel })).toBeNull();
  });

  it("hands the draft and a way to clear it to the caller", () => {
    const { onSubmit } = show();
    fireEvent.change(screen.getByRole("textbox", { name: copy.add.label }), {
      target: { value: "A lesson" },
    });
    fireEvent.click(screen.getByRole("button", { name: copy.add.submit }));

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
      "A lesson",
      expect.anything(),
    );
    const onStored = onSubmit.mock.calls[0]![1] as () => void;
    expect(screen.getByRole("textbox", { name: copy.add.label })).toHaveValue(
      "A lesson",
    );
    onStored();
  });

  it("starts an edit from the line's text and keeps it after the list stores it", () => {
    const { onCancel, onSubmit } = show({
      initialText: "Existing line",
      lineNumber: 3,
      mode: "edit",
    });
    const box = screen.getByRole("textbox", { name: "Learning 3" });
    expect(box).toHaveValue("Existing line");
    fireEvent.click(screen.getByRole("button", { name: "Save learning 3" }));
    expect(onSubmit).toHaveBeenCalledWith("Existing line", expect.anything());
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.queryByText(copy.add.full)).toBeNull();
  });

  it("offers Cancel when a way to cancel is given", () => {
    const onCancel = vi.fn();
    show({ mode: "edit", onCancel });
    fireEvent.click(screen.getByRole("button", { name: common.cancel }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("disables Add at the limit, points the box at the reason and sends nothing", () => {
    const { onSubmit } = show({ atLimit: true, count: 15 });
    const button = screen.getByRole("button", { name: copy.add.submit });
    expect(button).toBeDisabled();
    expect(
      screen
        .getByRole("textbox", { name: copy.add.label })
        .getAttribute("aria-describedby"),
    ).toContain(
      screen.getByText(
        "A Role can have at most 15 learnings. Delete one before adding another.",
      ).id,
    );
    expect(screen.getByText("15 of 15 learnings")).toBeVisible();
    fireEvent.click(button);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
