import { fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  packPanelShortcutOf,
  usePackPanelShortcuts,
} from "./use-pack-panel-shortcuts";

const handlers = () => ({
  onApprove: vi.fn(),
  onEscape: vi.fn(),
  onMove: vi.fn(),
  onReject: vi.fn(),
});

function Harness({
  sheet = false,
  value,
}: Readonly<{ sheet?: boolean; value: ReturnType<typeof handlers> | null }>) {
  const root = useRef<HTMLDivElement>(null);
  usePackPanelShortcuts(root, {
    onApprove: value?.onApprove ?? (() => undefined),
    onEscape: value?.onEscape ?? null,
    onMove: value?.onMove ?? (() => undefined),
    onReject: value?.onReject ?? (() => undefined),
  });
  const panel = (
    <div ref={root}>
      <button type="button">row</button>
      <input aria-label="note" />
      <textarea aria-label="long note" />
      <select aria-label="pick">
        <option>one</option>
      </select>
      <div
        aria-label="rich"
        contentEditable
        role="textbox"
        suppressContentEditableWarning
        tabIndex={0}
      />
      <div role="dialog">
        <button type="button">in dialog</button>
      </div>
    </div>
  );
  return (
    <>
      <input aria-label="outside" />
      {sheet ? <div role="dialog">{panel}</div> : panel}
    </>
  );
}

const press = (name: string, key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(screen.getByRole("button", { name }), { key, ...init });

describe("packPanelShortcutOf", () => {
  const base = {
    altKey: false,
    ctrlKey: false,
    defaultPrevented: false,
    isComposing: false,
    metaKey: false,
    shiftKey: false,
    target: null,
  };

  it.each([
    ["j", "next"],
    ["J", "next"],
    ["k", "previous"],
    ["a", "approve"],
    ["r", "reject"],
  ])("reads %s as %s", (key, shortcut) => {
    expect(packPanelShortcutOf({ ...base, key }, null)).toBe(shortcut);
  });

  it("reads a key inside the panel's own dialog, and not one in another dialog", () => {
    const sheet = document.createElement("div");
    sheet.setAttribute("role", "dialog");
    const root = document.createElement("div");
    const row = document.createElement("button");
    root.append(row);
    sheet.append(root);
    const other = document.createElement("div");
    other.setAttribute("role", "dialog");
    const inOther = document.createElement("button");
    other.append(inOther);
    document.body.append(sheet, other);
    expect(packPanelShortcutOf({ ...base, key: "a", target: row }, root)).toBe(
      "approve",
    );
    expect(
      packPanelShortcutOf({ ...base, key: "a", target: inOther }, root),
    ).toBeNull();
    sheet.remove();
    other.remove();
  });

  it.each([
    ["another key", { key: "x" }],
    ["a held Ctrl", { ctrlKey: true, key: "r" }],
    ["a held Meta", { key: "a", metaKey: true }],
    ["a held Alt", { altKey: true, key: "j" }],
    ["a held Shift", { key: "k", shiftKey: true }],
    ["a composing input method", { isComposing: true, key: "a" }],
    ["a handled key", { defaultPrevented: true, key: "a" }],
  ])("leaves %s alone", (_label, event) => {
    expect(packPanelShortcutOf({ ...base, ...event }, null)).toBeNull();
  });
});

describe("usePackPanelShortcuts", () => {
  it("moves with J and K and presses Approve and Reject with A and R", () => {
    const value = handlers();
    render(<Harness value={value} />);
    press("row", "j");
    press("row", "k");
    press("row", "a");
    press("row", "r");
    expect(value.onMove.mock.calls).toEqual([[1], [-1]]);
    expect(value.onApprove).toHaveBeenCalledOnce();
    expect(value.onReject).toHaveBeenCalledOnce();
  });

  it("closes a docked panel with Escape and does nothing without a handler", () => {
    const value = handlers();
    const { rerender } = render(<Harness value={value} />);
    press("row", "Escape");
    expect(value.onEscape).toHaveBeenCalledOnce();
    rerender(<Harness value={null} />);
    press("row", "Escape");
    expect(value.onEscape).toHaveBeenCalledOnce();
  });

  it.each([
    ["an input", "note"],
    ["a textarea", "long note"],
    ["a select", "pick"],
    ["a contenteditable", "rich"],
  ])("ignores every shortcut typed in %s", (_label, name) => {
    const value = handlers();
    render(<Harness value={value} />);
    const field = screen.getByLabelText(name);
    for (const key of ["j", "k", "a", "r"]) fireEvent.keyDown(field, { key });
    expect(value.onMove).not.toHaveBeenCalled();
    expect(value.onApprove).not.toHaveBeenCalled();
    expect(value.onReject).not.toHaveBeenCalled();
  });

  it("ignores a key typed outside the panel, such as in the chat composer", () => {
    const value = handlers();
    render(<Harness value={value} />);
    fireEvent.keyDown(screen.getByLabelText("outside"), { key: "a" });
    fireEvent.keyDown(document.body, { key: "j" });
    expect(value.onApprove).not.toHaveBeenCalled();
    expect(value.onMove).not.toHaveBeenCalled();
  });

  it("ignores keys inside a dialog, Escape included", () => {
    const value = handlers();
    render(<Harness value={value} />);
    for (const key of ["a", "r", "j", "Escape"]) press("in dialog", key);
    expect(value.onApprove).not.toHaveBeenCalled();
    expect(value.onReject).not.toHaveBeenCalled();
    expect(value.onMove).not.toHaveBeenCalled();
    expect(value.onEscape).not.toHaveBeenCalled();
  });

  it("works inside the modal sheet the panel is below xl, but not in a dialog within it", () => {
    const value = handlers();
    render(<Harness sheet value={value} />);
    for (const key of ["j", "k", "a", "r"]) press("row", key);
    expect(value.onMove.mock.calls).toEqual([[1], [-1]]);
    expect(value.onApprove).toHaveBeenCalledOnce();
    expect(value.onReject).toHaveBeenCalledOnce();
    for (const key of ["a", "r", "j"]) press("in dialog", key);
    expect(value.onApprove).toHaveBeenCalledOnce();
    expect(value.onReject).toHaveBeenCalledOnce();
    expect(value.onMove).toHaveBeenCalledTimes(2);
  });

  it("ignores a key with a modifier held, so Ctrl+R still reloads", () => {
    const value = handlers();
    render(<Harness value={value} />);
    press("row", "r", { ctrlKey: true });
    press("row", "a", { metaKey: true });
    expect(value.onReject).not.toHaveBeenCalled();
    expect(value.onApprove).not.toHaveBeenCalled();
  });

  it("uses the handlers of the latest render without re-listening", () => {
    const first = handlers();
    const second = handlers();
    const { rerender } = render(<Harness value={first} />);
    rerender(<Harness value={second} />);
    press("row", "a");
    expect(first.onApprove).not.toHaveBeenCalled();
    expect(second.onApprove).toHaveBeenCalledOnce();
  });

  it("stops listening when the panel unmounts", () => {
    const value = handlers();
    const { unmount } = render(<Harness value={value} />);
    unmount();
    fireEvent.keyDown(document.body, { key: "a" });
    expect(value.onApprove).not.toHaveBeenCalled();
  });
});
