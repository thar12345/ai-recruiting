"use client";

import { useEffect, useRef } from "react";

import type { V2ConfirmationState } from "./script";

/**
 * Moves focus to the result note when a confirmation lands on done, failed or
 * cancelled, so the button the person just used does not leave focus behind.
 * It does nothing on first render, so a card that opens already settled keeps
 * the focus where it was.
 */
export function useResultFocus(status: V2ConfirmationState["status"]) {
  const noteRef = useRef<HTMLParagraphElement>(null);
  const previous = useRef(status);

  useEffect(() => {
    const before = previous.current;
    previous.current = status;
    if (
      before !== status &&
      (status === "done" || status === "failed" || status === "cancelled")
    ) {
      noteRef.current?.focus();
    }
  }, [status]);

  return noteRef;
}
