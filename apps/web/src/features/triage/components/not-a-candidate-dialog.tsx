"use client";

import type { TriageDecisionDialogProps } from "./decision-dialog-props";

/**
 * §K's Not a candidate. TRI-11 draws it and mounts it from the unmatched
 * workspace once `availability.unmatchedLinking` is read; the props are the
 * decision dialogs' so the pane can hold it the same way.
 */
export const NotACandidateDialog: (
  props: TriageDecisionDialogProps,
) => null = () => null;
