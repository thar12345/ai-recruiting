import type { RefObject } from "react";

import type {
  TriageThreadConflict,
  TriageThreadViewModel,
} from "../view-model";

/**
 * The seam between the thread pane and each decision's dialog, fixed before
 * the dialogs are built in parallel. The pane owns which dialog is open and
 * what the row and label control draw; each dialog owns its fields, calls its
 * own Server Action and resolves the press inside itself (TS34), so the
 * dialog closes only when the server answers.
 */
export type TriageDecisionDialogProps = Readonly<{
  /** The thread as the pane currently draws it, lock version included. */
  model: TriageThreadViewModel;
  /**
   * The command refused because another Member moved the thread first. The
   * dialog stays open with what was typed and says so inline; the pane
   * disables the row and label control (TS33).
   */
  onConflict: (conflict: TriageThreadConflict) => void;
  /** Cancel, Escape or a finished command. Ignored by the dialog while pending. */
  onOpenChange: (open: boolean) => void;
  /** The inline Reload: clears the conflict and reads the thread again. */
  onReload: () => void;
  /**
   * The command wrote (`done`) or found the thread already moved (`stale`).
   * The pane closes the dialog, moves focus and lets the refreshed read draw
   * the outcome.
   */
  onSettled: (result: "done" | "stale") => void;
  open: boolean;
  /** Where focus returns when the dialog closes. */
  returnFocusRef: RefObject<HTMLElement | null>;
}>;
