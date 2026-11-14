"use client";

import { useEffect, useRef, type RefObject } from "react";

/** What a key means in the pack panel. */
export type PackPanelShortcut = "approve" | "next" | "previous" | "reject";

const shortcutByKey: Readonly<Record<string, PackPanelShortcut>> = {
  a: "approve",
  j: "next",
  k: "previous",
  r: "reject",
};

const typingTarget =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]';

/**
 * The shortcut a keydown stands for, or null when it must be left alone: a key
 * pressed while typing, with any modifier held, while an input method is
 * composing, after something else handled it, or inside a dialog (a dialog is a
 * portal, whose events reach the panel through the component tree). Pure, so
 * every guard is a case in a table.
 */
export function packPanelShortcutOf(
  event: Pick<
    KeyboardEvent,
    | "altKey"
    | "ctrlKey"
    | "defaultPrevented"
    | "isComposing"
    | "key"
    | "metaKey"
    | "shiftKey"
    | "target"
  >,
): PackPanelShortcut | null {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return null;
  const target = event.target;
  if (
    target instanceof Element &&
    (target.closest(typingTarget) !== null ||
      target.closest('[role="dialog"], [role="alertdialog"]') !== null)
  )
    return null;
  return shortcutByKey[event.key.toLowerCase()] ?? null;
}

export type PackPanelShortcutHandlers = Readonly<{
  /** Presses Approve; absent or false for a row that is not reviewable. */
  onApprove: () => void;
  /** Esc, for the docked panel only. */
  onEscape: (() => void) | null;
  /** J and K, one row down or up. */
  onMove: (delta: -1 | 1) => void;
  onReject: () => void;
}>;

/**
 * Keyboard shortcuts on the panel's own root, never on the document: J and K
 * move the selection, A and R press Approve and Reject, and Esc closes a docked
 * panel. The listener sits on the root, so a key typed in the chat's composer
 * outside it never arrives, and the guards in `packPanelShortcutOf` keep the
 * panel's own inputs and dialogs alone too.
 */
export function usePackPanelShortcuts(
  rootRef: RefObject<HTMLElement | null>,
  handlers: PackPanelShortcutHandlers,
): void {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const current = latest.current;
      if (
        event.key === "Escape" &&
        current.onEscape !== null &&
        !event.defaultPrevented &&
        !(
          event.target instanceof Element &&
          event.target.closest('[role="dialog"], [role="alertdialog"]') !== null
        )
      ) {
        event.preventDefault();
        current.onEscape();
        return;
      }
      const shortcut = packPanelShortcutOf(event);
      if (shortcut === null) return;
      event.preventDefault();
      if (shortcut === "next") current.onMove(1);
      else if (shortcut === "previous") current.onMove(-1);
      else if (shortcut === "approve") current.onApprove();
      else current.onReject();
    };
    root.addEventListener("keydown", onKeyDown);
    return () => root.removeEventListener("keydown", onKeyDown);
  }, [rootRef]);
}
