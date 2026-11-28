import { useState } from "react";

import { simulateSampleRequest } from "@/features/v2/sample-data/simulate";

type SaveStatus = "idle" | "saving" | "error";

/**
 * A button that is waiting stays focusable, so focus is not dropped, and says
 * so with `aria-disabled` rather than the `disabled` attribute.
 */
export const pendingClassName =
  "aria-disabled:cursor-progress aria-disabled:opacity-75";

/** The one deterministic way a sample form fails: the text "fail". */
export function isFailTrigger(...values: readonly string[]): boolean {
  return values.some((value) => value.trim().toLowerCase() === "fail");
}

/**
 * Stands in for saving to a backend in the sample-data screens: pending for a
 * moment, then done, or failed when `fail` is set.
 */
export function useSimulatedSave() {
  const [status, setStatus] = useState<SaveStatus>("idle");

  async function save(fail: boolean, onSaved: () => void) {
    if (status === "saving") return;
    setStatus("saving");
    try {
      await simulateSampleRequest(undefined, { fail });
    } catch {
      setStatus("error");
      return;
    }
    setStatus("idle");
    onSaved();
  }

  return { save, status };
}
