import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { RequestChangesInput } from "./request-changes-input";

function renderInput(props: { disabled?: boolean } = {}) {
  const onCancel = vi.fn();
  const onSubmit = vi.fn();
  renderWithIntl(
    <RequestChangesInput
      disabled={props.disabled ?? false}
      number={2}
      onCancel={onCancel}
      onSubmit={onSubmit}
    />,
  );
  return { onCancel, onSubmit };
}

const input = () =>
  screen.getByRole("textbox", { name: "What should change in proposal 2?" });

describe("RequestChangesInput", () => {
  it("opens with focus in the field and says how to cancel", () => {
    renderInput();
    expect(input()).toHaveFocus();
    expect(input()).toHaveAccessibleDescription("Press Escape to cancel.");
  });

  it("sends the trimmed words from Update or Enter", () => {
    const { onSubmit } = renderInput();
    expect(screen.getByRole("button", { name: "Update" })).toBeDisabled();

    fireEvent.change(input(), {
      target: { value: " Only people who have sold to insurance companies " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    fireEvent.keyDown(input(), { key: "Enter" });

    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenCalledWith(
      "Only people who have sold to insurance companies",
    );
  });

  it("sends nothing blank and nothing while sending is closed", () => {
    const blank = renderInput();
    fireEvent.change(input(), { target: { value: "   " } });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(blank.onSubmit).not.toHaveBeenCalled();
  });

  it("cancels on Escape without sending", () => {
    const { onCancel, onSubmit } = renderInput();
    fireEvent.change(input(), { target: { value: "Something" } });
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("disables Update, and Enter, while sending is closed", () => {
    const { onSubmit } = renderInput({ disabled: true });
    fireEvent.change(input(), { target: { value: "Something" } });
    expect(screen.getByRole("button", { name: "Update" })).toBeDisabled();
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
