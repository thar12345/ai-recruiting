import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { RequestChangesField } from "./request-changes-field";

function setup(disabled = false, maxLength = 4_000) {
  const onCancel = vi.fn();
  const onSubmit = vi.fn();
  renderWithIntl(
    <RequestChangesField
      disabled={disabled}
      id="changes"
      maxLength={maxLength}
      onCancel={onCancel}
      onSubmit={onSubmit}
    />,
  );
  return {
    input: screen.getByRole("textbox", { name: "What should change?" }),
    onCancel,
    onSubmit,
  };
}

describe("RequestChangesField", () => {
  it("moves focus into the field when it opens", () => {
    const { input } = setup();
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("placeholder", "Describe what to change");
  });

  it("describes how to send and cancel to a screen reader", () => {
    const { input } = setup();
    expect(input).toHaveAccessibleDescription(
      "Press Enter to send or Escape to cancel.",
    );
  });

  it("sends the words with Enter, without the whitespace around them", () => {
    const { input, onSubmit } = setup();
    fireEvent.change(input, {
      target: { value: "  Also include Coinbase.  " },
    });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("Also include Coinbase.");
  });

  it("sends the words with the Update button", () => {
    const { input, onSubmit } = setup();
    fireEvent.change(input, { target: { value: "Make Go a nice-to-have" } });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("Make Go a nice-to-have");
  });

  it("sends nothing while the field is blank, and Update stays disabled", () => {
    const { input, onSubmit } = setup();
    expect(screen.getByRole("button", { name: "Update" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Update" })).toBeDisabled();
  });

  it("sends nothing while the chat cannot take a message", () => {
    const { input, onSubmit } = setup(true);
    fireEvent.change(input, { target: { value: "Add Coinbase" } });
    expect(screen.getByRole("button", { name: "Update" })).toBeDisabled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("neither sends on Enter nor cancels on Escape while an input method is composing", () => {
    const { input, onCancel, onSubmit } = setup();
    fireEvent.change(input, { target: { value: "ni hao" } });
    fireEvent.keyDown(input, { isComposing: true, key: "Enter" });
    fireEvent.keyDown(input, { isComposing: true, key: "Escape" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("ni hao");
  });

  it("cancels with Escape and sends nothing", () => {
    const { input, onCancel, onSubmit } = setup();
    fireEvent.change(input, { target: { value: "Add Coinbase" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("holds the words to the chat's message limit", () => {
    const { input } = setup(false, 120);
    expect(input).toHaveAttribute("maxlength", "120");
  });
});
