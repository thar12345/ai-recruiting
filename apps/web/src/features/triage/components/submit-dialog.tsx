"use client";

import type { TriageDecisionDialogProps } from "./decision-dialog-props";

/**
 * §I: a dialog on desktop and a full-screen sheet at 768px and below. TRI-10
 * draws it, polls the note draft while it is open and a job is live, and
 * submits through `triage-submit-actions.ts`; until then the press opens
 * nothing.
 */
export const SubmitDialog: (props: TriageDecisionDialogProps) => null = () =>
  null;
