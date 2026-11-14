import { useRef, useState } from "react";

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { ChatSidePanel } from "./chat-side-panel";
import {
  ChatSidePanelEmpty,
  ChatSidePanelError,
  ChatSidePanelLoading,
} from "./chat-side-panel-states";

function Harness({ body }: Readonly<{ body?: "empty" | "error" | "loading" }>) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button onClick={() => setOpen(true)} ref={trigger} type="button">
        Open panel
      </button>
      <ChatSidePanel
        description="What I found"
        finalFocus={trigger}
        onOpenChange={setOpen}
        open={open}
        title="Panel title"
      >
        {body === "empty" ? <ChatSidePanelEmpty /> : null}
        {body === "error" ? <ChatSidePanelError /> : null}
        {body === "loading" ? <ChatSidePanelLoading /> : null}
        {body === undefined ? <button type="button">Inside</button> : null}
      </ChatSidePanel>
    </>
  );
}

async function openPanel() {
  fireEvent.click(screen.getByRole("button", { name: "Open panel" }));
  return screen.findByRole("dialog");
}

describe("ChatSidePanel", () => {
  it("opens a dialog named by its title on the right edge", async () => {
    renderWithIntl(<Harness />);
    expect(screen.queryByRole("dialog")).toBeNull();

    const dialog = await openPanel();

    expect(dialog).toHaveAccessibleName("Panel title");
    expect(dialog).toHaveAccessibleDescription("What I found");
    expect(dialog).toHaveAttribute("data-side", "right");
    expect(dialog.className).toContain("data-[side=right]:w-full");
    expect(dialog.className).toContain("motion-reduce:transition-none");
  });

  it("names its close button from the shared catalogue", async () => {
    renderWithIntl(<Harness />);
    const dialog = await openPanel();

    expect(within(dialog).getByRole("button", { name: "Close" })).toBeVisible();
  });

  it("closes on Escape and returns focus to the control that opened it", async () => {
    renderWithIntl(<Harness />);
    const trigger = screen.getByRole("button", { name: "Open panel" });
    const dialog = await openPanel();

    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("closes from the close button and returns focus", async () => {
    renderWithIntl(<Harness />);
    const trigger = screen.getByRole("button", { name: "Open panel" });
    const dialog = await openPanel();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("moves focus inside when it opens", async () => {
    renderWithIntl(<Harness />);
    const dialog = await openPanel();

    await waitFor(() =>
      expect(dialog).toContainElement(document.activeElement as HTMLElement),
    );
  });

  it.each([
    ["loading", "Loading details"],
    ["empty", "Nothing to show"],
    ["error", "Couldn't load these details"],
  ] as const)("shows its %s state", async (body, text) => {
    renderWithIntl(<Harness body={body} />);

    const dialog = await openPanel();

    expect(dialog).toHaveTextContent(text);
  });
});
