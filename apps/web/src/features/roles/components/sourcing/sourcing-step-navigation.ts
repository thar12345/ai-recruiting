"use client";

import { createContext, useContext, type RefObject } from "react";

/**
 * Whether the Member has started a plain-click move to another step that has
 * not landed yet. The step links set it and the results read it: the results
 * hydrate after the links do, and a URL they write at that moment is applied
 * after the move and puts the old step back.
 */
export const StepNavigationPendingContext =
  createContext<RefObject<boolean> | null>(null);

export function useStepNavigationPending(): RefObject<boolean> | null {
  return useContext(StepNavigationPendingContext);
}
