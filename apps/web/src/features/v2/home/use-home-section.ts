import { useCallback, useEffect, useRef, useState } from "react";

import { simulateSampleRequest } from "../sample-data/simulate";

export type HomeSectionStatus = "ready" | "loading" | "error";

/**
 * One section's load status. A section that starts loading stays loading, so
 * the preview never changes on a timer. Retrying an error shows the loading
 * state for the simulated latency, then the data, and moves focus to the
 * section's target so it is not lost with the button that was pressed.
 */
export function useHomeSection(initial: HomeSectionStatus) {
  const [status, setStatus] = useState<HomeSectionStatus>(initial);
  const targetRef = useRef<HTMLDivElement>(null);
  const focusOnReady = useRef(false);

  const retry = useCallback(() => {
    focusOnReady.current = true;
    setStatus("loading");
    void simulateSampleRequest(undefined).then(() => setStatus("ready"));
  }, []);

  useEffect(() => {
    if (status !== "ready" || !focusOnReady.current) return;
    focusOnReady.current = false;
    targetRef.current?.focus();
  }, [status]);

  return { retry, status, targetRef };
}
