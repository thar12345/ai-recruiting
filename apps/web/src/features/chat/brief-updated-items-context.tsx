"use client";

import type { SourcingBriefItemKey } from "@provena/domain";
import { createContext, useContext } from "react";

const BriefUpdatedItemsContext = createContext<readonly SourcingBriefItemKey[]>(
  [],
);

/** The brief items a drawn brief card changed since the one drawn before it. */
export const BriefUpdatedItemsProvider = BriefUpdatedItemsContext.Provider;

export function useBriefUpdatedItems(): readonly SourcingBriefItemKey[] {
  return useContext(BriefUpdatedItemsContext);
}
