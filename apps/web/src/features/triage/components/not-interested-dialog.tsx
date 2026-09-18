"use client";

import { ClosingDecisionDialog } from "./closing-decision-dialog";
import type { TriageDecisionDialogProps } from "./decision-dialog-props";

/**
 * §H, TS38. Closing as not interested suppresses the Person across every Role
 * at the Company in the same transaction; the provider stop follows, and the
 * thread reads TS27 until Sending's read-back confirms it.
 */
export function NotInterestedDialog(props: TriageDecisionDialogProps) {
  return <ClosingDecisionDialog {...props} kind="not_interested" />;
}
