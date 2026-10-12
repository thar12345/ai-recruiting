import { afterEach, describe, expect, it } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { reviewShortcut, reviewShortcutKeys } from "./review-shortcuts";

type Press = Partial<
  Pick<
    KeyboardEvent,
    | "altKey"
    | "ctrlKey"
    | "defaultPrevented"
    | "isComposing"
    | "metaKey"
    | "repeat"
    | "shiftKey"
  >
>;

const container = document.createElement("section");
document.body.append(container);

function inside<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Readonly<Record<string, string>> = {},
  parent: Element = container,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  parent.append(element);
  return element;
}

function press(key: string, target: EventTarget | null, extra: Press = {}) {
  return reviewShortcut(
    {
      altKey: false,
      ctrlKey: false,
      defaultPrevented: false,
      isComposing: false,
      key,
      metaKey: false,
      repeat: false,
      shiftKey: false,
      target,
      ...extra,
    },
    container,
  );
}

afterEach(() => {
  container.replaceChildren();
});

describe("reviewShortcut", () => {
  it.each([
    ["a", "approve"],
    ["r", "reject"],
    ["j", "next"],
    ["k", "previous"],
  ] as const)("reads %s as %s", (key, shortcut) => {
    const button = inside("button");
    expect(press(key, button)).toBe(shortcut);
    // Caps Lock reports the capital without Shift.
    expect(press(key.toUpperCase(), button)).toBe(shortcut);
  });

  it("matches the letters the hints print", () => {
    const hints = englishMessages.Product.Role.sourcing.review.shortcuts;
    expect(reviewShortcutKeys).toEqual({
      approve: hints.approve.toLowerCase(),
      next: hints.next.toLowerCase(),
      previous: hints.previous.toLowerCase(),
      reject: hints.reject.toLowerCase(),
    });
  });

  it.each(["b", "Enter", " ", "Tab", "Escape", "1", "Dead"])(
    "ignores %s",
    (key) => {
      expect(press(key, inside("button"))).toBeNull();
    },
  );

  it("reads the arrow keys only on a candidate in the list", () => {
    const item = inside("button", { "data-slot": "review-candidate-item" });
    const other = inside("button");
    expect(press("ArrowDown", item)).toBe("next");
    expect(press("ArrowUp", item)).toBe("previous");
    expect(press("ArrowDown", other)).toBeNull();
    expect(press("ArrowUp", other)).toBeNull();
  });

  it.each([
    ["an input", () => inside("input", { type: "text" })],
    ["a textarea", () => inside("textarea")],
    ["a select", () => inside("select")],
    ["an editable element", () => inside("div", { contenteditable: "true" })],
    [
      "an editable element with an empty value",
      () => inside("div", { contenteditable: "" }),
    ],
    [
      "an element inside an editable one",
      () =>
        inside(
          "span",
          {},
          inside("div", { contenteditable: "plaintext-only" }),
        ),
    ],
    ["a combobox", () => inside("div", { role: "combobox" })],
    ["a listbox", () => inside("div", { role: "listbox" })],
    ["a menu", () => inside("div", { role: "menu" })],
    ["a text box", () => inside("div", { role: "textbox" })],
    ["a dialog", () => inside("button", {}, inside("div", { role: "dialog" }))],
    [
      "an alert dialog",
      () => inside("button", {}, inside("div", { role: "alertdialog" })),
    ],
  ])("ignores a key pressed in %s", (_label, makeTarget) => {
    const target = makeTarget();
    for (const key of ["a", "r", "j", "k", "ArrowDown"]) {
      expect(press(key, target)).toBeNull();
    }
  });

  it("does not treat contenteditable=false as editable", () => {
    expect(press("a", inside("button", { contenteditable: "false" }))).toBe(
      "approve",
    );
  });

  it("ignores a key pressed outside the container, a portal included", () => {
    const portalled = document.createElement("button");
    document.body.append(portalled);
    expect(press("a", portalled)).toBeNull();
    expect(press("a", document.body)).toBeNull();
    portalled.remove();
  });

  it("ignores a target that is not an element", () => {
    expect(press("a", null)).toBeNull();
    expect(press("a", document)).toBeNull();
  });

  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Meta", { metaKey: true }],
    ["Alt", { altKey: true }],
    ["Shift", { shiftKey: true }],
  ] as const)("ignores a key pressed with %s", (_label, extra) => {
    const button = inside("button");
    for (const key of ["a", "r", "j", "k"]) {
      expect(press(key, button, extra)).toBeNull();
    }
  });

  it.each([
    ["a held key", { repeat: true }],
    ["a composition in progress", { isComposing: true }],
    ["a key already handled", { defaultPrevented: true }],
  ] as const)("ignores %s", (_label, extra) => {
    expect(press("a", inside("button"), extra)).toBeNull();
  });
});
