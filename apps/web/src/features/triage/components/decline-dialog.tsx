"use client";

import { ClosingDecisionDialog } from "./closing-decision-dialog";
import type { TriageDecisionDialogProps } from "./decision-dialog-props";

/**
 * §G, TS36–TS37. Declining records why this Role passed and suppresses nobody:
 * the Company may still hear from the candidate about another Role.
 */
export function DeclineDialog(props: TriageDecisionDialogProps) {
  return <ClosingDecisionDialog {...props} kind="decline" />;
}
