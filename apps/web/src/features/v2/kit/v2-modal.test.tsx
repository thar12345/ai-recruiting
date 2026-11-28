import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { V2Modal } from "./v2-modal";

function Harness() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open it
      </button>
      <V2Modal
        open={open}
        onOpenChange={setOpen}
        title="New company"
        description="Start research"
        closeLabel="Close"
        footer={<button type="button">Create</button>}
      >
        <p>Body text</p>
      </V2Modal>
    </>
  );
}

describe("V2Modal", () => {
  it("opens as a named dialog with its body and footer", () => {
    render(<Harness />);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open it" }));

    const dialog = screen.getByRole("dialog", { name: "New company" });
    expect(dialog).toHaveAccessibleDescription("Start research");
    expect(dialog).toHaveTextContent("Body text");
    expect(screen.getByRole("button", { name: "Create" })).toBeVisible();
  });

  it("closes from the close button and returns focus to the trigger", async () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Open it" });
    trigger.focus();
    fireEvent.click(trigger);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(
      await screen.findByRole("button", { name: "Open it" }),
    ).toBeVisible();
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    await expect.poll(() => document.activeElement).toBe(trigger);
  });

  it("closes on Escape", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Open it" }));
    const dialog = screen.getByRole("dialog");

    fireEvent.keyDown(dialog, { key: "Escape" });

    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
  });
});
